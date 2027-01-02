/**
 * trim/answer.ts — 세 곳에서 온 값(문서, 기록, 열려 있는 대화)을 한 답으로 묶는다. 파일도 DB 도 모른다.
 *
 * 차례: 종류마다 많이 줄어드는 것부터 세우고, 종류를 돌아가며 하나씩 놓는다. 다섯만 보아도 여러 종류가 보인다.
 * 글은 비밀번호와 키를 가려 내보낸다. 서버의 key 는 이름이 가려지면 해시로 바꾼다.
 *
 * 호출자: routes/trim.ts
 */
import { useWindowStart, type TrimSeen } from '@spyglass/storage';
import { hideSecrets, longResting, type ThisComputer, type Trim, type TrimBranch, type TrimDone, type TrimItem, type TrimKind, type TrimSaves, type TrimTwig } from '@spyglass/types';
import type { TrimDocs } from './docs';
import { printOf } from './print';
import type { TrimRecords } from './records';
import { doneOf, tokensBefore, type Found } from './seen';

const DAY_MS = 86_400_000;
const WINDOW_DAYS = 30;
const ORDER: readonly TrimKind[] = ['unused-doc', 'unused-tool', 'repeated-rule', 'long-talk', 'idle-talk', 'slow-hook'];

export interface TrimParts {
  /** 세는 중이거나 읽지 못했으면 null. */
  docs: TrimDocs | null;
  /** 몇 번 다시 세어도 문서를 세지 못했다. 이때 docs 는 null 이다. */
  docsFailed: boolean;
  records: TrimRecords;
  /** 이 컴퓨터를 재지 못했으면 null. */
  computer: Pick<ThisComputer, 'talks' | 'asOf'> | null;
  /** 긴 대화 가운데 꺼진 것이 확실한 것. 다듬을 것이 아니다. */
  closed: ReadonlySet<string>;
  excluded: ReadonlySet<string>;
  seen: readonly TrimSeen[];
  now: number;
}

const ruleKey = (path: string): string => `rule:${printOf(path)}`;
/** 이름이 드는 key. */
export const namedKey = (head: string, name: string): string => `${head}:${hideSecrets(name) === name ? name : printOf(name)}`;
const perStart = (tokens: number | null): TrimSaves | null => (tokens === null ? null : { tokens, per: 'start' });
const sizeOf = (saves: TrimSaves | null): number => (saves === null ? -1 : 'tokens' in saves ? saves.tokens : 'memory_bytes' in saves ? saves.memory_bytes : saves.wait_ms);

/** 기록이 30일이 안 됐으면 사용되지 않은 것을 가리기 시작하는 날. */
export function unusedFrom(since: string, now: number): string | null {
  if (since < new Date(useWindowStart(now)).toLocaleDateString('en-CA')) return null;
  const day = new Date(`${since}T12:00:00`);
  day.setDate(day.getDate() + WINDOW_DAYS);
  return day.toLocaleDateString('en-CA');
}

export const asFound = ({ key, kind, name, place, prints, tokens }: Found): Found => ({ key, kind, name, place, prints, tokens });

/** 후보였던 것으로 남길 셋(trim_seen). 기록이 모자라 가리지 않는 것은 후보가 아니다. */
export function foundIn({ docs, records, now }: Pick<TrimParts, 'docs' | 'records' | 'now'>): Found[] {
  const isYoung = unusedFrom(records.since, now) !== null;
  return [
    ...(isYoung || !docs ? [] : docs.unused), ...(docs?.repeated ?? []),
    ...(isYoung ? [] : records.servers.flatMap((s): Found[] => (s.unused ? [{ key: namedKey('unused-tool', s.name), kind: 'unused-tool', name: s.name, place: null, prints: null, tokens: s.unused.tokens }] : []))),
  ].map(asFound);
}

