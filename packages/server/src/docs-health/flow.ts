/**
 * docs-health/flow.ts — 연계 흐름 기간 집계 (5.1 HR4, 기획 hitrate-plan 3절·K8·K11)
 *
 * 왜 있나: 5.0 관계 그래프(graph DB unified-flow)는 최근 몇 턴만 봐서 대부분 비어 있었다. 선택 기간 전체의 사람 턴 묶음에서
 *   문서(Skill·Agent·직접 호출)가 어떻게 이어졌는지를 센다. 원인처럼 말하지 않는다 — child 만 실제 호출이고 나머지는 순서다.
 *
 * 선 종류(묶음 하나는 같은 선에 한 번만 센다):
 *   child : 부모 호출 ID 로 이어진 실제 호출(에이전트 안에서 부른 스킬 등). child 로 센 짝은 same 으로 또 세지 않는다.
 *   same  : 같은 묶음 안, 문서별 첫 호출 시각 순서 A → B.
 *   next  : 같은 세션 바로 다음 묶음 — 앞 묶음의 A → 뒤 묶음의 B(A ≠ B).
 *   co    : 같은 묶음, 첫 호출 시각이 같아 순서 모름. from/to 는 이름순(방향 없음).
 * 손으로 한 실행(K11): 규칙 판정(hit-rate/judge)의 묶음별 결과 manual(놓침)·guided(지침 적용 중)를 그 묶음에서 부른 문서와
 *   same 으로 잇는다. 부른 문서가 없으면 앞 묶음 문서와 next. 선 굵기(turns)에는 넣지 않는다(시안: 굵기는 Skill 턴만).
 *   묶음 안 손 실행 시각은 쓰지 않는다 — 같은 묶음이면 순서를 보지 않고 부른 문서 → 손으로 한 문서로 둔다(한계).
 *
 * 사람 출처 묶음과 새 지시 묶음(다른 세션 메시지·예약 실행)만 센다(화면 머리말 "사람 턴 기준", 5.1.0 개발 결정): 출처를 모르는 묶음(판정 보류 — 한도 리셋 알림 같은 글)과
 *   첫 사람 턴 전 자동 묶음은 노드·선·근거에 넣지 않는다. 이웃 턴은 바로 다음 사람 묶음이다(사이의 보류 묶음은 건너뛴다).
 *   묶음 정의 자체(judge buildGroups)는 그대로 두고 여기서 거른다.
 *
 * 입력은 서버 hit-rate/service computeDocsHealth 가 규칙 판정과 같은 묶음(judge buildGroups)으로 만들어 넘긴다.
 * 결과의 evidence(선마다 근거 묶음)는 서버 안 값 — /api/docs-health/flow 응답에서 빼고 /flow/evidence 가 꺼낸다.
 */

import type { Group } from '../hit-rate/judge';

export type FlowDocKind = 'skill' | 'agent' | 'command';
export type FlowRel = 'child' | 'same' | 'next' | 'co';

export interface FlowCall {
  kind: FlowDocKind;
  name: string;
  timestamp: number;
  tool_use_id: string | null;
  parent_tool_use_id: string | null;
}

/** 사람 턴 묶음(K8) — turn_id 는 묶음의 사람 턴. 세션·시각 순으로 넘긴다. */
export interface FlowGroup {
  session_id: string;
  turn_id: string;
  at: number;
  /** 묶음 출처(judge buildGroups). 'human' 과 'instructed'(다른 세션 메시지·예약 실행)만 센다 — 보류(unknown)·첫 사람 턴 전 자동(auto-only)은 뺀다. */
  origin: Group['origin'];
}

/** 규칙 판정의 묶음 × 규칙 문서 결과(hit-rate/judge TurnVerdict 에서). 규칙 문서는 스킬 이름이다. */
export interface FlowVerdict {
  session_id: string;
  turn_id: string;
  doc: string;
  verdict: 'called' | 'guided' | 'direct' | 'manual' | 'held';
}

export interface FlowDocRef {
  kind: FlowDocKind;
  name: string;
}

