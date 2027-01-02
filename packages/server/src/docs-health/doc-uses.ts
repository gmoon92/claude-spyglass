/**
 * docs-health/doc-uses.ts — 문서마다 사용된 날과, 최근 30일에 어느 쪽인지
 *
 * 사용된 날은 이미 365일 남는 기록에서 읽는다. 새로 적는 것은 없다.
 *  - 도구나 「/이름」으로 부른 것: stats_meta_usage_hourly(073)와, 갈라 실행된 스킬은 forked_skill_calls(106). 부른 시각의 날이고, 갈라 실행된 것은 끝난 시각의 날이다.
 *  - 글이 실려 있어 그대로 따른 것: turn_hit_summary(080). 명령의 시각은 남지 않아 그 요청을 보낸 날이다.
 *    유지보수 때 적히므로 마지막으로 적힌 뒤는 지금 판정해 채운다. 같은 요청이면 지금 판정한 것을 쓴다.
 * 「사용됨」의 뜻은 hit-rate/judge 의 판정이다. 날은 이 Mac 의 시간대로 가른다.
 *
 * 호출: unused-docs.ts(마른 가지의 후보), hit-rate/service computeDocsHealth(「문서」의 거르기와 정렬).
 */
import type { Database } from 'bun:sqlite';
import { docKey, getMetaUsageDaily, getRetentionCutoffTs, listDocTurnUses, listRenamedDocs, namerOf, slashAliases, tellsUse, useWindowStart, type DocTurnUse, type MetaDocType } from '@spyglass/storage';
import { computeTurnHits, type TurnHits } from '../hit-rate/service';
import { slashNamesKnownFrom } from '../hook/slash-command-backfill';
import { docCopyRules } from './doc-copies';
import { listDeletedNames, nameKey, type DocsOverview } from './overview';
import { judgedUntil } from './turn-snapshot';

/** 위에서부터 처음 맞는 한 곳에만 든다: 지금 없음, 사용됨, 사용했는지 모르는 때만 있음, 사용되지 않음. */
export type DocUseState = 'gone' | 'used' | 'unsure' | 'unused';

export interface DocUse {
  kind: MetaDocType;
  name: string;
  state: DocUseState;
  /** 사용된 날(YYYY-MM-DD, 오래된 것부터). 1년까지. 마지막 것이 마지막으로 사용된 날이다. */
  days: string[];
  /** 지금 없는 문서와 같은 파일에 있는 문서의 이름. 이름만 바꾼 것이다. */
  renamed_to: string | null;
}

export interface DocUses {
  docs: DocUse[];
  /** 이름만 바꾼 문서(docKey) → 옛 이름과 그 이름으로 사용된 날(오래된 것부터). 사용된 적이 없는 옛 이름은 없다. */
  old_names: Map<string, Array<{ name: string; days: string[] }>>;
  /** 판정하며 읽은 기록으로 함께 본 것. 같은 기록을 디스크에서 다시 읽지 않으려고 둔다. 보지 않았으면 null. */
  seen: {
    /** 그 30일에 명령이 파일을 돌린 스킬 폴더(ran-folder). */
    ran_folders: ReadonlySet<string>;
    /** 그 30일에 프로젝트마다 내가 대화한 날(humanDaysByProject). */
    talked: ReadonlyMap<string, ReadonlySet<string>>;
  } | null;
  /** 읽지 못한 규칙이 있다. 글이 실려 있어 따른 것이 빠져 「사용되지 않음」이 많을 수 있다. */
  rules_unread: boolean;
}

/** 이 목록에는 부르는 문서만 있다. 규칙과 CLAUDE.md 는 부르는 것이 아니라 읽히는 것이다. */
const KINDS: ReadonlySet<string> = new Set<MetaDocType>(['skill', 'agent', 'command']);

const dayOf = (ts: number): string => new Date(ts).toLocaleDateString('en-CA');

const lastUses = new WeakMap<Database, { from: number; uses: DocUses }>();

/**
 * 「문서」를 마지막으로 셀 때 함께 센 것. 같은 30일이 아니거나 아직 세지 않았으면 null.
 * 그 목록과 같은 때의 것이라, 「문서」의 목록을 받아 쓰는 곳은 판정을 다시 하지 않아도 된다.
 */
export function lastDocUses(db: Database, now: number): DocUses | null {
  const last = lastUses.get(db);
  return last?.from === useWindowStart(now) ? last.uses : null;
}

export function keepDocUses(db: Database, now: number, uses: DocUses): void {
  lastUses.set(db, { from: useWindowStart(now), uses });
}

