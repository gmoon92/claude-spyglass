/**
 * doc-pairs.ts — 같은 요청에서 함께 사용된 문서: GET /api/docs-health/pairs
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
