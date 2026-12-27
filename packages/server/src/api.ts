/**
 * REST API Router — fan-out 디스패처.
 *
 * @description
 *   /api/* 엔드포인트의 진입점. 도메인별 routes/* 라우터를 차례로 시도한 뒤
 *   첫 non-null 응답을 반환하는 fan-out 패턴.
 *
 * srp-redesign Phase 2: 기존 api.ts(406줄, 모든 라우트 혼재)를 routes/* 7개 파일로 분해.
 *   각 라우터는 변경 이유가 다른 독립 도메인을 담당:
 *   - routes/sessions.ts       — 세션 도메인 (9개 라우트)
 *   - routes/requests.ts       — Request 도메인 (3개 라우트)
 *   - routes/stats.ts          — 통계 도메인 (7개 라우트)
 *   - routes/dashboard.ts      — 대시보드 + 응답 캐시
 *   - routes/events.ts         — Wildcard hook 이벤트 (3개 라우트)
 *   - routes/friction.ts       — 마찰 신호 집계 (1개 라우트)
 *   - routes/instructions.ts   — 지침 문서 주입 현황 (1개 라우트)
 *   - routes/hub-measure.ts    — 허브 실측용 집계 (2개 라우트, Worker 계산)
 *   - routes/project-aliases.ts — 프로젝트 별칭 관리 (3개 라우트, 비동기)
 *   - routes/proxy.ts          — Proxy 도메인 (3개 라우트)
 *   - routes/usage-limits.ts   — 구독 한도 마지막 관측 (1개 라우트)
 *   - routes/system-prompts.ts — System Prompt 카탈로그 (2개 라우트)
 *   - metrics.ts (별도)        — UI Redesign Phase 2 시각 지표 (8개 라우트)
 *
 *   이 파일의 변경 이유: "라우터 등록·우선순위 변경" 또는 "신규 도메인 라우터 추가".
 *   각 라우트의 비즈니스 로직 변경은 routes/* 해당 파일에서만 발생 (SRP 준수).
 */

import type { Database } from 'bun:sqlite';
import { metricsRouter } from '@spyglass/metrics';
import { applyCorsHeaders } from '@spyglass/types';
import { jsonResponse, compressResponse } from './routes/_shared';
import { sessionsRouter } from './routes/sessions';
import { sessionSummaryRouter } from './routes/session-summary';
import { sessionCompactionsRouter } from './routes/session-compactions';
import { sessionMissesRouter } from './routes/session-misses';
import { sessionsContextRouter } from './routes/sessions-context';
import { sessionsActivityRouter } from './routes/sessions-activity';
import { requestsRouter } from './routes/requests';
import { conversationsRouter } from './routes/conversations';
import { statsRouter } from './routes/stats';
import { dashboardRouter, invalidateDashboardCache } from './routes/dashboard';
import { eventsRouter } from './routes/events';
import { frictionRouter } from './routes/friction';
import { instructionsRouter } from './routes/instructions';
import { hubMeasureRouter } from './routes/hub-measure';
import { projectAliasesRouter } from './routes/project-aliases';
import { docsHealthVerdictsRouter } from './routes/docs-health-verdicts';
import { proxyRouter } from './routes/proxy';
import { proxyActiveSessionsRouter } from './routes/proxy-active-sessions';
import { usageLimitsRouter } from './routes/usage-limits';
import { usageTodayRouter } from './routes/usage-today';
import { projectsRouter } from './routes/projects';
import { systemPromptsRouter } from './routes/system-prompts';
import { metaDocsRouter } from './routes/meta-docs';
import { docsHealthRouter } from './routes/docs-health';
import { docsHealthCasesRouter } from './routes/docs-health-cases';
import { docsHealthFlowRouter } from './routes/docs-health-flow';
import { versionRouter } from './routes/version';
import { graphRouter } from './routes/graph';
import { settingsRouter } from './routes/settings';
import { statusRouter } from './routes/status';
import { updatePromptRouter } from './routes/update-prompt';

// 외부 호환: invalidateDashboardCache는 dashboard 라우터로 이전됐으나
// 기존 import 경로(`./api`)를 보존하기 위해 re-export.
export { invalidateDashboardCache };

// =============================================================================
// 라우터 fan-out
// =============================================================================

/**
 * 동기 도메인 라우터 목록 — 첫 non-null 응답이 최종 응답.
 *
 * 우선순위 주의:
 *   sessionsRouter는 catch-all 라우트(`/api/sessions/:id`)를 포함하므로
 *   하위 경로(/active, /:id/requests 등)가 같은 파일 안에서 먼저 매칭되어야 함.
 *   파일 간 순서는 도메인 분리도 명확하면 서로 영향 없음.
 */