function itemsOf({ docs, records, computer, closed, now }: TrimParts, isYoung: boolean): TrimItem[] {
  const base = { doc: null, place: null, excluded: false, session_id: null };
  const items: TrimItem[] = [
    ...(isYoung || !docs ? [] : docs.unused).map((u): TrimItem => ({
      ...base, key: u.key, kind: 'unused-doc', name: u.name, doc: u.doc, place: u.place, why: { talk_days: u.talk_days, last_used: u.last_used, old_name: u.old_name }, saves: perStart(u.tokens),
    })),
    ...(docs?.repeated ?? []).map((r): TrimItem => ({
      ...base, key: r.key, kind: 'repeated-rule', name: r.name, place: r.place, why: { places: r.places, sentences: r.sentences, count: r.sentences.length }, saves: perStart(r.tokens),
    })),
    ...(isYoung ? [] : records.servers).flatMap((s): TrimItem[] => (s.unused ? [{
      ...base, key: namedKey('unused-tool', s.name), kind: 'unused-tool', name: s.name, why: { last_used: s.last, talks: s.unused.talks }, saves: s.unused.tokens === null ? null : { tokens: s.unused.tokens, per: 'request' },
    }] : [])),
    ...records.hooks.map((h): TrimItem => ({ ...base, key: `slow-hook:${h.id}`, kind: 'slow-hook', name: h.name, why: { times: h.times }, saves: h.wait_ms === null ? null : { wait_ms: h.wait_ms } })),
    ...records.long.filter((t) => !closed.has(t.id)).map((t): TrimItem => ({ ...base, key: `long-talk:${t.id}`, kind: 'long-talk', name: t.name, session_id: t.id, why: { full: t.full, basis: t.basis }, saves: null })),
    ...(computer ? longResting(computer).talks : []).flatMap((t): TrimItem[] => (t.name === null ? [] : [{
      ...base, key: `idle-talk:${t.sessionId}`, kind: 'idle-talk', name: t.name, session_id: t.sessionId,
      why: { days: Math.floor((now - t.since!) / DAY_MS), memory_bytes: t.memory }, saves: t.memory === null ? null : { memory_bytes: t.memory },
    }])),
  ];
  const size = (i: TrimItem): number => (i.kind === 'long-talk' ? i.why.full : i.kind === 'slow-hook' ? i.why.times : sizeOf(i.saves));
  const lines = ORDER.map((kind) => items.filter((i) => i.kind === kind).sort((a, b) => size(b) - size(a) || (a.key < b.key ? -1 : 1)));
  return Array.from({ length: Math.max(0, ...lines.map((l) => l.length)) }, (_, i) => lines.flatMap((l) => l[i] ?? [])).flat();
}

/** 다듬은 것과 후보, 그다음 최근에 사용된 것. 이미 있는 가지에는 표시만 하고, 없어진 문서와 서버는 가지를 더한다. */
function branchesOf({ docs, records }: TrimParts, items: readonly TrimItem[], done: readonly TrimDone[]): TrimBranch[] {
  const shown = new Set(items.map((i) => i.key));
  const ended = new Set(done.map((d) => d.key));
  type Dated = TrimTwig & { last: string | null };
  const twig = (t: Partial<Dated> & Pick<Dated, 'key' | 'name'>): Dated => ({ days: null, days_30: null, bloomed: false, done: null, last: null, ...t, item: t.item !== undefined && t.item !== null && shown.has(t.item) ? t.item : null });
  const gone = (kind: TrimDone['kind']): Dated[] => done.filter((d) => d.kind === kind).map((d) => twig({ key: d.key, name: d.name, days: 0, days_30: 0, done: d.key }));
  const itemsOfRule = (key: string): string[] => items.filter((i) => i.kind === 'repeated-rule' && i.why.places.some((p) => ruleKey(p) === key)).map((i) => i.key);
  const doneOfRule = (key: string): string | null => done.find((d) => d.kind === 'repeated-rule' && ruleKey(d.from!) === key)?.key ?? null;
  const line = (twigs: Dated[]): TrimTwig[] => twigs
    .sort((a, b) => Number(b.item !== null || b.done !== null) - Number(a.item !== null || a.done !== null) || (b.last ?? '').localeCompare(a.last ?? '') || (b.days ?? 0) - (a.days ?? 0) || a.name.localeCompare(b.name))
    .map(({ last: _, ...t }) => t);
  return [
    { kind: 'rule', docs: line((docs?.rules ?? []).map((r) => { const [item = null, ...also] = itemsOfRule(r.key); return twig({ ...r, item, ...(also.length > 0 ? { also } : {}), done: doneOfRule(r.key) }); })) },
    { kind: 'skill', docs: line([...(docs?.skills ?? []).map(twig), ...gone('unused-doc')]) },
    { kind: 'tool', docs: line([
      ...records.servers.filter((s) => !ended.has(namedKey('unused-tool', s.name))).map((s) => twig({ key: namedKey('tool', s.name), name: s.name, days: s.days, days_30: s.days_30, last: s.last, item: namedKey('unused-tool', s.name) })),
      ...records.hooks.map((h) => twig({ key: `hook:${h.id}`, name: h.name, item: `slow-hook:${h.id}` })), ...gone('unused-tool'),
    ]) },
    { kind: 'problem', docs: line(records.problems.map((p) => twig({ key: `problem:${p.id}`, name: p.name, days: p.days, days_30: p.clear, bloomed: p.stopped }))) },
  ];
}

