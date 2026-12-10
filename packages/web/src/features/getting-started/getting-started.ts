/**
 * features/getting-started/getting-started.ts — 시작하기(F07, 5.0.1) 보일 조건과 1단계 상태 (순수)
 *
 * 입력: 시안 foundation.html?page=home&state=setup(review-v4.js onboarding) · 기획 A8 · 기획 대장 문구 결정(msg_a42fe374a60a).
 *
 * 책임:
 *  - 보일 조건: 서버가 받은 기록이 전혀 없다(/api/status hooks.detail.lastEventAt · proxy.detail.lastRequestAt 둘 다 null —
 *    storage collection-signals 가 표 전체 MAX 로 준다) + 화면에도 세션·요청이 0. 오늘만 0건인 기존 사용자에게는 보이지 않는다.
 *    상태를 못 읽었거나 두 항목이 없는 옛 서버면 판정 근거가 없어 보이지 않는다(지금처럼 빈 홈).
 *  - 1단계 '수집 연결': 상단 줄과 같은 판정(훅 항목 level)과 같은 문구·같은 갈 곳(top-status labelOf·pathOf)을 쓴다.
 *
 * 호출 흐름: BrowseLayout → useStatus + sse-store 세션·피드 수 → gettingStartedView → <GettingStarted/>
 */
import { findStatusItem, type StatusPayload } from '../../lib/status-api';
import { labelOf, pathOf } from '../topbar/top-status';
import { ROUTE_PATHS } from '../../app/app-mode-route';

type TFunc = (key: string, vars?: Record<string, unknown>) => string;

export interface GettingStartedView {
  show: boolean;
  /** 1단계. done = 훅이 정상. 아니면 label(상단 줄 조건 문구)과 path(설정의 그 줄). */
  hooks: { done: boolean; label: string | null; path: string };
}

const HIDDEN: GettingStartedView = { show: false, hooks: { done: false, label: null, path: `${ROUTE_PATHS.settings}#hooks` } };

/**
 * @param status /api/status(못 읽었으면 null)
 * @param liveCount 화면이 이미 가진 세션·요청 수 — SSE 로 첫 기록이 오면 상태를 다시 읽기 전에도 바로 홈으로 바꾼다.
 */
export function gettingStartedView(status: StatusPayload | null, liveCount: number, t: TFunc): GettingStartedView {
  if (!status || liveCount > 0) return HIDDEN;
  const hooks = findStatusItem(status, 'hooks');
  const proxy = findStatusItem(status, 'proxy');
  if (!hooks || !proxy) return HIDDEN;
  if (hooks.detail.lastEventAt != null || proxy.detail.lastRequestAt != null) return HIDDEN;
  const done = hooks.level === 'ok';
  return { show: true, hooks: { done, label: done ? null : labelOf(hooks, t), path: pathOf(hooks) } };
}
