/**
 * limit-week.ts — GET /api/usage/limits/week 의 답: 7일 한도가 이번에 차 온 길(T17)
 *
 * 지금 계정의 지금 창과 바로 앞 창(T25)을 따로 준다. 다른 계정의 값은 없고, 두 창을 한 선으로 잇지 않는다.
 * 의존성: 없음(웹 번들에도 들어간다).
 */
export interface LimitWeekPoint {
  /** 그 시간의 마지막 관측(ms). */
  at: number;
  /** 그때까지 가장 찬 정도(0~100). */
  used: number;
}

export interface LimitWeek {
  /** 이 창이 0 에서 시작한 때. 한도를 본 적이 없으면 null. */
  since: number | null;
  /** 다시 0 이 되는 때. 이미 지났고 아직 새 답이 없으면 null. */
  resets_at: number | null;
  /** 쓴 시간만 온다. 사이는 앞의 높이로 잇는다. */
  points: LimitWeekPoint[];
  /** 같은 계정의 바로 앞 창. 기록이 없으면 null. 마지막 점이 다시 0 이 되기 전에 본 마지막 값이다. */
  last: { since: number; points: LimitWeekPoint[] } | null;
}
