/**
 * top-asks.ts — 많이 쓴 부탁. GET /api/usage/top-asks?from=&to=&limit= → TopAsksResponse
 *
 * 쓴 양은 비용 무게다(storage domain/usage-weight.ts). 시각은 ms, 몫은 0~1 이고 반올림하지 않는다. from 을 빼면 to 가 든 날의 자정부터다.
 * 가리기를 켜면 화면이 숨길 글: name, ask, from.ask.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

export interface TopAsk {
  /** 부탁 기록의 id. */
  requestId: string;
  sessionId: string;
  turnId: string;
  /** 대화 이름 — 내가 처음 한 말. 사람이 한 말이 없으면 null. */
  name: string | null;
  /** 내가 친 말. 워커에게 간 지시나 알림처럼 사람이 친 말이 아니면 null. */
  ask: string | null;
  /** 워커가 한 부탁인가. */
  worker: boolean;
  /** 내가 치지 않은 일(워커의 것이거나 ask 가 null)이 나온 내 부탁. 기록으로 이어지지 않으면 null. */
  from: { sessionId: string; turnId: string | null; ask: string } | null;
  at: number;
  /** 그 기간에 쓴 양 가운데 이 부탁의 몫. */
  share: number;
  /** 그 기간에 이 부탁이 API 를 부른 횟수. */
  calls: number;
  /** 이 부탁이 쓴 양 가운데 쌓인 대화를 다시 읽은 몫. 캐시에 새로 담은 것은 넣지 않는다. */
  rereadShare: number;
}

export interface TopAsksResponse {
  /** 그 기간에 쓴 양 모두. 어느 부탁의 것인지 모르는 호출도 든다. */
  weight: number;
  /** 많이 쓴 것부터. */
  rows: TopAsk[];
  /** 내가 친 부탁(ask 가 있고 워커의 것이 아닌 것) 가운데 가장 많이 쓴 것. limit 과 상관없이 찾는다. 없으면 null. */
  mine: TopAsk | null;
}
