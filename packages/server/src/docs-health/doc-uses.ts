/**
 * docs-health/doc-uses.ts — 문서마다 사용된 날과, 최근 30일에 어느 쪽인지
 *
 * 사용된 날은 이미 365일 남는 기록에서 읽는다. 새로 적는 것은 없다.
 *  - 도구나 「/이름」으로 부른 것: stats_meta_usage_hourly(073)와, 갈라 실행된 스킬은 forked_skill_calls(106). 부른 시각의 날이고, 갈라 실행된 것은 끝난 시각의 날이다.
 *  - 글이 실려 있어 그대로 따른 것: turn_hit_summary(080). 명령의 시각은 남지 않아 그 요청을 보낸 날이다.
 *    유지보수 때 적히므로 마지막으로 적힌 뒤는 지금 판정해 채운다. 같은 요청이면 지금 판정한 것을 쓴다.
 * 「사용됨」의 뜻은 hit-rate/judge 의 판정이다. 날은 이 Mac 의 시간대로 가른다.
 *
 * 호출: unused-docs.ts(마른 가지의 후보).
 */
import type { Database } from 'bun:sqlite';
import { docKey, getMetaUsageDaily, getRetentionCutoffTs, listDocTurnUses, namerOf, slashAliases, tellsUse, type DocTurnUse, type MetaDocType } from '@spyglass/storage';
import { computeTurnHits } from '../hit-rate/service';
import { slashNamesKnownFrom } from '../hook/slash-command-backfill';
import type { DocsOverview } from './overview';
import { judgedUntil } from './turn-snapshot';

const DAY_MS = 86_400_000;
export const USE_WINDOW_DAYS = 30;

/** 위에서부터 처음 맞는 한 곳에만 든다: 지금 없음, 사용됨, 사용했는지 모르는 때만 있음, 사용되지 않음. */
export type DocUseState = 'gone' | 'used' | 'unsure' | 'unused';

export interface DocUse {
  kind: MetaDocType;
  name: string;
  state: DocUseState;
  /** 사용된 날(YYYY-MM-DD, 오래된 것부터). 1년까지. 마지막 것이 마지막으로 사용된 날이다. */
  days: string[];
}

export interface DocUses {
  docs: DocUse[];
  /** 읽지 못한 규칙이 있다. 글이 실려 있어 따른 것이 빠져 「사용되지 않음」이 많을 수 있다. */
  rules_unread: boolean;
}

/** 이 목록에는 부르는 문서만 있다. 규칙과 CLAUDE.md 는 부르는 것이 아니라 읽히는 것이다. */
const KINDS: ReadonlySet<string> = new Set<MetaDocType>(['skill', 'agent', 'command']);

const dayOf = (ts: number): string => new Date(ts).toLocaleDateString('en-CA');

/** 30일 전 그날의 0시. 지금부터 30×24시간 앞까지 세는 첫 화면보다 짧아지지 않는다. */
export function useWindowStart(now: number): number {
  return new Date(now - USE_WINDOW_DAYS * DAY_MS).setHours(0, 0, 0, 0);
}

/** @param list 화면의 문서 목록(overview). 지금 있는 문서와, 지운 이름으로 부른 것이 그대로 줄이 된다. */
export function docUses(db: Database, list: Pick<DocsOverview, 'docs' | 'ghost'>, now: number = Date.now()): DocUses {
  const nameOf = namerOf(db);
  const keyOf = (kind: string, called: string): string => {
    const doc = nameOf(kind as MetaDocType, called);
    return docKey(doc.kind, doc.name);
  };
  const days = new Map<string, Set<string>>();
  const unsure = new Set<string>();
  const add = (key: string, day: string): void => void days.set(key, (days.get(key) ?? new Set()).add(day));

  for (const { kind, name, date, calls } of getMetaUsageDaily(db, { to: now })) if (calls > 0) add(keyOf(kind, name), date);

  const live = computeTurnHits(db, { from: judgedUntil(db, getRetentionCutoffTs(now)).from, to: now }, now);
  const turns = new Map<string, DocTurnUse>();
  const turnKey = (t: Pick<DocTurnUse, 'session_id' | 'turn_id' | 'kind' | 'doc'>): string => [t.session_id, t.turn_id, t.kind, t.doc].join('\u0000');
  for (const t of listDocTurnUses(db)) turns.set(turnKey(t), t);
  for (const t of live.rows) {
    if (tellsUse(t)) turns.set(turnKey(t), t);
    else turns.delete(turnKey(t));
  }
  const from = useWindowStart(now);
  for (const t of turns.values()) {
    if (t.turn_at > now) continue;
    const key = keyOf(t.kind, t.doc);
    if (t.verdict !== 'held') add(key, dayOf(t.turn_at));
    else if (t.turn_at >= from) unsure.add(key);
  }

  // 폴더 이름으로 부른 것이 어느 문서인지 모르거나, 적히지 않던 때가 30일 안에 있으면 그 문서는 모른다.
  const late = slashNamesKnownFrom(db) > from;
  for (const { docs, sure } of slashAliases(db).values()) if (late || !sure) for (const { kind, name } of docs) unsure.add(docKey(kind, name));

  const first = dayOf(from);
  const useOf = ({ kind, name }: { kind: string; name: string }, gone: boolean): DocUse => {
    const key = docKey(kind, name);
    const used = [...(days.get(key) ?? [])].sort();
    const recent = (used.at(-1) ?? '') >= first;
    return { kind: kind as MetaDocType, name, state: gone ? 'gone' : recent ? 'used' : unsure.has(key) ? 'unsure' : 'unused', days: used };
  };
  return {
    docs: [...list.docs.map((d) => useOf(d, false)), ...list.ghost.map((g) => useOf(g, true))].filter((d) => KINDS.has(d.kind)),
    rules_unread: live.rules_unread,
  };
}
