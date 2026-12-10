/**
 * login-ask.js — 로그인 시 시작을 첫 실행에 한 번 묻기 (5.0.0 C1, 기획 대장 결정 · 허브 menubar-plan.md 결정 4).
 *
 * 왜: 프록시 스니펫은 셸이 열릴 때 spyglass 가 떠 있어야 연결된다 — 재부팅 뒤 앱을 켜기 전에 연 터미널은 끝까지 기록되지 않는다.
 *   그래서 패키징된 macOS 앱의 첫 실행에 앱 확인 창으로 한 번 묻는다. 값의 주인은 macOS 로그인 항목이고(login-item.js),
 *   앱 설정 키는 만들지 않는다. '물었음' 만 userData 상태 파일에 둔다.
 *
 * 규칙:
 *   - [시작할 때 열기](기본·첫 초점) → 로그인 항목을 켠다. [열지 않기](Esc 포함) → 건드리지 않는다. 어느 쪽이든 다시 묻지 않는다.
 *   - 묻지 않음: 개발 실행·macOS 아님(unsupported) / 이미 물었음(asked) / 이미 로그인 항목에 있음(enabled — 물었음으로 남긴다.
 *     업데이트 뒤 로그인 항목이 풀려도 조용히 다시 켜지 않는다, M2).
 *   - 업데이트 제안이 있으면(defer) 업데이트 창을 먼저 보이고 상태를 남기지 않는다 — 다음 실행에 묻는다.
 *   - brew 웹 전용 설치는 앱 프로세스가 없어 해당 없다.
 *   - 상태 파일이 없거나 깨졌으면 묻지 않았던 것으로 본다(한 번 더 묻는 쪽이 놓치는 것보다 낫다).
 *
 * 의존성: login-item.js, desktop-text.js. electron 은 주입(app·showMessageBox·fs) — 테스트 가능.
 * 호출 흐름: main.js whenReady → (서버 준비·첫 창·첫 업데이트 확인 뒤) askLoginItemOnce
 */
import { desktopText } from './desktop-text.js';
import { loginItemState, setLoginItem } from './login-item.js';

/** @typedef {'ask' | 'unsupported' | 'asked' | 'enabled' | 'defer'} LoginAskDecision */

/**
 * @param {{ platform: string, isPackaged: boolean, openAtLogin: boolean, asked: boolean, updateOffered: boolean }} s
 * @returns {LoginAskDecision}
 */
export function decideLoginAsk(s) {
  if (s.platform !== 'darwin' || s.isPackaged !== true) return 'unsupported';
  if (s.asked) return 'asked';
  if (s.openAtLogin) return 'enabled';
  if (s.updateOffered) return 'defer';
  return 'ask';
}

/**
 * @param {{ readFileSync: (p: string, enc: string) => string }} fs
 * @param {string} statePath
 * @returns {{ asked: boolean }}
 */
export function readLoginAskState(fs, statePath) {
  try {
    const v = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    return { asked: v?.asked === true };
  } catch {
    return { asked: false };
  }
}

/** 질문 창 옵션 — 제목과 질문은 같은 한 줄(macOS 는 message 를 굵게 보인다), 본문은 이유와 바꾸는 곳. */
export function loginAskDialogOptions(locale) {
  const t = desktopText(locale).loginAsk;
  return { type: 'question', title: t.title, message: t.title, detail: t.detail, buttons: [t.open, t.dontOpen], defaultId: 0, cancelId: 1 };
}

/**
 * 한 번 묻고(필요하면) 결과를 남긴다. 실패해도 앱 시작을 막지 않는다 — 호출처가 catch 한다.
 * @param {{
 *   app: Parameters<typeof setLoginItem>[0], platform: string, locale: string | null,
 *   fs: { readFileSync: Function, writeFileSync: Function, mkdirSync: Function }, statePath: string,
 *   updateOffered: () => boolean, showMessageBox: (opts: object) => Promise<{ response: number }>, now?: () => number,
 * }} deps
 * @returns {Promise<LoginAskDecision | 'opened' | 'declined'>}
 */
export async function askLoginItemOnce(deps) {
  const now = deps.now ?? Date.now;
  const decision = decideLoginAsk({
    platform: deps.platform,
    isPackaged: deps.app.isPackaged === true,
    openAtLogin: loginItemState(deps.app, deps.platform).enabled,
    asked: readLoginAskState(deps.fs, deps.statePath).asked,
    updateOffered: deps.updateOffered(),
  });
  if (decision === 'enabled') {
    writeState(deps, { asked: true, answer: 'already-enabled', at: now() });
    return decision;
  }
  if (decision !== 'ask') return decision;

  const { response } = await deps.showMessageBox(loginAskDialogOptions(deps.locale));
  const open = response === 0;
  if (open) setLoginItem(deps.app, deps.platform, true);
  writeState(deps, { asked: true, answer: open ? 'open' : 'decline', at: now() });
  return open ? 'opened' : 'declined';
}

function writeState(deps, value) {
  const dir = deps.statePath.replace(/\/[^/]*$/, '');
  if (dir) deps.fs.mkdirSync(dir, { recursive: true });
  deps.fs.writeFileSync(deps.statePath, JSON.stringify(value));
}
