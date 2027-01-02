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
 *   - routes/dashboard.ts      — 대시보드
 *   - routes/events.ts         — Wildcard hook 이벤트 (3개 라우트)
 *   - routes/friction.ts       — 마찰 신호 집계 (1개 라우트)
 *   - routes/instructions.ts   — 지침 문서 주입 현황 (1개 라우트)
 *   - routes/hub-measure.ts    — 허브 실측용 집계 (2개 라우트, Worker 계산)
 *   - routes/project-aliases.ts — 프로젝트 별칭 관리 (3개 라우트, 비동기)
 *   - routes/proxy.ts          — Proxy 도메인 (3개 라우트)
 *   - routes/usage-limits.ts   — 구독 한도 마지막 관측 (1개 라우트)
 *   - routes/system-prompts.ts — System Prompt 카탈로그 (2개 라우트)
 *   - routes/alerts.ts         — 알림 목록·그만 보기 (2개 라우트)
 *   - metrics.ts (별도)        — UI Redesign Phase 2 시각 지표 (8개 라우트)
 *
 *   이 파일의 변경 이유: "라우터 등록·우선순위 변경" 또는 "신규 도메인 라우터 추가".
 *   각 라우트의 비즈니스 로직 변경은 routes/* 해당 파일에서만 발생 (SRP 준수).
 */

