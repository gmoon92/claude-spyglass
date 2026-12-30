/**
 * week.ts — 주간 요약이 보는 「지난주」의 경계.
 *
 * 한 주는 월요일 자정부터 일요일 끝까지(로컬 시간대, 홈의 하루와 같은 자정)다. 서버와 화면이 같은 주를 보게 여기 하나만 둔다.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

export interface LastWeek {
  /** 지난주 월요일 자정(ms). */
  from: number;
  /** 지난주 일요일의 마지막 ms — 기간 조회는 양 끝을 모두 포함한다. */
  to: number;
  /** 그 전주 월요일 자정(ms). */
  prevFrom: number;
}

export function lastWeekOf(now: number): LastWeek {
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  // 날짜로 거슬러 간다 — 일광 절약 시간이 바뀐 주도 자정이 맞게.
  const daysBefore = (days: number): number => new Date(monday).setDate(monday.getDate() - days);
  return { from: daysBefore(7), to: monday.getTime() - 1, prevFrom: daysBefore(14) };
}
