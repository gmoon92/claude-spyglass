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
 *            auto-updater openUpdateDialog(창 안 확인 창을 못 띄울 때) → updateDialogOptions · main.js → restartCutsSessions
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
 * 확인 창을 띄울지 — 종료 확인 창이 기록 영향을 말한다(기획 대장 확정: 메뉴 막대 ⑦ 을 "종료"·"아이콘 닫기"로 줄였으므로
 *   "기록이 멈춥니다 / 기록은 계속됩니다" 는 이 창이 반드시 말해야 한다).
 *   - managedMode 'spawned'  : 앱이 띄운 서버는 앱 종료와 함께 꺼진다 — 세션 수와 무관하게 묻는다(0개면 "기록이 멈춥니다").
 *   - managedMode 'attached' : 이미 떠 있던 서버(brew services 등)는 계속 돈다 — "아이콘 닫기 · 기록은 계속됩니다".
 *   - managedMode 'none'     : 서버가 없다(시작 실패 등) — 묻지 않는다.
 *   - relaunching            : 업데이트 재시작은 설치 전에 확인 창에서 이미 물었으므로 다시 묻지 않는다.
 * @param {{ managedMode: string, relaunching: boolean, count?: number|null }} s count 는 문구에만 쓴다
 */
export function shouldConfirmQuit({ managedMode, relaunching }) {
  return !relaunching && (managedMode === 'spawned' || managedMode === 'attached');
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
 *   - attached: 아이콘 닫기 — 기록은 계속된다.
 *   - spawned + 프록시 세션 1개 이상: 그 세션들이 끊긴다(기존).
 *   - spawned + 세션 0개·알 수 없음: 기록이 멈춘다.
 * @param {number|null} count 지금 프록시를 쓰는 세션 수(spawned 일 때만 센다)
 * @param {string | null} [locale] app.getLocale()
 * @param {string} [managedMode] 'spawned' | 'attached'
 */
export function quitConfirmOptions(count, locale, managedMode = 'spawned') {
  const t = desktopText(locale);
  if (managedMode === 'attached') {
    const d = t.quitDetach;
    return confirmBox(d.title, d.message, d.detail, d.ok, t.cancel);
  }
  const q = t.quitConfirm;
  if (typeof count === 'number' && count > 0) return confirmBox(q.title, q.message(count), q.detail, q.ok, t.cancel);
  const s = t.quitStop;
  return confirmBox(q.title, s.message, s.detail, s.ok, t.cancel);
}

/**
 * [지금 업데이트] 가 프록시 세션을 끊는가 — 끊는 서버가 다시 시작할 때만 확인 창에 세션 수를 보인다.
 *   - 붙은 brew services 서버를 올리면(formula) 그 서버가 다시 시작한다(모드와 무관).
 *   - 앱이 띄운 서버(spawned)는 앱을 다시 열면 같이 다시 시작한다. 이미 떠 있던 서버(attached)는 계속 돈다.
 * @param {{ formula: boolean, relaunch: boolean } | null} plan update-offer.js UpdatePlan
 * @param {string} managedMode server-process getManagedMode()
 */
export function restartCutsSessions(plan, managedMode) {
  if (!plan) return false;
  return plan.formula || (plan.relaunch && managedMode === 'spawned');
}

/**
 * 창 안 확인 창을 띄울 수 없을 때(서버 시작 실패 창·옛 화면) 쓰는 macOS 확인 창 — 확인은 이것 한 번이다.
 * 문구는 창 안 확인 창(웹 update.dialog.*)과 같은 뜻으로(기획 update-flow-plan.md 5-2·7절).
 * 세션이 끊기면 같은 창에 세션 수를 보이고 기본 버튼을 [나중에] 로 둔다(버튼 이름은 바꾸지 않는다).
 * @param {{ version: string, current: string, action: string | null, activeSessions: number }} info rendererState()
 * @param {{ relaunch: boolean }} plan
 * @param {string | null} [locale] app.getLocale()
 */
export function updateDialogOptions(info, plan, locale) {
  const t = desktopText(locale);
  const d = t.updateDialog;
  const bare = (v) => String(v ?? '').replace(/^v/, '');
  const title = d.title(bare(info.version));
  const lines = [d.versions(bare(info.current), bare(info.version))];
  if (info.action === 'download') {
    lines.push(d.downloadNote);
    return { type: 'info', title, message: title, detail: lines.join('\n'), buttons: [d.downloadPage, t.later], defaultId: 0, cancelId: 1 };
  }
  lines.push(plan.relaunch ? d.restartApp : d.restartServer);
  const n = info.activeSessions;
  if (n > 0) lines.push(d.activeSessions(n));
  return { type: n > 0 ? 'warning' : 'info', title, message: title, detail: lines.join('\n\n'),
    buttons: [d.updateNow, t.later], defaultId: n > 0 ? 1 : 0, cancelId: 1 };
}
