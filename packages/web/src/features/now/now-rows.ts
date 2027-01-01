/**
 * features/now/now-rows.ts — 「지금」 목록에 세울 줄(순수)
 *
 * 보고 있는 동안 줄은 저절로 움직이지 않는다. 새로 생긴 일은 맨 아래에 붙고, 이어진 대화는 그 자리에서 「다시 이어졌습니다」가 된다.
 * 서버의 차례로 다시 세우는 것은 화면을 새로 열었을 때와 사람이 다른 줄을 골랐을 때뿐이다.
 *
 * 호출 흐름: NowScreen → freshRows · mergeRows · leaveRows · foldRows.
 */
import type { NowFinished, NowLeft, NowResponse, NowWaiting } from '@spyglass/types';

export interface NowRow {
  item: NowWaiting;
  /** live: 기다리는 중, again: 다시 이어짐, gone: 목록에서 빠졌지만 까닭을 모름(이어진 것인지 닫힌 것인지) */
  state: 'live' | 'again' | 'gone';
}

/** 접힌 줄 「답이 와 있는 대화」. finished 에는 종류가 없어 붙인다. */
export type FoldRow = (NowFinished & { kind: 'finished' }) | NowLeft;

/** 치운 줄 — 열쇠와 치운 때. 서버가 답하기 전에도 바로 빼는 데 쓴다. */
export type Away = Readonly<Record<string, number>>;

/** 치운 뒤에 새 기록이 생긴 줄은 다시 나온다(서버와 같은 규칙). */
export const notAway = (away: Away) => (x: { key: string; at: number }): boolean => away[x.key] === undefined || x.at > away[x.key];

export const freshRows = (waiting: readonly NowWaiting[]): NowRow[] => waiting.map((item) => ({ item, state: 'live' }));

/** 그 대화가 다시 움직인 것을 기록으로 아는가. */
function movedOn(data: NowResponse, { sessionId, at }: NowWaiting): boolean {
  return data.settling.includes(sessionId) || data.running.some((r) => r.sessionId === sessionId) || data.finished.rows.some((r) => r.sessionId === sessionId && r.at > at);
}

/** 새 답을 보던 줄 위에 얹는다. 있던 줄의 차례는 그대로다. */
export function mergeRows(rows: readonly NowRow[], waiting: readonly NowWaiting[], data: NowResponse, away: Away): NowRow[] {
  const now = new Map(waiting.map((w) => [w.key, w]));
  const kept = rows.filter((r) => notAway(away)(r.item)).map((r): NowRow => {
    const item = now.get(r.item.key);
    now.delete(r.item.key);
    if (item) return { item, state: 'live' };
    return r.state !== 'again' && movedOn(data, r.item) ? { ...r, state: 'again' } : r.state === 'live' ? { ...r, state: 'gone' } : r;
  });
  return [...kept, ...freshRows([...now.values()])];
}

/** 다른 줄로 옮겨 갈 때 — 더는 기다리지 않는 줄을 뺀다. */
export const leaveRows = (rows: readonly NowRow[], to: string | null): NowRow[] =>
  rows.filter((r) => r.state === 'live' || r.item.key === to);

/** 답이 와 있는 대화가 먼저, 하다 만 일이 그다음. 뒤의 것은 늦게 오므로 아래에 붙여야 줄이 밀리지 않는다. 한 대화는 한 줄이다. */
export function foldRows(data: NowResponse, left: readonly NowLeft[], away: Away): FoldRow[] {
  const taken = new Set(data.waiting.map((w) => w.sessionId));
  const leftOf = new Set(left.map((l) => l.sessionId));
  const rows: FoldRow[] = [
    ...data.finished.rows.filter((r) => !leftOf.has(r.sessionId)).map((r) => ({ ...r, kind: 'finished' as const })),
    ...left,
  ];
  return rows.filter(notAway(away)).filter((r) => {
    if (taken.has(r.sessionId)) return false;
    taken.add(r.sessionId);
    return true;
  });
}
