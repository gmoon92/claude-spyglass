/** features/docs/panels/pairs.ts — 함께 사용된 문서의 이음을 짝으로 모은다. 호출: PairsPanel */
import type { DocLink, PairDoc } from '@spyglass/types';
import { keyOf } from '../docs-weave';

export interface DocPair { id: string; docs: [PairDoc, PairDoc]; turns: number; keys: string[] }

/**
 * 많이 함께 사용된 것부터. 사용된 차례가 다른 이음은 한 짝으로 더한다. 요청 하나는 그 가운데 하나에만 든다.
 * @param only 이 문서의 짝만. 그 문서가 앞에 선다.
 */
export function pairsOf(links: readonly DocLink[], only?: string): DocPair[] {
  const pairs = new Map<string, DocPair>();
  for (const { key, from, to, turns } of links) {
    const [a, b] = [keyOf(from), keyOf(to)];
    if (only !== undefined && a !== only && b !== only) continue;
    const id = [a, b].sort().join(' ');
    const pair = pairs.get(id);
    if (pair) { pair.turns += turns; pair.keys.push(key); }
    else pairs.set(id, { id, docs: b === only ? [to, from] : [from, to], turns, keys: [key] });
  }
  return [...pairs.values()].sort((x, y) => y.turns - x.turns || (x.id < y.id ? -1 : 1));
}