import type { Database } from 'bun:sqlite';
import { applyCorsHeaders } from '@spyglass/types';
import { markHookToolsAsked, type UsageLimits } from '@spyglass/storage';
import { jsonResponse, compressResponse } from './routes/_shared';
import { sessionMissesRouter } from './routes/session-misses';
import { runReadRoute } from './routes/read-routes';
import { mergeUsageLimits, refreshUsageSnapshot } from './runtime/usage-snapshot';
import { metaDocsRouter } from './routes/meta-docs';
import { getReadRunner } from './runtime/read-runner';
import { hubMeasureRouter } from './routes/hub-measure';
import { projectAliasesRouter } from './routes/project-aliases';
import { nowAwayRouter } from './routes/now-away';
import { trimRouter } from './routes/trim';
import { againDoorRouter } from './routes/again-door';
import { docsHealthVerdictsRouter } from './routes/docs-health-verdicts';
import { docsHealthRouter } from './routes/docs-health';
import { docsHealthCasesRouter } from './routes/docs-health-cases';
import { docsHealthFlowRouter } from './routes/docs-health-flow';
import { versionRouter } from './routes/version';
import { graphRouter } from './routes/graph';
import { settingsRouter } from './routes/settings';
import { statusRouter } from './routes/status';
import { alertsRouter } from './routes/alerts';
import { updatePromptRouter } from './routes/update-prompt';
import { noticeStarRouter } from './routes/notice-star';
import { codeCommitRouter } from './routes/code-history';
import { talkFileSavedRouter } from './routes/talk-files';
import { thisComputerRouter, type ReadInside } from './routes/this-computer';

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
const MAIN_ROUTERS = [
  sessionMissesRouter,
  hubMeasureRouter,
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

/** 프록시 관측에 상태 줄 값을 합친다 — 본 값의 기억이 메인에 있어 Worker 의 답을 받은 뒤 여기서 한다. */
async function withUsageSnapshot(res: Response): Promise<Response> {
  const body = (await res.json()) as { success: true; data: UsageLimits };
  const seen = await refreshUsageSnapshot();
  return jsonResponse({ ...body, data: mergeUsageLimits(body.data, seen, Date.now()) });
}

/** 실제 도메인 라우터 fan-out (CORS 미부여 — apiRouter 가 단일 지점에서 부여). */
async function dispatchApi(req: Request, db: Database): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  // POST /api/meta-docs/refresh — GET 은 아래 읽기 라우트(routes/read-routes.ts)에 있다.
  if (method !== 'GET') {
    const metaDocsResponse = await metaDocsRouter(req, db);
    if (metaDocsResponse) return metaDocsResponse;
  }

  // /api/projects/aliases — 프로젝트 별칭 관리 (비동기 — POST 본문 파싱). sessions 라우터의
  //   `/api/projects/:name/...` 보다 먼저 시도하지만 경로가 겹치지 않는다(세그먼트 수가 다름).
  const aliasesResponse = await projectAliasesRouter(req, db);
  if (aliasesResponse) return aliasesResponse;

  // /api/docs-health/verdicts — 놓침 후보 판정 쓰기·되돌리기(5.1 HR3a, 비동기 — POST 본문 파싱). GET /api/docs-health 와 경로가 다르다.
  const verdictsResponse = await docsHealthVerdictsRouter(req, db);
  if (verdictsResponse) return verdictsResponse;

  // /api/now/away — 「지금」 화면의 줄 치우기·되돌리기(비동기 — POST 본문 파싱).
  const awayResponse = await nowAwayRouter(req, db);
  if (awayResponse) return awayResponse;

  // /api/again 의 쓰는 쪽과 문서 파일을 읽는 것(GET /api/again 과 /one 은 routes/read-routes.ts).
  const doorResponse = await againDoorRouter(req, db);
  if (doorResponse) return doorResponse;

  // /api/graph/* — 비동기 라우터 (LadybugClient.query 가 async). 기존 SQLite 라우트와
  //   완전히 분리된 prefix 라 우선순위는 상대적이지 않다.
  const graphResponse = await graphRouter(req, db);
  if (graphResponse) return graphResponse;

  // /api/settings/* — 설정 패널 라우터 (비동기 — Hook 파일 IO + Bun.spawn 진단).
  //   다른 prefix 와 완전히 분리되어 우선순위는 상대적이지 않다.
  const settingsResponse = await settingsRouter(req, db);
  if (settingsResponse) return settingsResponse;

  // /api/status — 상태 한 번에(비동기 — settings.json·셸 프로필 파일 IO). 대시보드 한 줄·설정 한 장·doctor 공용 판정.
  // /api/update/prompt·/api/update/notes — 업데이트 안내의 기록·배포 글의 표시(비동기 — POST 본문·GitHub 조회).
  //   /api/update(POST 설치)는 versionRouter 의 정확 일치라 겹치지 않는다.
  const updatePromptResponse = await updatePromptRouter(req, db);
  if (updatePromptResponse) return updatePromptResponse;

  const noticeStarResponse = await noticeStarRouter(req, db);
  if (noticeStarResponse) return noticeStarResponse;

  const alertsResponse = await alertsRouter(req, db);
  if (alertsResponse) return alertsResponse;

  const statusResponse = await statusRouter(req, db);
  if (statusResponse) return statusResponse;

  for (const handler of MAIN_ROUTERS) {
    const res = handler(req, db, url, path, method);
    if (res) return res;
  }

  if (method === 'GET' && (path === '/api/hook-tools' || path === '/api/trim')) markHookToolsAsked(db); // 이때부터 모은다

  // 나머지 GET 은 DB 만 읽는다 — 서버에서는 Worker 가 읽는다(runtime/read-runner.ts).
  const reader = getReadRunner();
  const readInside: ReadInside = async (at) => (reader ? reader.get(at) : runReadRoute(new Request(at), db));
  const trim = await trimRouter(req, db, readInside);
  if (trim) return trim;
  const computer = await thisComputerRouter(req, db, readInside);
  if (computer) return computer;
  const commit = await codeCommitRouter(req, db);
  if (commit) return commit;
  const saved = await talkFileSavedRouter(req, db);
  if (saved) return saved;
  const res = reader && method === 'GET' ? await reader.get(url, req.signal) : await runReadRoute(req, db);
  return path === '/api/usage/limits' && res.ok ? withUsageSnapshot(res) : res;
}