/** 글만 가린다. 수와 날, 번호는 그대로다. */
const hidden = (v: string): string => hideSecrets(v);
function hideItem(item: TrimItem): TrimItem {
  const own = { ...item, name: hidden(item.name), place: item.place && hidden(item.place) } as TrimItem;
  if (own.kind === 'repeated-rule') return { ...own, why: { ...own.why, places: own.why.places.map(hidden) as [string, string], sentences: own.why.sentences.map(hidden) } };
  return own.kind === 'unused-doc' ? { ...own, why: { ...own.why, old_name: own.why.old_name && hidden(own.why.old_name) } } : own;
}

export function trimAnswer(parts: TrimParts): Trim {
  const { docs, docsFailed, records, computer, excluded, seen, now } = parts;
  const unused_from = unusedFrom(records.since, now);
  const all = itemsOf(parts, unused_from !== null);
  const items = all.filter((i) => !excluded.has(i.key));
  const done = doneOf(seen, now);
  const branches = branchesOf(parts, items, done);
  // 따로 세면 훅처럼 가지에만 있는 것이 빠진다. 옮기거나 끈 것은 가지에 남아도 더는 읽히지 않는다.
  const removed = new Set(done.filter((d) => d.how !== 'sentences_cut').map((d) => d.key));
  const standing = branches.filter((b) => b.kind !== 'problem').flatMap((b) => b.docs).filter((t) => t.done === null || !removed.has(t.done));
  const left = docs && !docs.unread && unused_from === null ? docs.left_out : null;
  const total = left && Object.values(left).reduce((a, n) => a + n, 0);
  const state = new Map<string, 'long' | 'idle'>();
  for (const i of items) if ((i.kind === 'long-talk' || i.kind === 'idle-talk') && !state.has(i.session_id!)) state.set(i.session_id!, i.kind === 'long-talk' ? 'long' : 'idle');
  // 긴 대화는 기록에서 찾는다. 이 컴퓨터를 재지 못했거나 켜졌는지 모르면 도는 대화에 없다.
  const running = new Set(computer?.talks.map((t) => t.sessionId));
  const lost = records.long.filter((t) => state.has(t.id) && !running.has(t.id)).map((t) => ({ sessionId: t.id, name: t.name }));
  // 한 파일에서 줄인 문장이 여러 짝에 걸리면 짝마다 세지 않고 큰 것 하나만 센다.
  const cuts = new Map<string, number>();
  for (const d of done) if (d.before !== null && d.after !== null) { const at = d.kind === 'repeated-rule' ? d.from! : d.key; cuts.set(at, Math.max(cuts.get(at) ?? 0, d.before - d.after)); }
  const cut = [...cuts.values()];
  return {
    since: records.since, unused_from, waiting: docs === null && !docsFailed, gap: docsFailed ? 'failed' : docs?.unread ? 'unread' : null,
    start: {
      tokens: docs?.start_tokens ?? null, before_tokens: tokensBefore(seen),
      docs: docs && standing.length,
    },
    items: items.map(hideItem), excluded: all.filter((i) => excluded.has(i.key)).map((i) => hideItem({ ...i, excluded: true })),
    unused: total === null ? null : total + docs!.unused.length, left_out: left && { total: total!, by: left },
    talks: [...(computer?.talks ?? []), ...lost].map((t) => ({ session_id: t.sessionId, name: t.name && hidden(t.name), state: state.get(t.sessionId) ?? 'normal' })),
    done: done.map((d) => ({ ...d, name: hidden(d.name), from: d.from && hidden(d.from), to: d.to && hidden(d.to) })),
    saved: cut.length === 0 ? null : cut.reduce((a, n) => a + n, 0),
    branches: branches.map((b) => ({ ...b, docs: b.docs.map((t) => ({ ...t, name: hidden(t.name) })) })),
  };
}
