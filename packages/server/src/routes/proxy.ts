/**
 * /api/proxy-requests/* 라우트 — Proxy 도메인.
 *
 * @description
 *   srp-redesign Phase 2: api.ts(406줄) 분해 결과.
 *   변경 이유: "proxy_requests 노출 정책·payload 디코딩 변경".
 *
 *   포함 라우트 (5개):
 *   - GET /api/proxy-requests          — HTTP 레벨 메트릭
 *   - GET /api/proxy-requests/stats    — 프록시 집계 통계
 *   - GET /api/proxy-requests/:id/messages — payload(zstd) 디코드 후 messages 추출
 *   - GET /api/proxy-requests/first    — 내 요청 하나의 첫 호출(K19). 모양은 @spyglass/types talk-sent.ts
 *   - GET /api/proxy-requests/:id/sent — 그 호출에 실린 글의 이름과 크기. part 를 주면 그 글의 전문
 */

import {
  getProxyRequestById,
  getProxyRequestsBySession,
  countProxyRequestsBySession,
  getProxyStats,
  getRecentProxyRequests,
  reconstructProxyPayloadText,
} from '@spyglass/storage';
import { hideBody } from '../domain/hide-body';
import { firstCallOf, sentOf, sentTextOf } from '../domain/sent-text';
import { jsonResponse, limitMeta, parseListLimit, pathPart, takeList, type RouteHandler } from './_shared';

export const proxyRouter: RouteHandler = (_req, db, url, path, method) => {
  // GET /api/proxy-requests — HTTP 레벨 메트릭 (프록시 수집)
  // ?session_id=... 지정 시 해당 세션의 proxy 요청만 시간 오름차순 반환 (LLM Input 선택기용, 상한을 넘으면 최근 limit 건).
  if (path === '/api/proxy-requests' && method === 'GET') {
    const page = parseListLimit(url, 50);
    if (page instanceof Response) return page;
    const sessionId = url.searchParams.get('session_id');
    if (sessionId) {
      // 상한을 넘으면 가장 최근 limit 건만 온다 — session_total 로 화면이 번호·총 건수를 세션 기준으로 맞춘다.
      const rows = getProxyRequestsBySession(db, sessionId, page.limit);
      const session_total = countProxyRequestsBySession(db, sessionId);
      return jsonResponse({ success: true, data: rows, meta: { total: rows.length, ...limitMeta(page, session_total > rows.length), session_total } });
    }
    const { rows, meta } = takeList(page, (n) => getRecentProxyRequests(db, n));
    return jsonResponse({ success: true, data: rows, meta: { total: rows.length, ...meta } });
  }

  // GET /api/proxy-requests/stats — 프록시 집계 통계
  if (path === '/api/proxy-requests/stats' && method === 'GET') {
    const sinceMs = url.searchParams.get('since')
      ? parseInt(url.searchParams.get('since')!, 10)
      : Date.now() - 24 * 60 * 60 * 1000; // 기본 24시간
    const stats = getProxyStats(db, sinceMs);
    return jsonResponse({ success: true, data: stats });
  }

  if (path === '/api/proxy-requests/first' && method === 'GET') {
    const talk = url.searchParams.get('session_id');
    if (!talk) return jsonResponse({ success: false, error: 'session_id is required' }, 400);
    return jsonResponse({ success: true, data: firstCallOf(db, talk, url.searchParams.get('turn_id')) });
  }

  if (/^\/api\/proxy-requests\/[^/]+\/sent$/.test(path) && method === 'GET') {
    const row = getProxyRequestById(db, pathPart(path.split('/')[3]));
    if (!row) return jsonResponse({ success: false, error: 'proxy request not found' }, 404);
    const part = url.searchParams.get('part');
    const data = part === null ? sentOf(db, row) : sentTextOf(db, row, part);
    return data ? jsonResponse({ success: true, data }) : jsonResponse({ success: false, error: 'part not found' }, 404);
  }

  // GET /api/proxy-requests/:id/messages — payload(zstd) 디코드 후 user messages + system_hash 반환
  // T-09 LLM Input 탭이 의존. 본문(system content)은 미동봉 — 클라이언트가 system_hash로 별도 lazy-fetch.
  if (path.match(/^\/api\/proxy-requests\/[^\/]+\/messages$/) && method === 'GET') {
    const id = pathPart(path.split('/')[3]);
    const row = getProxyRequestById(db, id);
    if (!row) return jsonResponse({ success: false, error: 'proxy request not found' }, 404);

    // payload → 평문 JSON 복원 → body.messages 추출.
    // CAS Phase 3: reconstructProxyPayloadText가 payload_manifest_algo로 CAS/레거시를 분기(SSoT).
    //   레거시 행(manifest NULL)은 기존 decodeBlob 경로와 동일 — 회귀 없음.
    // graceful — 실패해도 200 with empty(+decode_error).
    let messages: unknown[] = [];
    let decodeError: string | null = null;
    const { text, error } = reconstructProxyPayloadText(db, row);
    if (error) {
      decodeError = error;
    } else if (text) {
      try {
        const body = JSON.parse(text) as { messages?: unknown };
        if (Array.isArray(body.messages)) messages = body.messages;
      } catch (err) {
        decodeError = (err as Error).message ?? 'parse failed';
      }
    }

    return jsonResponse({
      success: true,
      data: {
        id: row.id,
        system_hash: row.system_hash,
        system_byte_size: row.system_byte_size,
        messages: hideBody(messages, true), // 도구에 넣은 것 그대로라 수로 된 비밀번호도 온다
        ...(decodeError ? { decode_error: decodeError } : {}),
      },
    });
  }

  return null;
};