export interface FlowNode extends FlowDocRef {
  calls: number;
  /** 같은 묶음에서 바로 앞 호출과 같은 문서를 다시 부른 수(시안 "이어서 다시 부른 n번은 뺌"). */
  self: number;
  /** 규칙(서명)이 있는 문서 — 손으로 한 실행을 셀 수 있다. */
  ruled: boolean;
}

export interface FlowEdge {
  key: string;
  from: FlowDocRef;
  to: FlowDocRef;
  rel: FlowRel;
  /** 두 문서가 호출로 이어진 묶음 수 — 선 굵기. */
  turns: number;
  /** to 를 그 스킬 지침대로 손으로 실행한 묶음(K11 — 놓침 아님). */
  guided: number;
  /** to 를 손으로 실행한 놓침(K11 적용 뒤). */
  manual: number;
  /** from·to 중 규칙이 있는 문서가 있나 — false 면 화면이 손 칸을 비운다. */
  ruled: boolean;
}

export interface FlowEvidenceRef {
  session_id: string;
  turn_id: string;
  at: number;
  kind: 'skill' | 'guided' | 'manual';
}

export interface DocsFlowResult {
  groups: number;
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** 상위 흐름 키 3개(turns + guided + manual 많은 순) — 본 화면 1차 문장. */
  top: string[];
  /** 선 키 → 근거 묶음(최근순, 한도까지)과 전체 수. 서버 안 값. */
  evidence: Map<string, { total: number; turns: FlowEvidenceRef[] }>;
}

export const FLOW_TOP = 3;
export const FLOW_EVIDENCE_LIMIT = 100;

const docKey = (d: FlowDocRef): string => `${d.kind}:${d.name}`;

export function flowKey(rel: FlowRel, a: FlowDocRef, b: FlowDocRef): string {
  return rel === 'co' ? `co:${[docKey(a), docKey(b)].sort().join('~')}` : `${rel}:${docKey(a)}>${docKey(b)}`;
}

