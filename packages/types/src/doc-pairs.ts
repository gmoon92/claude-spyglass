/**
 * doc-pairs.ts — 같은 요청에서 함께 사용된 문서
 *   GET /api/docs-health/pairs            → DocPairs (모든 문서)
 *   GET /api/docs-health/pairs?doc=종류:이름 → DocAround (문서 하나의 앞뒤)
 *
 * 읽는 곳: 문서 상세의 「앞뒤로 사용된 문서」, 패널 「함께 사용된 문서」. 둘의 수는 늘 같다.
 */
export interface PairDoc {
  kind: 'skill' | 'agent' | 'command';
  name: string;
}

/** 두 문서를 함께 쓴 요청. 요청 하나는 두 문서마다 한 줄에만 들어, 줄을 더하면 함께 쓴 요청의 수다. */
export interface DocLink {
  /** /api/docs-health/flow/evidence?key= 로 그 요청들을 읽는다. */
  key: string;
  from: PairDoc;
  to: PairDoc;
  /** false 면 어느 쪽이 먼저인지 모른다. */
  ordered: boolean;
  /** 요청의 수. */
  turns: number;
}

export interface DocPairs {
  /** 문서마다 그것을 쓴 요청의 수. */
  docs: Array<PairDoc & { turns: number }>;
  /** 많은 것부터. */
  links: DocLink[];
}

/** 이 문서와 함께 사용된 문서. turns 는 그 요청의 수이고, key 는 DocLink 의 것이다. */
export interface DocNear extends PairDoc {
  key: string;
  turns: number;
}

/** 이 문서의 한쪽. 많은 것부터. */
export interface DocNearSide {
  docs: DocNear[];
  /** 그리지 않는 나머지. turns 는 그 가운데 하나라도 쓴 요청의 수다(겹치면 한 번). */
  rest: { docs: DocNear[]; turns: number } | null;
}

/** 문서 하나의 앞뒤. 함께 쓴 요청은 아래 넷 가운데 한 곳에만 든다. */
export interface DocAround {
  /** 이 문서를 쓴 요청의 수. */
  turns: number;
  /** 이 문서보다 먼저 사용된 것과 나중에 사용된 것. */
  before: DocNearSide;
  after: DocNearSide;
  /** 한 번만 함께 사용된 것. 우연일 수 있어 앞뒤에 넣지 않는다. */
  once: DocNear[];
  /** 어느 쪽이 먼저인지 모르는 것. */
  unordered: DocNear[];
}
