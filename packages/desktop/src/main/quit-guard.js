/**
 * quit-guard.js — 앱 종료 전 "프록시를 쓰는 활성 Claude 세션이 끊깁니다" 확인 판단.
 *
 * 왜:
 *   프록시를 쓰는 Claude 세션은 시작할 때 받은 ANTHROPIC_BASE_URL(이 서버)을 계속 쓴다. 앱이 띄운 서버를
 *   앱 종료와 함께 끄면 그 세션들의 API 요청이 실패한다. 그럴 때만 한 번 묻는다.
 *   사용자는 확인 창을 싫어하므로, 확실할 때(세션 1개 이상)만 묻고 나머지는 모두 묻지 않고 종료한다.
 *
 * 책임: 판단만 한다(electron 의존 없음 — 테스트 가능). 창을 띄우는 것은 main.js before-quit.
 *
 * 의존성: 서버 GET /api/proxy/active-sessions → { success, data: { count, window_seconds, sessions } }
 *
 * 호출 흐름: main.js before-quit → countActiveProxySessions → shouldConfirmQuit → (dialog quitConfirmOptions)
 * 문구: desktop-text.js(시스템 언어).
 */

import { desktopText } from './desktop-text.js';

/** API 응답을 기다리는 최대 시간 — 종료를 붙잡지 않도록 짧게. */
const COUNT_TIMEOUT_MS = 1000;

/**
 * 활성 프록시 세션 수. 알 수 없으면(404 = 옛 서버, 네트워크 오류, 시간 초과, 이상한 응답) null.
 * @param {string} origin 서버 origin (예: http://127.0.0.1:45277)
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [opts]
 * @returns {Promise<number|null>}
 */
export async function countActiveProxySessions(origin, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? COUNT_TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${origin}/api/proxy/active-sessions`, { signal: controller.signal });
    if (!res.ok) return null;
    const body = await res.json();
    const count = body?.data?.count;
    return Number.isInteger(count) && count >= 0 ? count : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 확인 창을 띄울지.
 *   - managedMode 'spawned' : 앱이 띄운 서버만 앱 종료와 함께 꺼진다. 'attached'(brew services 등)는 계속 돈다.
 *   - relaunching           : 업데이트 재시작은 설치 전에 이미 물었으므로(updateConfirmOptions) 다시 묻지 않는다.
 *   - count                 : 1 이상일 때만. null(알 수 없음)이면 묻지 않는다.
 * @param {{ managedMode: string, relaunching: boolean, count: number|null }} s
 */
export function shouldConfirmQuit({ managedMode, relaunching, count }) {
  return managedMode === 'spawned' && !relaunching && typeof count === 'number' && count > 0;
}

/**
 * 확인 창 공통 모양 — 기본 버튼은 취소(실수로 Enter 를 눌러도 세션이 끊기지 않게).
 * @param {string} title
 * @param {string} message
 * @param {string} detail
 * @param {string} ok 진행 버튼
 * @param {string} cancel 취소 버튼(기본)
 */
function confirmBox(title, message, detail, ok, cancel) {
  return { type: 'warning', title, message, detail, buttons: [ok, cancel], defaultId: 1, cancelId: 1 };
}

/**
 * 앱 종료 확인 창 옵션. 문구는 시스템 언어로(desktop-text.js).
 * @param {number} count
 * @param {string | null} [locale] app.getLocale()
 */
export function quitConfirmOptions(count, locale) {
  const t = desktopText(locale);
  const q = t.quitConfirm;
  return confirmBox(q.title, q.message(count), q.detail, q.ok, t.cancel);
}

/**
 * 사용자가 누른 업데이트의 다시 시작 전 확인(사용자 결정 2026-12-10 — 알림 → 클릭해야 설치·재시작).
 * 묻는 조건은 종료와 같다(shouldConfirmQuit). 확인은 설치 전에 받고, 설치 뒤 재시작은 다시 묻지 않는다.
 * @param {number} count 활성 프록시 세션 수
 * @param {string} version 설치할 버전
 * @param {string | null} [locale] app.getLocale()
 */
export function updateConfirmOptions(count, version, locale) {
  const t = desktopText(locale);
  const u = t.updateConfirm;
  return confirmBox(u.title(version), u.message(count), u.detail, u.ok, t.cancel);
}

/**
 * 앱이 붙은 brew services 서버를 업그레이드하고 다시 시작하기 전에 물을지 — 서버 자체를 다시 시작하므로
 * 앱 종료와 달리 모드(spawned/attached)와 무관하게 활성 세션이 1개 이상이면 묻는다. 모르면(null) 묻지 않는다.
 * @param {number|null} count
 */
export function shouldConfirmServerRestart(count) {
  return typeof count === 'number' && count > 0;
}

/**
 * 서버 업그레이드 다시 시작 전 확인 창 옵션. 기본 버튼은 취소.
 * @param {number} count 활성 프록시 세션 수
 * @param {string} serverVersion 지금 서버 버전
 * @param {string | null} [locale] app.getLocale()
 */
export function serverRestartConfirmOptions(count, serverVersion, locale) {
  const t = desktopText(locale);
  const r = t.serverRestartConfirm;
  return confirmBox(r.title, r.message(count, serverVersion), r.detail, r.ok, t.cancel);
}
