/**
 * routes/docs-health-flow.ts — 문서 건강 연계 흐름 (5.1 HR4, 기획 hitrate-plan 3절)
 *
 *   GET /api/docs-health/flow?from=&to=&project=
 *     → data { range, groups, nodes, edges, top } — 기간 전체를 한 번에(가운데 문서 고르기는 웹이 거른다, 다시 요청 없음).
 *   GET /api/docs-health/flow/evidence?key=&from=&to=&project=&limit=
 *     → data { key, total, turns[{ session_id, turn_id, at, project, kind: skill|guided|manual, excerpt }] } — 최근순.
 *        limit 기본 20·최대 100. key 없음 400, 그 기간에 없는 key 404. excerpt 는 묶음 사람 프롬프트 앞 120자(가리기는 웹).
 *
 * 계산은 문서 건강과 같은 것을 쓴다(hit-rate/service computeDocsHealth 의 flow, Worker 안, 같은 캐시 키·5분 캐시·예열).
 * 그래서 상태도 같다: 200 ready·stale(retry_after_ms) / 202 computing / 500 failed. 근거 발췌는 화면에 보일 만큼만 그때 읽는다.
 *
 * 의존성: hit-rate/service getDocsHealthState, docs-health/flow(결과 모양), @spyglass/storage listFlowTurnInfo.
 */
import type { Database } from 'bun:sqlite';
import { listFlowTurnInfo } from '@spyglass/storage';
import type { DocsFlowResult } from '../docs-health/flow';
import { getDocsHealthState, type DocsHealthState } from '../hit-rate/service';
import { DEFAULT_WINDOW_MS, cacheKeyOf, numParam } from './docs-health';
import { jsonResponse, type RouteHandler } from './_shared';

const FLOW_PATH = '/api/docs-health/flow';
const EVIDENCE_PATH = '/api/docs-health/flow/evidence';
const EVIDENCE_DEFAULT = 20;
const EVIDENCE_MAX = 100;

function stateOf(db: Database, url: URL): { state: DocsHealthState; range: { from: number; to: number } } {
  const now = Date.now();
  const fromParam = numParam(url, 'from');
  const toParam = numParam(url, 'to');
  const project = url.searchParams.get('project') || undefined;
  const to = toParam ?? now;
  const from = fromParam ?? to - DEFAULT_WINDOW_MS;
  return { state: getDocsHealthState(db, cacheKeyOf(fromParam, toParam, project), { from, to, project }, now), range: { from, to } };
}

function evidenceOf(db: Database, flow: DocsFlowResult, key: string, limit: number) {
  const ev = flow.evidence.get(key);
  if (!ev) return null;
  const turns = ev.turns.slice(0, limit);
  const info = listFlowTurnInfo(db, turns);
  return {
    key,
    total: ev.total,
    turns: turns.map((t) => {
      const i = info.get(`${t.session_id}\u0000${t.turn_id}`);
      return { ...t, project: i?.project ?? null, excerpt: i?.excerpt ?? null };
    }),
  };
}

export const docsHealthFlowRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET' || (path !== FLOW_PATH && path !== EVIDENCE_PATH)) return null;
  const key = url.searchParams.get('key');
  if (path === EVIDENCE_PATH && !key) return jsonResponse({ success: false, error: 'key is required' }, 400);

  const started = Date.now();
  const { state } = stateOf(db, url);
  if (state.status === 'computing') return jsonResponse({ success: true, status: 'computing', retry_after_ms: state.retryAfterMs }, 202);
  if (state.status === 'failed') return jsonResponse({ success: false, error: state.error }, 500);

  const flow = state.value.flow;
  let data: unknown;
  if (path === FLOW_PATH) {
    const { evidence: _evidence, ...rest } = flow;
    data = { range: state.value.range, ...rest };
  } else {
    const raw = numParam(url, 'limit');
    const limit = Math.max(1, Math.min(EVIDENCE_MAX, Math.floor(raw ?? EVIDENCE_DEFAULT)));
    data = evidenceOf(db, flow, key!, limit);
    if (!data) return jsonResponse({ success: false, error: 'flow not found' }, 404);
  }
  return state.status === 'stale'
    ? jsonResponse({ success: true, status: 'stale', data, retry_after_ms: state.retryAfterMs, meta: { cached: true, computed_ms: Date.now() - started } })
    : jsonResponse({ success: true, status: 'ready', data, meta: { cached: state.cached, computed_ms: Date.now() - started } });
};
