/**
 * features/meta-docs/flow-adapter.ts — unified-flow payload → xyflow Node[]/Edge[] 순수 변환 (xyflow 재작성)
 *
 * 배경: MetaDocsFlow 가 @xyflow/react 로 전환되며, 서버 `/api/graph/unified-flow` 응답(RawFlowNode/edges/
 *   columns)을 xyflow 의 nodes/edges 모델로 옮기는 경계가 필요하다. 본 모듈은 그 변환만 담당하는 순수 함수다
 *   (DOM·React 무관 — 단위 테스트 용이). 좌표는 flow-layout.computePositions(SSoT)가 산출한 컬럼 기반
 *   초기 좌표를 그대로 쓴다(자연폭 측정 후 재배치는 본체의 measure→layout 패스가 reflowColumns 로 수행).
 *
 * 노드 표시 필드(kind/title/layerTone/count/pct/invocations/timeline/subRows/pills 등)는 data 로 옮겨
 *   FlowNodeCard 가 렌더한다(makeNodeFO 와 동일 시각 산출). 엣지는 type(CALL/AFTER)/strength 를 data 로
 *   옮겨 FlowEdge 가 className(.edge-call/.edge-after/.is-strength-*)으로 반영한다.
 *
 * @module features/meta-docs/flow-adapter
 */
import type { Node, Edge } from '@xyflow/react';
import { computePositions, type RawFlowNode, type FlowColumn, type PositionedNode } from './flow-layout';
import type { FlowArgs } from './flow-types';

/** unified-flow 원시 엣지 — flow-graph.FlowEdge(id/source/target) + 표시 메타(type/strength). */
export interface RawFlowEdge {
  id: string;
  source: string;
  target: string;
  /** 'CALL'(인과) | 'AFTER'(시간 흐름). 대소문자 무관 — className 은 소문자화. */
  type?: string;
  /** 빈도 기반 강도 — 'strong'|'medium'|'weak'|'sparse'. */
  strength?: string;
}

/** unified-flow 응답 페이로드(서버 SSoT). enrichUnifiedFlow 산출물. */
export interface UnifiedFlowPayload {
  nodes: RawFlowNode[];
  edges: RawFlowEdge[];
  columns?: FlowColumn[];
  meta?: { centerName?: string };
  /** 서버가 그래프를 읽지 못함(회로 열림·클라이언트 실패) — 빈 노드여도 "호출 이력 없음" 이 아니다(P2). */
  unavailable?: true;
}

/**
 * xyflow 노드 data — PositionedNode 의 표시 필드(좌표 x/y 제외, position 으로 분리) + index signature.
 *   xyflow Node<T extends Record<string, unknown>> 제약을 만족하도록 교차로 index signature 를 부여한다.
 */
export type FlowNodeData = Omit<PositionedNode, 'x' | 'y' | '_expanded'> & {
  /** 하이라이트 경로(.node.is-highlighted) — 본체가 BFS 결과로 주입. */
  highlighted?: boolean;
  [k: string]: unknown;
};

/** xyflow 엣지 data — 표시 className 결정용 메타. */
export interface FlowEdgeData extends Record<string, unknown> {
  /** 소문자 엣지 종류(.edge-call / .edge-after). */
  edgeType: string;
  /** 강도(.is-strength-*) — 없으면 미부여. */
  strength?: string;
  /** 하이라이트 경로(.is-highlighted) — 본체가 BFS 결과로 주입(Task 5). */
  highlighted?: boolean;
  /** 흐름 애니메이션(.is-flowing) — 선택 경로 엣지에만(본체 주입). */
  flowing?: boolean;
}

export type FlowCardNode = Node<FlowNodeData, 'card'>;
export type FlowFlowEdge = Edge<FlowEdgeData>;

/** card 노드 타입 키(nodeTypes 등록 키 SSoT). */
export const FLOW_NODE_TYPE = 'card';
/** flow 엣지 타입 키(edgeTypes 등록 키 SSoT). */
export const FLOW_EDGE_TYPE = 'flow';

/**
 * payload → xyflow 노드. computePositions(컬럼 기반 초기 좌표) 결과를 position+data 로 분해.
 *   columns 미존재/빈 경우 빈 배열(컬럼 매핑 안 된 노드는 computePositions 가 이미 제외).
 */
export function toFlowNodes(payload: UnifiedFlowPayload): FlowCardNode[] {
  const columns = Array.isArray(payload.columns) ? payload.columns : [];
  const positioned = computePositions(payload.nodes, columns);
  return positioned.map((n) => {
    const { x, y, _expanded, ...data } = n;
    void _expanded;
    return {
      id: n.id,
      type: FLOW_NODE_TYPE,
      position: { x, y },
      data: data as FlowNodeData,
    };
  });
}

