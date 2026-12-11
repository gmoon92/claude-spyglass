/**
 * quit-guard.js — 업데이트가 프록시를 쓰는 Claude 세션을 끊는지 판단하고, 업데이트 확인 창(macOS) 모양을 만든다.
 *
 * 왜:
 *   프록시를 쓰는 Claude 세션은 시작할 때 받은 ANTHROPIC_BASE_URL(이 서버)을 계속 쓴다. 서버가 다시 시작하는 몇 초 동안
 *   그 세션들의 요청이 실패하므로, [지금 업데이트] 가 서버를 다시 띄울 때만 확인 창에 세션 수를 보인다.
 *   앱 종료는 묻지 않는다 — 앱은 보기 전용이고 서버는 앱 종료와 무관하게 계속 돈다(server-process.js).
 *
 * 책임: 판단만 한다(electron 의존 없음 — 테스트 가능). 창을 띄우는 것은 auto-updater openUpdateDialog.
 *
 * 의존성: 서버 GET /api/proxy/active-sessions → { success, data: { count, window_seconds, sessions } }
 *
 * 호출 흐름: main.js updateUi.activeSessions → restartCutsSessions → countActiveProxySessions
 *            auto-updater openUpdateDialog(창 안 확인 창을 못 띄울 때) → updateDialogOptions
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
 * [지금 업데이트] 가 프록시 세션을 끊는가 — 끊는 서버가 다시 시작할 때만 확인 창에 세션 수를 보인다.
 *   - 붙은 brew services 서버를 올리면(formula) 그 서버가 다시 시작한다.
 *   - 앱을 새 버전으로 다시 열면(relaunch) 앱 번들 서버(채널 packaged)는 새 앱이 옛 버전 서버를 멈추고 새 번들 서버로
 *     바꾼다(server-process ensureServer → server-version replace). 앱 종료만으로는 서버가 꺼지지 않으므로 이때만 끊긴다.
 *     개발 서버·brew 서버는 앱을 다시 열어도 그대로 돈다.
 * @param {{ formula: boolean, relaunch: boolean } | null} plan update-offer.js UpdatePlan
 * @param {string | null} serverChannel server-process getServerChannel()
 */
export function restartCutsSessions(plan, serverChannel) {
  if (!plan) return false;
  return plan.formula || (plan.relaunch && serverChannel === 'packaged');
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
