/** features/now/now-rows.ts — 답이 온 대화와 하다 만 일의 차례(순수). 호출자: features/today/use-glance.ts */
import type { NowFinished, NowLeft, NowResponse, NowWaiting } from '@spyglass/types';

/** 카드 한 장. finished 에는 종류가 없어 붙인다. */
export type FoldRow = (NowFinished & { kind: 'finished' }) | NowLeft;

/** 치운 줄 — 열쇠와 치운 때. 서버가 답하기 전에도 바로 빼는 데 쓴다. */
export type Away = Readonly<Record<string, number>>;

/** 치운 뒤에 새 기록이 생긴 줄은 다시 나온다(서버와 같은 규칙). */
export const notAway = (away: Away) => (x: { key: string; at: number }): boolean => away[x.key] === undefined || x.at > away[x.key];

/** 내 답이나 허락을 기다리는 것의 수. 오류로 멈춘 대화는 답할 것이 없어 세지 않는다(메뉴 막대도 같다). */
export const needInput = (waiting: readonly NowWaiting[], away: Away): number => waiting.filter((w) => w.kind !== 'stuck' && notAway(away)(w)).length;

/** 답이 와 있는 대화가 먼저, 하다 만 일이 그다음. 뒤의 것은 늦게 오므로 아래에 붙여야 줄이 밀리지 않는다. 한 대화는 한 줄이다. */
export function foldRows(data: NowResponse, left: readonly NowLeft[], away: Away): FoldRow[] {
  const taken = new Set(data.waiting.map((w) => w.sessionId));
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