/**
 * @param list 화면의 문서 목록(overview). 지금 있는 문서와, 지운 이름으로 부른 것이 그대로 줄이 된다.
 *   등록된 적 없는 이름(기본 에이전트, 플러그인)으로 부른 것은 지운 것이 아니라 사용된 것이다.
 * @param judged 이미 판정한 기간. 그 앞에 모자란 때가 있으면 그때만 더 판정한다.
 */
export function docUses(db: Database, list: Pick<DocsOverview, 'docs' | 'ghost'>, now: number = Date.now(), judged?: { from: number; hits: TurnHits }): DocUses {
  const nameOf = namerOf(db);
  const keyOf = (kind: string, called: string): string => {
    const doc = nameOf(kind as MetaDocType, called);
    return docKey(doc.kind, doc.name);
  };
  const days = new Map<string, Set<string>>();
  const unsure = new Set<string>();
  const add = (key: string, day: string): void => void days.set(key, (days.get(key) ?? new Set()).add(day));

  const from = useWindowStart(now);
  const first = dayOf(from);
  const called = new Set<string>();
  for (const { kind, name, date, calls } of getMetaUsageDaily(db, { to: now })) {
    if (calls === 0) continue;
    add(keyOf(kind, name), date);
    if (date >= first) called.add(keyOf(kind, name));
  }

  const liveFrom = judgedUntil(db, getRetentionCutoffTs(now)).from;
  const live = judged?.hits ?? computeTurnHits(db, { from: liveFrom, to: now }, now);
  // 판정이 적힌 적 없으면(켠 직후) 보존 경계까지 하루가 안 되게 모자란다.
  const before = judged && liveFrom < judged.from ? computeTurnHits(db, { from: liveFrom, to: judged.from - 1 }, now) : null;
  const turns = new Map<string, DocTurnUse>();
  const turnKey = (t: Pick<DocTurnUse, 'session_id' | 'turn_id' | 'kind' | 'doc'>): string => [t.session_id, t.turn_id, t.kind, t.doc].join('\u0000');
  for (const t of listDocTurnUses(db)) turns.set(turnKey(t), t);
  for (const t of [...(before?.rows ?? []), ...live.rows]) {
    if (t.turn_at < liveFrom) continue; // 기간의 첫머리는 그 앞에서 부른 것을 몰라, 적혀 있는 판정이 맞다
    if (tellsUse(t)) turns.set(turnKey(t), t);
    else turns.delete(turnKey(t));
  }
  for (const t of turns.values()) {
    if (t.turn_at > now) continue;
    const key = keyOf(t.kind, t.doc);
    if (t.verdict !== 'held') add(key, dayOf(t.turn_at));
    else if (t.turn_at >= from) unsure.add(key);
  }

  // 폴더 이름으로 부른 것이 어느 문서인지 모르거나, 적히지 않던 때가 30일 안에 있으면 그 문서는 모른다.
  const late = slashNamesKnownFrom(db) > from;
  for (const { docs, sure } of slashAliases(db).values()) if (late || !sure) for (const { kind, name } of docs) unsure.add(docKey(kind, name));

  const renamed = listRenamedDocs(db);
  const useOf = ({ kind, name }: { kind: string; name: string }, gone: boolean): DocUse => {
    const key = docKey(kind, name);
    const used = [...(days.get(key) ?? [])].sort();
    const recent = (used.at(-1) ?? '') >= first;
    return { kind: kind as MetaDocType, name, state: gone ? 'gone' : recent ? 'used' : unsure.has(key) ? 'unsure' : 'unused', days: used, renamed_to: gone ? renamed.get(key) ?? null : null };
  };
  const old_names: DocUses['old_names'] = new Map();
  for (const [old, now] of renamed) {
    const [kind, name] = old.split('\u0000') as [string, string];
    const used = [...(days.get(old) ?? [])].sort();
    const to = docKey(kind, now);
    if (used.length > 0) old_names.set(to, [...(old_names.get(to) ?? []), { name, days: used }]);
  }
  const listed = new Set([...list.docs, ...list.ghost].map((d) => docKey(d.kind, d.name)));
  const others = [...called].filter((key) => !listed.has(key)).map((key) => { const [kind, name] = key.split('\u0000') as [string, string]; return { kind, name }; });
  // 원본을 정리하면 지운 이름으로 부른 것이 list.ghost 에서 빠진다. 1년 남는 기록에는 있다.
  const deleted = listDeletedNames(db, docCopyRules(db).isWorkCopy);
  return {
    docs: [...list.docs.map((d) => useOf(d, false)), ...others.map((d) => useOf(d, deleted.has(nameKey(d.kind, d.name)))), ...list.ghost.map((g) => useOf(g, true))].filter((d) => KINDS.has(d.kind)),
    old_names,
    seen: null,
    rules_unread: live.rules_unread || before?.rules_unread === true,
  };
}
