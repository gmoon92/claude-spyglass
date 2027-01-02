/**
 * long-talks.ts — 길어진 대화. GET /api/usage/long-talks → LongTalksResponse
 *
 * 가리기를 켜면 화면이 숨길 글: name.
 *
 * 의존성: 타입뿐(웹 번들에도 들어간다).
 */
import type { ContextBasis } from './context';

export interface LongTalk {
  sessionId: string;
  /** 대화 이름 — 내가 처음 한 말. */
  name: string;
  /** 담을 수 있는 길이 가운데 지금 쓴 몫(0~1). */
  share: number;
  /** share 를 나눈 값. */
  basis: ContextBasis;
  /** 길다고 볼 만한가. null 이면 아직 넉넉하다. */
  stage: 'warn' | 'critical' | null;
}

export interface LongTalksResponse {
  /** 긴 것부터. 창을 닫지 않았고 하루 안에 쓴 대화만. 워커의 대화와 내가 말을 건 적 없는 대화는 없다. */
  rows: LongTalk[];
}