const SYNC_ROUTERS = [
  // sessionsRouter 의 /api/sessions/:id catch-all 보다 먼저 — /api/sessions/summary·/:id/summary
  sessionSummaryRouter,
  sessionCompactionsRouter,
  sessionMissesRouter,
  sessionsContextRouter,
  sessionsActivityRouter,
  sessionsRouter,
  requestsRouter,
  conversationsRouter,
  statsRouter,
  dashboardRouter,
  eventsRouter,
  frictionRouter,
  instructionsRouter,
  hubMeasureRouter,
  proxyRouter,
  proxyActiveSessionsRouter,
  usageLimitsRouter,
  usageTodayRouter,
  projectsRouter,
  systemPromptsRouter,
  docsHealthRouter,
  docsHealthCasesRouter,
  docsHealthFlowRouter,
  versionRouter,
];

/**
 * API 요청 라우터 — domain별 routes/* 를 차례로 시도.
 *
 * CORS: /api/* 응답의 origin 허용 판단·헤더 부여는 이 fan-out 진입점 단 한 곳에서
 *   SSoT(@spyglass/types applyCorsHeaders)를 경유해 일괄 적용한다. routes/* 의 97개
 *   jsonResponse 호출 측은 req 를 알 필요가 없다 ("동일 판단 로직은 한 곳에만").
 */
export async function apiRouter(req: Request, db: Database): Promise<Response> {
  const res = await dispatchApi(req, db);
  // CORS 먼저(Vary: Origin 부여) → gzip 협상(Vary 에 Accept-Encoding 병합). 순서 중요.
  applyCorsHeaders(res.headers, req);
  return compressResponse(res, req);
}

/** 실제 도메인 라우터 fan-out (CORS 미부여 — apiRouter 가 단일 지점에서 부여). */
async function dispatchApi(req: Request, db: Database): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // /api/metrics/* — 별도 비동기 라우터 (UI Redesign Phase 2 시각 지표)
  const metricsResponse = await metricsRouter(req, db);
  if (metricsResponse) return metricsResponse;

  // /api/meta-docs/* — 비동기 라우터 (POST refresh 본문 파싱이 async)
  const metaDocsResponse = await metaDocsRouter(req, db);
  if (metaDocsResponse) return metaDocsResponse;

  // /api/projects/aliases — 프로젝트 별칭 관리 (비동기 — POST 본문 파싱). sessions 라우터의
  //   `/api/projects/:name/...` 보다 먼저 시도하지만 경로가 겹치지 않는다(세그먼트 수가 다름).
  const aliasesResponse = await projectAliasesRouter(req, db);
  if (aliasesResponse) return aliasesResponse;

  // /api/docs-health/verdicts — 놓침 후보 판정 쓰기·되돌리기(5.1 HR3a, 비동기 — POST 본문 파싱). GET /api/docs-health 와 경로가 다르다.
  const verdictsResponse = await docsHealthVerdictsRouter(req, db);
  if (verdictsResponse) return verdictsResponse;

  // /api/graph/* — 비동기 라우터 (LadybugClient.query 가 async). 기존 SQLite 라우트와
  //   완전히 분리된 prefix 라 우선순위는 상대적이지 않다.
  const graphResponse = await graphRouter(req, db);
  if (graphResponse) return graphResponse;

  // /api/settings/* — 설정 패널 라우터 (비동기 — Hook 파일 IO + Bun.spawn 진단).
  //   다른 prefix 와 완전히 분리되어 우선순위는 상대적이지 않다.
  const settingsResponse = await settingsRouter(req, db);
  if (settingsResponse) return settingsResponse;

  // /api/status — 상태 한 번에(비동기 — settings.json·셸 프로필 파일 IO). 대시보드 한 줄·설정 한 장·doctor 공용 판정.
  // /api/update/prompt·/api/update/notes — 업데이트 확인 창의 기록·바뀐 점(비동기 — POST 본문·GitHub 조회).
  //   /api/update(POST 설치)는 versionRouter 의 정확 일치라 겹치지 않는다.
  const updatePromptResponse = await updatePromptRouter(req, db);
  if (updatePromptResponse) return updatePromptResponse;

  const statusResponse = await statusRouter(req, db);
  if (statusResponse) return statusResponse;

  for (const handler of SYNC_ROUTERS) {
    const res = handler(req, db, url, path, method);
    if (res) return res;
  }

  return jsonResponse({ success: false, error: 'API endpoint not found' }, 404);
}
