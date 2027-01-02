/**
 * trim/seen.ts — 후보였던 것이 지금 어떻게 됐는지로 남길 줄(trim_seen)과 「다듬은 것」을 정한다. 파일도 DB 도 모른다.
 *
 * 다듬은 것은 원래 자리에서 없어진 것뿐이다. 이름만 바꾼 것은 다듬은 것이 아니라 줄을 지우고,
 * 제자리로 돌아오면 없어진 때와 옮긴 자리, 다시 찾은 때를 비운다. 모르면 그대로 둔다.
 *
 * 호출 흐름: routes/trim.ts → nextSeen → storage saveTrimSeen · doneOf
 */
import { localDay, type TrimSeen, type Wanted } from '@spyglass/storage';
import type { TrimDone } from '@spyglass/types';
import type { TrimDocs } from './docs';

/** 이만큼 다시 찾지 않으면 꽃이 핀다. */
export const QUIET_DAYS = 14;

/** 지금 후보인 것 가운데 남기는 셋. */
export interface Found extends Pick<TrimSeen, 'key' | 'kind' | 'name' | 'place' | 'prints' | 'tokens'> {}

/**
 * 후보였던 것의 지금.
 * here: 원래 자리에 있다. moved_name: 다른 이름이나 자리에서 아직 읽힌다. mixed: 겹친 문장이 한쪽만 남은 것이 아니다.
 * unknown: 폴더를 볼 수 없거나 견줄 대화가 없다.
 */
export type Fate =
  | { now: 'here' | 'moved_name' | 'mixed' | 'unknown' }
  | { now: 'gone'; at: number; place?: string; name?: string; to: string | null; wanted: Wanted | null };

/**
 * 문서 쪽의 셈은 몇 분 전 것이다. 그 사이 옮기거나 고친 것을 후보와 가지에서 빼고, 이미 다듬은 것에는 그쪽에서 끝까지 살펴본 것을 붙인다.
 * 아직 보지 않은 key 는 셈이 막 찾은 것이라 그대로 둔다.
 */
export function docsNow(docs: TrimDocs, fates: Readonly<Record<string, Fate>>): { docs: TrimDocs; fates: Record<string, Fate> } {
  const isHere = ({ key }: { key: string }): boolean => (fates[key]?.now ?? 'here') === 'here';
  const hasLeft = (key: string | null): boolean => key !== null && ['gone', 'moved_name'].includes(fates[key]?.now ?? '');
  return {
    docs: { ...docs, unused: docs.unused.filter(isHere), repeated: docs.repeated.filter(isHere), skills: docs.skills.filter((s) => !hasLeft(s.item)) },
    fates: Object.fromEntries(Object.entries(fates).map(([key, fate]) => {
      const later = docs.later[key];
      // 없어진 때가 다르면 되돌렸다가 다시 옮긴 것이라 앞의 것을 붙이지 않는다.
      return [key, fate.now === 'gone' && later?.gone_at === fate.at && later.fate.now !== 'here' ? later.fate : fate];
    })),
  };
}

const same = (a: TrimSeen, b: TrimSeen): boolean => (Object.keys(a) as Array<keyof TrimSeen>).every((k) => a[k] === b[k]);

export function nextSeen(
  rows: readonly TrimSeen[], found: readonly Found[], fates: Readonly<Record<string, Fate>>, { now, startTokens }: { now: number; startTokens: number | null },
): { rows: TrimSeen[]; put: TrimSeen[]; drop: string[] } {
  const today = localDay(now);
  const old = new Map(rows.map((r) => [r.key, r]));
  const next = new Map(old);
  for (const f of found) {
    const was = old.get(f.key);
    // 크기는 날마다 한 번만 고친다. 때마다 조금씩 달라 열 때마다 쓰게 된다.
    const kept = was?.seen_day === today && was.gone_at === null;
    next.set(f.key, {
      ...f, tokens: (kept ? was.tokens : null) ?? f.tokens ?? was?.tokens ?? null, start_tokens: (kept ? was.start_tokens : null) ?? startTokens ?? was?.start_tokens ?? null,
      seen_day: today, gone_at: null, moved_to: null, wanted_at: null, wanted_talks: 0,
    });
  }
  const here = new Set(found.map((f) => f.key));
  for (const r of rows) {
    const fate = here.has(r.key) ? undefined : fates[r.key];
    if (!fate || fate.now === 'unknown') continue;
    if (fate.now === 'here') next.set(r.key, { ...r, gone_at: null, moved_to: null, wanted_at: null, wanted_talks: 0 });
    else if (fate.now === 'moved_name' || (fate.now === 'mixed' && r.gone_at === null)) next.delete(r.key);
    else if (fate.now === 'gone') {
      const wanted = fate.wanted && fate.wanted.talks >= r.wanted_talks ? fate.wanted : null;
      next.set(r.key, {
        ...r, gone_at: r.gone_at ?? fate.at, moved_to: fate.to ?? r.moved_to, place: fate.place ?? r.place, name: fate.name ?? r.name,
        wanted_at: wanted?.at ?? r.wanted_at, wanted_talks: wanted?.talks ?? r.wanted_talks,
      });
    }
  }
  return {
    rows: [...next.values()],
    put: [...next.values()].filter((r) => { const was = old.get(r.key); return !was || !same(r, was); }),
    drop: rows.filter((r) => !next.has(r.key)).map((r) => r.key),
  };
}

const HOW: Record<TrimDone['kind'], TrimDone['how']> = { 'unused-doc': 'moved', 'unused-tool': 'unloaded', 'repeated-rule': 'sentences_cut' };
const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** 새것부터. */
export function doneOf(rows: readonly TrimSeen[], now: number): TrimDone[] {
  return rows.filter((r): r is TrimSeen & { gone_at: number } => r.gone_at !== null).sort((a, b) => b.gone_at - a.gone_at).map((r): TrimDone => {
    const on = localDay(r.gone_at);
    const days = Math.max(0, Math.min(QUIET_DAYS, dayNumber(localDay(now)) - dayNumber(on)));
    const wanted = r.wanted_at === null ? null : { on: localDay(r.wanted_at), talks: r.wanted_talks };
    const counted = r.kind !== 'repeated-rule';
    return {
      key: r.key, kind: r.kind, name: r.name, on, how: HOW[r.kind], from: r.place, to: r.moved_to,
      before: r.tokens, after: r.tokens === null ? null : 0,
      state: !counted ? null : wanted ? 'wanted' : days >= QUIET_DAYS ? 'quiet' : 'watching',
      quiet_days: counted ? days : null, wanted_again: counted ? wanted : null,
    };
  });
}

/** 가장 먼저 다듬은 것의 전날에 잰, 대화를 시작할 때 읽는 양. 그날 못 쟀으면 뒤의 것으로 메우지 않는다. */
export const tokensBefore = (rows: readonly TrimSeen[]): number | null =>
  rows.filter((r) => r.gone_at !== null).reduce<TrimSeen | null>((a, r) => (a === null || r.gone_at! < a.gone_at! ? r : a), null)?.start_tokens ?? null;
