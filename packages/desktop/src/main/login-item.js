/**
 * login-item.js — 로그인 시 시작(macOS 로그인 항목) 읽기·바꾸기. electron app 을 주입받는다(테스트에서 가짜 app).
 *
 * 왜: 프록시 스니펫은 셸이 열릴 때 spyglass 가 떠 있어야 연결된다(서버 settings/proxy-installer.ts) — 앱을 켜기 전에 연
 *   터미널은 끝까지 기록되지 않는다. 그래서 패키징된 macOS 앱의 첫 실행에 앱 확인 창으로 한 번 묻고(login-ask.js, 5.0.0 C1),
 *   앱은 macOS 로그인 항목만 켜고 끈다(허브 기획 `.claude/docs/spyglass/ux-clarity/menubar-plan.md` 결정 4).
 *   앱 설정 키는 만들지 않는다 — 값의 주인은 macOS 다.
 * 지원: 패키징된 macOS 앱만. 개발 실행(electron .)에서 켜면 Electron 바이너리가 로그인 항목에 들어간다.
 *
 * 의존성: 없음(app 주입). 호출 흐름: main.js ipcMain 'app:login-item:get'·'app:login-item:set' → loginItemState·setLoginItem,
 *   login-ask.js askLoginItemOnce(첫 실행 질문)
 */

/** @typedef {{ supported: boolean, enabled: boolean }} LoginItemState */

/**
 * @param {{ isPackaged: boolean, getLoginItemSettings: () => { openAtLogin: boolean } }} app
 * @param {string} platform process.platform
 * @returns {LoginItemState}
 */
export function loginItemState(app, platform) {
  if (platform !== 'darwin' || app.isPackaged !== true) return { supported: false, enabled: false };
  return { supported: true, enabled: app.getLoginItemSettings().openAtLogin === true };
}

/**
 * @param {{ isPackaged: boolean, getLoginItemSettings: () => { openAtLogin: boolean }, setLoginItemSettings: (o: { openAtLogin: boolean }) => void }} app
 * @param {string} platform
 * @param {unknown} enabled true 일 때만 켠다
 * @returns {LoginItemState} 바꾼 뒤 값
 */
export function setLoginItem(app, platform, enabled) {
  if (platform !== 'darwin' || app.isPackaged !== true) return { supported: false, enabled: false };
  app.setLoginItemSettings({ openAtLogin: enabled === true });
  return loginItemState(app, platform);
}
