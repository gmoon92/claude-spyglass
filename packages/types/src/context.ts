/**
 * context.ts — 컨텍스트가 찬 몫을 무엇으로 나눴는지. 몫이나 쓴 토큰을 주는 답은 이것을 함께 준다.
 *
 * Claude Code 의 상태줄은 2.1.336 부터 모델의 한도가 아니라 자동 압축 기준으로 나눈다.
 *
 * 의존성: 없음(웹 번들에도 들어간다).
 */

/**
 * set: 사용자가 정한 자동 압축 기준. default: Claude Code 의 기본 기준.
 * model: 모델의 한도로 나누는 것을 안다(자동 압축을 껐거나, 옛 버전이거나, 기준을 넘겼거나, 모델의 한도에서 압축하는 모델).
 * unknown: 버전이나 설정을 몰라 모델의 한도로 나눴다.
 */
export type ContextWhy = 'set' | 'default' | 'model' | 'unknown';

export interface ContextBasis {
  /** 나눈 토큰. */
  max: number;
  why: ContextWhy;
}
