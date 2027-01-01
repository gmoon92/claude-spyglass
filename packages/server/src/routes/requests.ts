/**
 * /api/requests/* 라우트 — Request 도메인.
 *
 * @description
 *   srp-redesign Phase 2: api.ts(406줄) 분해 결과.
 *   변경 이유: "Request 조회 정책·정규화 결과 노출 변경".
 *
 *   포함 라우트 (3개):
 *   - GET /api/requests
 *   - GET /api/requests/top?from=&to=&session_id=&limit=  (토큰 큰 순, payload 원문 제외)
 *       줄마다 calls·rereadShare — 그 기록이 든 부탁이 API 를 부른 횟수와 쌓인 대화를 다시 읽은 몫(0~1). 모르면 null.
 *   - GET /api/requests/by-type/:type
 *
 *   목록·by-type 은 NormalizedRequest 정규화를 거쳐 응답한다(ADR-001 log-view-unification).
 *   top 은 대시보드 "토큰을 가장 많이 쓴 요청"용 — 정규화 없이 행에 부탁의 까닭만 더하고, payload 원문은 storage 에서 뺀다.
 */

import {
  askCostAt,
  getAllRequests,
  getP95DurationMs,
  getRequestById,
  getRequestsByType,
  getTopTokenRequests,
  resolveProjectScope,
} from '@spyglass/storage';
import { normalizeRequests } from '../domain/request-normalizer';
import { enrichWithAnomalies } from '../domain/anomaly-enricher';
import { jsonResponse, parseListLimit, parseMsParam, takeList, type RouteHandler } from './_shared';

/** /api/requests/top limit 기본값과 상한. */
const TOP_DEFAULT_LIMIT = 10;
const TOP_MAX_LIMIT = 100;

/**
 * 응답 직전 anomaly 필드 부여 (anomaly-bloated-sys ADR-003).
 *
 * 클라이언트는 본 함수가 채운 `bloated_sys` / `agent_spike` 필드를 그대로 표시한다.
 * (거울 계산 금지 — `packages/web/assets/js/anomaly.js`)
 *
 * SSoT 쌍:
 *  - packages/server/src/metrics/calculators/anomaly.ts (검출 알고리즘 SSoT)
 *  - packages/server/src/domain/anomaly-enricher.ts (행 부여 정책)
 *  - packages/web/assets/js/anomaly.js (표시만 — 계산 폐기)
 */
export const requestsRouter: RouteHandler = (_req, db, url, path, method) => {
  // GET /api/requests — ADR-001: 응답 직전 정규화 + anomaly 부여 (ADR-003)
  if (path === '/api/requests' && method === 'GET') {
    const page = parseListLimit(url);
    if (page instanceof Response) return page;
    const fromTs = url.searchParams.get('from') ? parseInt(url.searchParams.get('from')!, 10) : undefined;
    const toTs = url.searchParams.get('to') ? parseInt(url.searchParams.get('to')!, 10) : undefined;
    // ?project= — 그 프로젝트 세션의 요청만(프로젝트 선택 전체 적용). 비우면 전체.
    const project = url.searchParams.get('project')?.trim() || null;
    const scope = resolveProjectScope(db, project);
    const { rows, meta } = takeList(page, (n) => getAllRequests(db, n, fromTs, toTs, scope));
    const requests = enrichWithAnomalies(db, normalizeRequests(rows));
    const p95DurationMs = getP95DurationMs(db, fromTs, toTs, scope);
    return jsonResponse({ success: true, data: requests, meta: { total: requests.length, ...meta, p95DurationMs, project } });
  }

  // GET /api/requests/:id/payload — 단건 full payload lazy-load (additive).
  //   피드/목록 응답은 payload 미포함(getAllRequests·getRequestsByType — 전송량 절감)이라,
  //   특정 행의 본문 전체가 필요할 때(행 펼침·turn lazy-load) 이 경로로 단건만 회수한다.
  //   getRequestById(read.ts) 재사용 — LEFT JOIN request_payloads + decodeText SSoT 경유.
  //   대화 기능 전용이 아니다(피드 행 펼침 등 어느 화면이든 재사용 가능한 독립 primitive).
  {
    const m = path.match(/^\/api\/requests\/([^/]+)\/payload$/);
    if (m && method === 'GET') {
      const id = decodeURIComponent(m[1]);
      const row = getRequestById(db, id);
      if (!row) return jsonResponse({ success: false, error: 'request not found' }, 404);
      // payload 는 평문 디코드 완료(null 가능 — 본문 없는 행). preview 도 함께 제공(폴백 용도).
      return jsonResponse({
        success: true,
        data: { id: row.id, payload: row.payload ?? null, preview: row.preview ?? null },
      });
    }
  }

  // GET /api/requests/top
  if (path === '/api/requests/top' && method === 'GET') {
    const from = parseMsParam(url.searchParams.get('from'));
    const to = parseMsParam(url.searchParams.get('to'));
    if (from === undefined || to === undefined) {
      return jsonResponse({ success: false, error: 'from/to must be ms epoch integers' }, 400);
    }
    const rawLimit = parseInt(url.searchParams.get('limit') || '', 10);
    const limit = Number.isFinite(rawLimit) ? Math.min(TOP_MAX_LIMIT, Math.max(1, rawLimit)) : TOP_DEFAULT_LIMIT;
    const sessionId = url.searchParams.get('session_id') || undefined;
    // ?project= — 그 프로젝트 세션의 요청 중에서 고른다(프로젝트 선택 전체 적용). 비우면 전체.
    const project = url.searchParams.get('project')?.trim() || null;
    const requests = getTopTokenRequests(
      db, limit, sessionId, { fromTs: from ?? undefined, toTs: to ?? undefined }, resolveProjectScope(db, project),
    ).map((r) => ({ ...r, ...askCostAt(db, r.session_id, r.timestamp) }));
    return jsonResponse({ success: true, data: requests, meta: { from, to, limit, project } });
  }

  // GET /api/requests/by-type/:type — ADR-001: 응답 직전 정규화 + anomaly 부여 (ADR-003)
  if (path.match(/^\/api\/requests\/by-type\/[^\/]+$/) && method === 'GET') {
    const type = path.split('/')[4] as 'prompt' | 'tool_call' | 'system';
    const page = parseListLimit(url);
    if (page instanceof Response) return page;
    const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10));
    const fromTs = url.searchParams.get('from') ? parseInt(url.searchParams.get('from')!, 10) : undefined;
    const toTs   = url.searchParams.get('to')   ? parseInt(url.searchParams.get('to')!,   10) : undefined;
    const project = url.searchParams.get('project')?.trim() || null;
    const scope = resolveProjectScope(db, project);
    const { rows, meta } = takeList(page, (n) => getRequestsByType(db, type, n, offset, fromTs, toTs, scope));
    const requests = enrichWithAnomalies(db, normalizeRequests(rows));
    return jsonResponse({ success: true, data: requests, meta: { total: requests.length, ...meta, offset, project } });
  }

  return null;
};
