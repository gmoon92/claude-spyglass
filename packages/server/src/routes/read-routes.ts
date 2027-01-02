/**
 * routes/read-routes.ts — DB 만 읽는 라우트 묶음 (5.3.2)
 *
 * 서버에서는 조회 Worker(runtime/read-worker.ts)가, 실행기가 없는 곳(테스트)에서는 api.ts 가 바로 부른다.
 * 여기 넣는 라우트의 조건: DB 에 쓰지 않는다(Worker 의 핸들은 읽기 전용이다) · 메인 스레드의 메모리 상태(그래프 연결, 문서 건강
 *   실행기, 버전 확인, 훅 처리 상태)를 읽지 않는다. 어기면 메인에 남긴다(api.ts MAIN_ROUTERS).
 */
import type { Database } from 'bun:sqlite';
import { metricsRouter } from '@spyglass/metrics';
import { jsonResponse } from './_shared';
import { againRouter } from './again';
import { codeHistoryRouter } from './code-history';
import { conversationsRouter } from './conversations';
import { dashboardRouter } from './dashboard';
import { eventsRouter } from './events';
import { findRouter } from './find';
import { frictionRouter } from './friction';
import { homeRouter } from './home';
import { hookToolsRouter } from './hook-tools';
import { instructionsRouter } from './instructions';
import { metaDocsRouter } from './meta-docs';
import { nowRouter } from './now';
import { pictureRouter } from './picture';
import { projectsRouter } from './projects';
import { proxyRouter } from './proxy';
import { proxyActiveSessionsRouter } from './proxy-active-sessions';
import { repeatsRouter } from './repeats';
import { requestsRouter } from './requests';
import { sessionCompactionsRouter } from './session-compactions';
import { sessionSummaryRouter } from './session-summary';
import { sessionsRouter } from './sessions';
import { sessionsActivityRouter } from './sessions-activity';
import { sessionsContextRouter } from './sessions-context';
import { statsRouter } from './stats';
import { systemPromptsRouter } from './system-prompts';
import { talkAsksRouter } from './talk-asks';
import { talkFilesRouter } from './talk-files';
import { talkSavingsRouter } from './talk-savings';
import { talksRouter } from './talks';
import { thisComputerTalksRouter } from './this-computer-talks';
import { trimRecordsRouter } from './trim-records';
import { usageLimitsRouter } from './usage-limits';
import { usageTodayRouter } from './usage-today';

const READ_ROUTERS = [
  // sessionsRouter 의 /api/sessions/:id catch-all 보다 먼저 — /api/sessions/summary·/:id/summary
  sessionSummaryRouter,
  sessionCompactionsRouter,
  sessionsContextRouter,
  sessionsActivityRouter,
  sessionsRouter,
  requestsRouter,
  conversationsRouter,
  statsRouter,
  dashboardRouter,
  homeRouter,
  nowRouter,
  findRouter,
  codeHistoryRouter,
  repeatsRouter,
  againRouter,
  hookToolsRouter,
  talksRouter,
  talkAsksRouter,
  talkFilesRouter,
  talkSavingsRouter,
  eventsRouter,
  frictionRouter,
  instructionsRouter,
  proxyRouter,
  proxyActiveSessionsRouter,
  usageLimitsRouter,
  usageTodayRouter,
  pictureRouter,
  projectsRouter,
  systemPromptsRouter,
  thisComputerTalksRouter,
  trimRecordsRouter,
];

/** 맞는 라우트를 부른다. 없으면 404. */
export async function runReadRoute(req: Request, db: Database): Promise<Response> {
  const asyncResponse = (await metricsRouter(req, db)) ?? (req.method === 'GET' ? await metaDocsRouter(req, db) : null);
  if (asyncResponse) return asyncResponse;
  const url = new URL(req.url);
  for (const handler of READ_ROUTERS) {
    const res = handler(req, db, url, url.pathname, req.method);
    if (res) return res;
  }
  return jsonResponse({ success: false, error: 'API endpoint not found' }, 404);
}
