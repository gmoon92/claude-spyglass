/**
 * features/docs-health/flow/flow-model.ts — 연계 흐름 화면 모델(5.1 HR4, 순수 함수)
 *
 * 서버가 기간 전체 nodes·edges 를 한 번에 주면(lib/docs-health-flow-api) 화면은 가운데 문서 기준으로 거른다 —
 * 가운데를 바꿀 때 다시 요청하지 않는다. 그리기는 DocsFlowView 가 한다.
 */
import type { DocsFlow, FlowDocRef, FlowEdge } from '../../../lib/docs-health-flow-api';

export type FlowDir = 'prev' | 'next' | 'co';

export interface FlowLine {
  edge: FlowEdge;
  other: FlowDocRef;
  dir: FlowDir;
}

export const sameDoc = (a: FlowDocRef | null | undefined, b: FlowDocRef | null | undefined): boolean =>
  !!a && !!b && a.kind === b.kind && a.name === b.name;

/** 가운데 문서의 앞(to = 가운데)·뒤(from = 가운데)·순서 모름 선. 각 방향 안은 턴 많은 순(같으면 손 실행 많은 순). */
export function linesAround(flow: DocsFlow, center: FlowDocRef): FlowLine[] {
  const out: FlowLine[] = [];
  for (const edge of flow.edges) {
    if (edge.rel === 'co') {
      if (sameDoc(edge.from, center)) out.push({ edge, other: edge.to, dir: 'co' });
      else if (sameDoc(edge.to, center)) out.push({ edge, other: edge.from, dir: 'co' });
    } else if (sameDoc(edge.to, center)) out.push({ edge, other: edge.from, dir: 'prev' });
    else if (sameDoc(edge.from, center)) out.push({ edge, other: edge.to, dir: 'next' });
  }
  const weight = (l: FlowLine): number => l.edge.turns * 1000 + l.edge.manual + l.edge.guided;
  return out.sort((a, b) => weight(b) - weight(a) || (a.other.name < b.other.name ? -1 : 1));
}

/**
 * 가운데 문서 — 고른 문서가 흐름에 있으면 그 문서, 아니면 상위 흐름 첫 줄의 from, 그것도 없으면 호출 많은 노드.
 * keepActive(상세 패널): 고른 문서를 그대로 둔다 — 그 문서의 흐름이 없으면 빈 상태를 그린다.
 */
export function pickCenter(flow: DocsFlow, active: FlowDocRef | null, opts: { keepActive?: boolean } = {}): FlowDocRef | null {
  if (active && opts.keepActive) return active;
  const inFlow = (d: FlowDocRef): boolean => flow.edges.some((e) => sameDoc(e.from, d) || sameDoc(e.to, d));
  if (active && inFlow(active)) return active;
  const first = flow.edges.find((e) => e.key === flow.top[0]);
  if (first) return first.from;
  const node = flow.nodes.find(inFlow) ?? flow.nodes[0];
  return node ? { kind: node.kind, name: node.name } : null;
}

/** 선 굵기 — 호출 턴 비율로 1~5(시안: 굵기는 Skill 턴만). */
export function strokeWidth(turns: number, maxTurns: number): number {
  if (maxTurns <= 0 || turns <= 0) return 1;
  return Math.round((1 + (4 * turns) / maxTurns) * 10) / 10;
}
