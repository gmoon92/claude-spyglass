/**
 * features/now/now-rows.ts — 「지금」 목록에 세울 줄(순수)
 *
 * 보고 있는 동안 줄은 저절로 움직이지 않는다. 새로 생긴 일은 맨 아래에 붙고, 이어진 대화는 그 자리에서 「다시 이어졌습니다」가 된다.
 * 서버의 차례로 다시 세우는 것은 화면을 새로 열었을 때와 사람이 다른 줄을 골랐을 때뿐이다.
 *
 * 호출 흐름: NowScreen → freshRows · mergeRows · settleRows · followRow · leaveRows · foldRows.
 */
import type { NowFinished, NowLeft, NowResponse, NowWaiting } from '@spyglass/types';

export interface NowRow {
  item: NowWaiting;
  /**
   * live: 기다리는 중, again: 다시 이어짐, checking: 물음이 목록에서 빠져 하다 만 일로 옮겨 갔는지 묻는 중,
   * left: 30분이 넘도록 답이 없어 옮겨 간 물음, gone: 기다리지 않음(까닭은 모름)
   */
  state: 'live' | 'checking' | 'left' | 'again' | 'gone';
  /** state 가 left 일 때의 줄. */
  left?: NowLeft;
  /** 「n개 더」 뒤에 있다. 숨은 줄은 늘 맨 아래라, 새 줄이 보이거나 숨은 줄이 나와도 보던 줄이 밀리지 않는다. */
  hidden?: boolean;
}

/** 접힌 줄 「답이 와 있는 대화」. finished 에는 종류가 없어 붙인다. */
export type FoldRow = (NowFinished & { kind: 'finished' }) | NowLeft;

/** 치운 줄 — 열쇠와 치운 때. 서버가 답하기 전에도 바로 빼는 데 쓴다. */
export type Away = Readonly<Record<string, number>>;

/** 치운 뒤에 새 기록이 생긴 줄은 다시 나온다(서버와 같은 규칙). */
export const notAway = (away: Away) => (x: { key: string; at: number }): boolean => away[x.key] === undefined || x.at > away[x.key];

/** 기다리는 줄은 급한 차례로 이만큼만 먼저 보인다. 나머지는 「n개 더」. */
const FIRST_ROWS = 5;

const waits = (r: NowRow): boolean => r.state === 'live' || r.state === 'checking';

/** 보이는 기다리는 줄이 모자라면 숨은 줄을 위부터 채운다. */
function fill(rows: readonly NowRow[]): NowRow[] {
  let room = FIRST_ROWS - rows.filter((r) => waits(r) && !r.hidden).length;
  return rows.map((r) => (r.hidden && room-- > 0 ? { ...r, hidden: false } : r));
}

/** 서버의 차례. all 이면 숨기지 않는다. */
export const freshRows = (waiting: readonly NowWaiting[], all = false): NowRow[] => waiting.map((item, i) => ({ item, state: 'live', hidden: !all && i >= FIRST_ROWS }));

/** 그 대화가 다시 움직인 것을 기록으로 아는가. */
function movedOn(data: NowResponse, { sessionId, at }: NowWaiting): boolean {
  return data.settling.includes(sessionId) || data.running.some((r) => r.sessionId === sessionId) || data.finished.rows.some((r) => r.sessionId === sessionId && r.at > at);
}

/** 새 답을 보던 줄 위에 얹는다. 보던 줄의 차례는 그대로고, 새로 온 줄은 다섯을 넘어도 보인다. */
export function mergeRows(rows: readonly NowRow[], waiting: readonly NowWaiting[], data: NowResponse, away: Away): NowRow[] {
  const now = new Map(waiting.map((w) => [w.key, w]));
  const take = (w: NowWaiting | undefined): NowWaiting | undefined => { if (w) now.delete(w.key); return w; };
  const stay = notAway(away);
  const same = rows.filter((r) => stay(r.item) && !(r.left && !stay(r.left))).map((r) => ({ r, item: take(now.get(r.item.key)) }));
  const next = same.flatMap(({ r, item }): NowRow[] => {
    if (item) return [{ item, state: 'live', hidden: r.hidden }];
    // 본 적 없는 줄은 말없이 뺀다.
    if (r.hidden) return [];
    // 같은 대화가 다른 일로 기다리면 그 자리에서 바뀐다.
    const other = take([...now.values()].find((w) => w.sessionId === r.item.sessionId));
    if (other) return [{ item: other, state: 'live' }];
    if (r.state === 'again') return [r];
    if (movedOn(data, r.item)) return [{ item: r.item, state: 'again' }];
    return [r.state === 'live' ? { ...r, state: r.item.kind === 'stuck' ? 'gone' : 'checking' } : r];
  });
  return fill([...next.filter((r) => !r.hidden), ...[...now.values()].map((item): NowRow => ({ item, state: 'live' })), ...next.filter((r) => r.hidden)]);
}

/** 하다 만 일을 다시 읽은 뒤 — 목록에서 빠진 물음이 거기 있으면 아직 답이 없는 것이다. */
export const settleRows = (rows: readonly NowRow[], left: readonly NowLeft[]): NowRow[] => rows.map((r) => {
  if (r.state !== 'checking') return r;
  const found = left.find((l) => l.kind === 'question' && l.sessionId === r.item.sessionId);
  return found ? { ...r, state: 'left', left: found } : { ...r, state: 'gone' };
});

/** 보던 줄이 다른 줄로 바뀌었으면 그 줄의 열쇠. */
export function followRow(before: readonly NowRow[], after: readonly NowRow[], selected: string | null): string | null {
  const was = before.find((r) => r.item.key === selected);
  if (!was || after.some((r) => r.item.key === selected)) return selected;
  return after.find((r) => r.item.sessionId === was.item.sessionId)?.item.key ?? selected;
}

/** 다른 줄로 옮겨 갈 때 — 더는 기다리지 않는 줄을 뺀다. */
export const leaveRows = (rows: readonly NowRow[], to: string | null): NowRow[] => fill(rows.filter((r) => waits(r) || r.item.key === to));

/** 답이 와 있는 대화가 먼저, 하다 만 일이 그다음. 뒤의 것은 늦게 오므로 아래에 붙여야 줄이 밀리지 않는다. 한 대화는 한 줄이다. rows 는 위에 이미 있는 줄. */
export function foldRows(data: NowResponse, left: readonly NowLeft[], away: Away, rows: readonly NowRow[]): FoldRow[] {
  const taken = new Set([...data.waiting, ...rows.map((r) => r.item)].map((w) => w.sessionId));
  const leftOf = new Set(left.map((l) => l.sessionId));
  const found: FoldRow[] = [
    ...data.finished.rows.filter((r) => !leftOf.has(r.sessionId)).map((r) => ({ ...r, kind: 'finished' as const })),
    ...left,
  ];
  return found.filter(notAway(away)).filter((r) => {
    if (taken.has(r.sessionId)) return false;
    taken.add(r.sessionId);
    return true;
  });
}
