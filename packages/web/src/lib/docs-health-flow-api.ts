/**
 * lib/docs-health-flow-api.ts — 문서 건강 연계 흐름(5.1 HR4) 읽기
 *
 * 서버 계약(routes/docs-health-flow.ts, 메타 조수·웹 중간 대장 합의 2026-12-11):
 *   GET /api/docs-health/flow?from=&to=&project=          → { range, groups, nodes, edges, top } — 기간 전체를 한 번에
 *   GET /api/docs-health/flow/evidence?key=&limit=&…       → { key, total, turns[] } — 선을 누르면
 *   상태는 /api/docs-health 와 같다: 200 ready·stale / 202 computing(retry_after_ms) / 500. 404 = 이 기능이 없는 옛 서버.
 * "턴" 은 사람 턴 묶음(K8). 가운데 문서 고르기는 화면이 nodes·edges 를 거른다(다시 요청하지 않는다).
 *
 * 호출자: features/docs-health/flow/use-docs-flow.ts
 */
import type { DocsHealthQuery } from './docs-health-api';

const FLOW_PATH = '/api/docs-health/flow';
const EVIDENCE_PATH = '/api/docs-health/flow/evidence';
const GLOBAL_PROJECT_KEY = '__global__';
const TIMEOUT_MS = 20_000;
const RETRY_DEFAULT_MS = 1_500;

export type FlowDocKind = 'skill' | 'agent' | 'command';
export type FlowRel = 'child' | 'same' | 'next' | 'co';

export interface FlowDocRef {
  kind: FlowDocKind;
  name: string;
}

export interface FlowNode extends FlowDocRef {
  calls: number;
  /** 같은 묶음에서 바로 다시 부른 호출 수. */
  self: number;
  ruled: boolean;
}

export interface FlowEdge {
  key: string;
  from: FlowDocRef;
  to: FlowDocRef;
  rel: FlowRel;
  /** 호출로 이어진 묶음 수 = 선 굵기. */
  turns: number;
  /** to 를 지침대로 손으로 실행한 묶음(K11 — 놓침 아님). */
  guided: number;
  /** to 를 손으로 실행한 놓침(K11 적용 뒤). */
  manual: number;
  /** false 면 손 칸을 비운다(규칙이 없는 문서). */
  ruled: boolean;
}

export interface DocsFlow {
  range: { from: number; to: number };
  groups: number;
  nodes: FlowNode[];
  edges: FlowEdge[];
  top: string[];
}

export interface FlowEvidenceTurn {
  session_id: string;
  turn_id: string;
  at: number;
  project: string | null;
  kind: 'skill' | 'guided' | 'manual';
  /** 묶음 사람 프롬프트 앞 120자. 원문이 정리됐으면 null. 가리기 대상. */
  excerpt: string | null;
}

export interface FlowEvidence {
  key: string;
  total: number;
  turns: FlowEvidenceTurn[];
}

export type FlowRead<T> =
  | { kind: 'ready'; data: T; stale: boolean; retryAfterMs: number }
  | { kind: 'computing'; retryAfterMs: number }
  | { kind: 'unavailable' }
  | { kind: 'unreadable' };

const KINDS = new Set(['skill', 'agent', 'command']);
const RELS = new Set(['child', 'same', 'next', 'co']);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const num = (v: unknown): number => (isNum(v) ? v : 0);

function docRef(v: unknown): FlowDocRef | null {
  if (!isObj(v) || typeof v.name !== 'string' || !KINDS.has(String(v.kind))) return null;
  return { kind: v.kind as FlowDocKind, name: v.name };
}

export function parseDocsFlow(v: unknown): DocsFlow | null {
  if (!isObj(v) || !Array.isArray(v.nodes) || !Array.isArray(v.edges)) return null;
  const range = isObj(v.range) ? { from: num(v.range.from), to: num(v.range.to) } : { from: 0, to: 0 };
  const nodes: FlowNode[] = [];
  for (const n of v.nodes) {
    const ref = docRef(n);
    if (ref && isObj(n)) nodes.push({ ...ref, calls: num(n.calls), self: num(n.self), ruled: n.ruled === true });
  }
  const edges: FlowEdge[] = [];
  for (const e of v.edges) {
    if (!isObj(e) || typeof e.key !== 'string' || !RELS.has(String(e.rel))) continue;
    const from = docRef(e.from);
    const to = docRef(e.to);
    if (!from || !to) continue;
    edges.push({ key: e.key, from, to, rel: e.rel as FlowRel, turns: num(e.turns), guided: num(e.guided), manual: num(e.manual), ruled: e.ruled === true });
  }
  const keys = new Set(edges.map((e) => e.key));
  const top = Array.isArray(v.top) ? v.top.filter((k): k is string => typeof k === 'string' && keys.has(k)) : [];
  return { range, groups: num(v.groups), nodes, edges, top };
}

export function parseFlowEvidence(v: unknown): FlowEvidence | null {
  if (!isObj(v) || typeof v.key !== 'string' || !Array.isArray(v.turns)) return null;
  const turns: FlowEvidenceTurn[] = [];
  for (const t of v.turns) {
    if (!isObj(t) || typeof t.session_id !== 'string' || typeof t.turn_id !== 'string') continue;
    const kind = t.kind === 'guided' || t.kind === 'manual' ? t.kind : 'skill';
    turns.push({
      session_id: t.session_id, turn_id: t.turn_id, at: num(t.at), kind,
      project: typeof t.project === 'string' ? t.project : null,
      excerpt: typeof t.excerpt === 'string' ? t.excerpt : null,
    });
  }
  return { key: v.key, total: num(v.total), turns };
}

function query(q: DocsHealthQuery, extra: Record<string, string> = {}): string {
  const qs = new URLSearchParams(extra);
  if (isNum(q.from)) qs.set('from', String(q.from));
  if (isNum(q.to)) qs.set('to', String(q.to));
  if (q.project && q.project !== GLOBAL_PROJECT_KEY) qs.set('project', q.project);
  return qs.toString();
}

async function read<T>(url: string, parse: (v: unknown) => T | null, signal?: AbortSignal): Promise<FlowRead<T>> {
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (res.status === 404) return { kind: 'unavailable' };
    if (!res.ok) return { kind: 'unreadable' };
    const json = (await res.json()) as { success?: boolean; status?: unknown; data?: unknown; retry_after_ms?: unknown };
    if (!json.success) return { kind: 'unreadable' };
    const retryAfterMs = isNum(json.retry_after_ms) && json.retry_after_ms > 0 ? json.retry_after_ms : RETRY_DEFAULT_MS;
    if (res.status === 202 || json.status === 'computing') return { kind: 'computing', retryAfterMs };
    const data = parse(json.data);
    return data ? { kind: 'ready', data, stale: json.status === 'stale', retryAfterMs } : { kind: 'unreadable' };
  } catch {
    return { kind: 'unreadable' };
  }
}

export function fetchDocsFlow(q: DocsHealthQuery, signal?: AbortSignal): Promise<FlowRead<DocsFlow>> {
  const qs = query(q);
  return read(qs ? `${FLOW_PATH}?${qs}` : FLOW_PATH, parseDocsFlow, signal);
}

export function fetchFlowEvidence(key: string, q: DocsHealthQuery, limit: number, signal?: AbortSignal): Promise<FlowRead<FlowEvidence>> {
  return read(`${EVIDENCE_PATH}?${query(q, { key, limit: String(limit) })}`, parseFlowEvidence, signal);
}
