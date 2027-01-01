/**
 * repeats.ts — 되풀이한 부탁. GET /api/repeats → RepeatsResponse
 *
 * 시각은 모두 ms. 가리기를 켜면 화면이 숨길 글: text.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

export interface RepeatedAsk {
  at: number;
  sessionId: string;
  turnId: string | null;
  /** 내가 한 말 그대로. */
  text: string;
  /** 그 턴에서 doc 이 불렸는가. */
  called: boolean;
}

export interface Repeat {
  /** 「이건 아님」으로 뺄 때 /api/now/away 에 kind repeat 로 보낼 열쇠. */
  key: string;
  count: number;
  /** 말한 날의 수. */
  days: number;
  /** 새것부터, 모두. */
  asks: RepeatedAsk[];
  /** 이 부탁에 쓰인 문서. 없으면 null. */
  doc: { kind: 'skill'; name: string } | null;
  /** doc 이 그 자리에서 불리지 않은 부탁의 수. doc 이 없으면 0. */
  missed: number;
}

export interface RepeatsResponse {
  /** 묶은 때. 마지막 결과를 들고 있다가 주므로 지금보다 앞설 수 있다. */
  asOf: number;
  /** 지난 기록을 아직 담는 중인가. 그동안은 수가 모자라므로 rows 를 비워 준다 — 「없음」으로 보이지 않는다. */
  filling: boolean;
  /** 많이 한 것부터. 묶음은 비슷함으로 어림한 것이라 수를 세어 보이지 않는다. */
  rows: Repeat[];
}
