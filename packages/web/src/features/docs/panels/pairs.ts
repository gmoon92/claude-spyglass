/** features/docs/panels/pairs.ts — 문서의 이음에서 함께 사용된 짝을 고른다. 호출: PairsPanel */
import { keyOf } from '../docs-weave';

export interface FlowDoc { kind: 'skill' | 'agent' | 'command'; name: string }
/** /api/docs-health/flow 에서 읽는 칸. turns 는 두 문서가 이어진 요청의 수다. */
export interface Flow { edges: { key: string; from: FlowDoc; to: FlowDoc; rel: 'child' | 'same' | 'next' | 'co'; turns: number }[] }
export interface DocPair { id: string; docs: [FlowDoc, FlowDoc]; turns: number; keys: string[] }

/**
 * 많이 함께 사용된 것부터. 다음 요청에서 이어진 것(next)은 함께가 아니다.
 * 사용된 차례가 다른 이음은 한 짝으로 더한다. 요청 하나는 그 가운데 하나에만 든다.
 * @param only 이 문서의 짝만. 그 문서가 앞에 선다.
 */
export function pairsOf({ edges }: Flow, only?: string): DocPair[] {
  const pairs = new Map<string, DocPair>();
  for (const { key, from, to, rel, turns } of edges) {
    if (rel === 'next' || turns === 0) continue;
    const [a, b] = [keyOf(from), keyOf(to)];
    if (only !== undefined && a !== only && b !== only) continue;
    const id = [a, b].sort().join(' ');
    const pair = pairs.get(id);
    if (pair) { pair.turns += turns; pair.keys.push(key); }
    else pairs.set(id, { id, docs: b === only ? [to, from] : [from, to], turns, keys: [key] });
  }
  return [...pairs.values()].sort((x, y) => y.turns - x.turns || (x.id < y.id ? -1 : 1));
}