/** payload → xyflow 엣지. type 소문자화(className), strength 보존. */
export function toFlowEdges(payload: UnifiedFlowPayload): FlowFlowEdge[] {
  const edges = Array.isArray(payload.edges) ? payload.edges : [];
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    type: FLOW_EDGE_TYPE,
    data: {
      edgeType: String(e.type ?? 'call').toLowerCase(),
      ...(e.strength ? { strength: e.strength } : {}),
    },
  }));
}

/** flow-graph BFS 입력용 — xyflow 엣지에서 {id,source,target} 추출(하이라이트 경로 계산 SSoT 재사용). */
export function toGraphEdges(edges: ReadonlyArray<{ id: string; source: string; target: string }>): Array<{
  id: string;
  source: string;
  target: string;
}> {
  return edges.map((e) => ({ id: e.id, source: e.source, target: e.target }));
}

/**
 * unified-flow 요청 쿼리(순수). 프로젝트가 선택되면 project 를 싣는다 — 서버가 그 프로젝트 세션의 호출만 센다.
 * 예전엔 project 를 보내지 않아 흐름 그래프만 전체 프로젝트 기준이라 카탈로그 숫자와 어긋났다(ux-clarity 점검 M-10).
 */
export function buildUnifiedFlowQuery(
  args: FlowArgs,
  range: { from?: number; to?: number },
  globalKey = '__global__',
): URLSearchParams {
  const params = new URLSearchParams();
  params.set('center_kind', args.centerKind);
  params.set('center_name', args.centerName);
  if (typeof args.depth === 'number') params.set('depth', String(args.depth));
  if (range.from !== undefined) params.set('fromTs', String(range.from));
  if (range.to !== undefined) params.set('toTs', String(range.to));
  if (args.project && args.project !== globalKey) params.set('project', args.project);
  return params;
}

/**
 * 처음 보기에서 글자를 읽을 수 있는 최소 배율 — 노드 글자(flow-diagram.css spoke 13px) × 0.85 ≈ 11px(5.0.1 #3).
 * 예전엔 최소 배율 0.25 까지 줄어 읽을 수 없었고(nondev#22), 0.7 에 글자 10~11px 이라 실제 약 7px 였다.
 * 전체 그림은 [전체 보기] 버튼이 따로 연다.
 */
export const READABLE_ZOOM = 0.85;

export interface FlowBox { x: number; y: number; width: number; height: number }

/**
 * 처음 보기 화면(xyflow viewport) — 5.0.1 #3(디자이너 3).
 *  - 전체가 READABLE_ZOOM 이상(최대 1)으로 들어가면 전체 맞춤(가운데).
 *  - 아니면 READABLE_ZOOM 으로 첫 열(맨 왼쪽 노드)부터 — 예전 '중심·이웃만 맞춤' 은 첫 노드를 왼쪽에서 잘랐다.
 *    그러면 중심 노드가 오른쪽 밖에 있으면 중심 오른쪽 끝이 보이도록만 민다.
 *  - 세로는 가운데.
 * @param graph 노드 전체 경계(그래프 좌표) @param view 그래프 칸 크기(px) @param center 중심 노드 경계(없으면 null) @param pad 가장자리 여백(px)
 */
export function initialViewport(
  graph: FlowBox, view: { width: number; height: number }, center: FlowBox | null, pad: number,
): { x: number; y: number; zoom: number } {
  const availW = Math.max(1, view.width - pad * 2);
  const availH = Math.max(1, view.height - pad * 2);
  const fitZoom = Math.min(1, availW / Math.max(1, graph.width), availH / Math.max(1, graph.height));
  const y = (z: number): number => view.height / 2 - (graph.y + graph.height / 2) * z;
  if (fitZoom >= READABLE_ZOOM) {
    return { zoom: fitZoom, x: view.width / 2 - (graph.x + graph.width / 2) * fitZoom, y: y(fitZoom) };
  }
  const z = READABLE_ZOOM;
  let x = pad - graph.x * z;
  if (center) {
    const centerRight = (center.x + center.width) * z + x;
    if (centerRight > view.width - pad) x -= centerRight - (view.width - pad);
  }
  return { zoom: z, x, y: y(z) };
}

/**
 * 그래프 칸 높이를 노드에 맞춘다(5.0.1 #3 — 고정 높이라 아래 약 250px 가 비었다).
 * 노드 높이 × 배율 + 위아래 여백 + 도구줄, [min, max] 로 자른다(max 는 원래 기본 높이).
 */
export function fittedFlowHeight(
  graphHeight: number, zoom: number, o: { toolbar: number; pad: number; min: number; max: number },
): number {
  const h = Math.ceil(graphHeight * zoom + o.pad * 2 + o.toolbar);
  return Math.min(o.max, Math.max(o.min, h));
}