export function buildFlow(
  input: { groups: ReadonlyArray<FlowGroup & { calls: ReadonlyArray<FlowCall> }>; verdicts: ReadonlyArray<FlowVerdict>; ruledDocs: ReadonlySet<string> },
  opts: { evidenceLimit?: number } = {},
): DocsFlowResult {
  const limit = opts.evidenceLimit ?? FLOW_EVIDENCE_LIMIT;
  const ruled = (d: FlowDocRef): boolean => d.kind === 'skill' && input.ruledDocs.has(d.name);
  const nodes = new Map<string, FlowNode>();
  const edges = new Map<string, FlowEdge>();
  const refs = new Map<string, FlowEvidenceRef[]>();

  const handByGroup = new Map<string, FlowVerdict[]>();
  for (const v of input.verdicts) {
    if (v.verdict !== 'manual' && v.verdict !== 'guided') continue;
    const k = `${v.session_id}\u0000${v.turn_id}`;
    (handByGroup.get(k) ?? handByGroup.set(k, []).get(k)!).push(v);
  }
  // 부모 찾기 — 기간 안 모든 호출의 tool_use_id → 문서(부모가 다른 묶음에 있어도 이어진다).
  const byToolUse = new Map<string, FlowDocRef>();
  for (const gr of input.groups) for (const c of gr.calls) if (c.tool_use_id) byToolUse.set(c.tool_use_id, { kind: c.kind, name: c.name });
  // 부모 호출은 보류 묶음에 있어도 찾는다(자식이 사람 묶음이면 그 선은 센다).

  const bump = (rel: FlowRel, a: FlowDocRef, b: FlowDocRef, field: 'turns' | 'guided' | 'manual', gr: FlowGroup): void => {
    const [from, to] = rel === 'co' && docKey(b) < docKey(a) ? [b, a] : [a, b];
    const key = flowKey(rel, from, to);
    let e = edges.get(key);
    if (!e) {
      e = { key, from, to, rel, turns: 0, guided: 0, manual: 0, ruled: ruled(from) || ruled(to) };
      edges.set(key, e);
    }
    e[field] += 1;
    (refs.get(key) ?? refs.set(key, []).get(key)!).push({
      session_id: gr.session_id, turn_id: gr.turn_id, at: gr.at, kind: field === 'turns' ? 'skill' : field,
    });
  };

  let prev: { session_id: string; docs: FlowDocRef[] } | null = null;
  let humanGroups = 0;
  for (const gr of input.groups) {
    if (gr.origin !== 'human' && gr.origin !== 'instructed') continue;
    humanGroups += 1;
    const calls = [...gr.calls].sort((a, b) => a.timestamp - b.timestamp);
    const first = new Map<string, { doc: FlowDocRef; at: number }>();
    let last: string | null = null;
    for (const c of calls) {
      const doc = { kind: c.kind, name: c.name };
      const k = docKey(doc);
      const n = nodes.get(k) ?? nodes.set(k, { ...doc, calls: 0, self: 0, ruled: ruled(doc) }).get(k)!;
      n.calls += 1;
      if (last === k) n.self += 1;
      last = k;
      if (!first.has(k)) first.set(k, { doc, at: c.timestamp });
    }
    const docs = [...first.values()].sort((a, b) => a.at - b.at || (docKey(a.doc) < docKey(b.doc) ? -1 : 1));

    const childPairs = new Set<string>();
    for (const c of calls) {
      const parent = c.parent_tool_use_id ? byToolUse.get(c.parent_tool_use_id) : undefined;
      const child = { kind: c.kind, name: c.name };
      if (!parent || docKey(parent) === docKey(child)) continue;
      const pk = `${docKey(parent)}>${docKey(child)}`;
      if (childPairs.has(pk)) continue;
      childPairs.add(pk);
      bump('child', parent, child, 'turns', gr);
    }
    for (let i = 0; i < docs.length; i += 1) {
      for (let j = i + 1; j < docs.length; j += 1) {
        const a = docs[i]!, b = docs[j]!;
        if (childPairs.has(`${docKey(a.doc)}>${docKey(b.doc)}`) || childPairs.has(`${docKey(b.doc)}>${docKey(a.doc)}`)) continue;
        bump(a.at === b.at ? 'co' : 'same', a.doc, b.doc, 'turns', gr);
      }
    }
    const samePrev = prev && prev.session_id === gr.session_id ? prev.docs : [];
    for (const a of samePrev) for (const b of docs) if (docKey(a) !== docKey(b.doc)) bump('next', a, b.doc, 'turns', gr);

    for (const v of handByGroup.get(`${gr.session_id}\u0000${gr.turn_id}`) ?? []) {
      const hand: FlowDocRef = { kind: 'skill', name: v.doc };
      const field = v.verdict === 'manual' ? 'manual' : 'guided';
      const here = docs.map((d) => d.doc).filter((d) => docKey(d) !== docKey(hand));
      if (here.length > 0) for (const a of here) bump('same', a, hand, field, gr);
      else for (const a of samePrev) if (docKey(a) !== docKey(hand)) bump('next', a, hand, field, gr);
    }
    prev = { session_id: gr.session_id, docs: docs.map((d) => d.doc) };
  }

  const edgeList = [...edges.values()].sort((a, b) => b.turns - a.turns || (a.key < b.key ? -1 : 1));
  const weight = (e: FlowEdge): number => e.turns + e.guided + e.manual;
  const top = [...edgeList].sort((a, b) => weight(b) - weight(a) || b.turns - a.turns || (a.key < b.key ? -1 : 1)).slice(0, FLOW_TOP).map((e) => e.key);
  const evidence = new Map<string, { total: number; turns: FlowEvidenceRef[] }>();
  for (const [key, list] of refs) {
    evidence.set(key, { total: list.length, turns: [...list].sort((a, b) => b.at - a.at).slice(0, limit) });
  }
  return {
    groups: humanGroups,
    nodes: [...nodes.values()].sort((a, b) => b.calls - a.calls || (docKey(a) < docKey(b) ? -1 : 1)),
    edges: edgeList,
    top,
    evidence,
  };
}
