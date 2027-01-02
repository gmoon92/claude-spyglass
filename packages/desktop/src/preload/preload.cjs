/**
 * preload.cjs — Renderer 격리 통신 통로 (security bridge).
 *
 * @description
 *   contextIsolation:true + sandbox:true + nodeIntegration:false 환경에서 메인 프로세스 ↔ 렌더러 사이의
 *   안전한 통신 통로를 정의한다.
 *
 *   왜 .cjs 인가: sandbox preload 는 ESM 없이 일반 스크립트로 돌아 `import` 를 쓸 수 없다(쓸 수 있는 것은
 *   Electron 이 넣어 주는 require('electron') 뿐). 패키지가 "type": "module" 이라 .js 는 ESM 으로 읽히므로 .cjs 로 둔다.
 *
 * 노출 API (`window.electronAPI`) — 상태 모양은 계약 packages/types/src/update.ts UpdateInfo(+ 옛 화면용 available·installing):
 *   - update.getState()     → Promise<UpdateInfo>  지금 업데이트 상태(앱 안이면 서버 /api/version 의 update 보다 우선)
 *   - update.onState(cb)    → 해제 함수.  상태가 바뀔 때마다 cb(state)
 *   - update.apply()        → Promise<boolean>  [지금 업데이트]. onOpenDialog 를 등록한 화면은 이미 확인을 받았으므로
 *                             앱이 다시 묻지 않고 설치 → 다시 시작한다. 등록하지 않은 옛 화면이면 앱이 macOS 확인 창으로 한 번 묻는다.
 *   - update.onOpenDialog(cb) → 해제 함수.  앱의 알림·메뉴가 확인 창을 열라고 할 때 cb().
 *                             등록하면 앱은 확인 창을 이 화면에 맡긴다(등록이 없으면 macOS 확인 창).
 *   화면(packages/web)은 이 객체가 있으면 데스크톱 안에서 도는 것으로 보고 [지금 업데이트] 를 이 경로로 보낸다.
 *   - navigation.travel(way) 두 손가락으로 쓸어 뒤로('back')·앞으로('forward')(web lib/swipe-travel.ts)
 *   - loginItem.getState()   → Promise<{ supported, enabled } | null>  로그인 시 시작(macOS 로그인 항목) 지금 값
 *   - loginItem.set(enabled) → Promise<{ supported, enabled } | null>  시작하기 안내의 "Mac 을 켤 때 spyglass 도 시작할까요?"
 *                             답을 반영한다. supported=false(개발 실행·macOS 밖)면 아무것도 바꾸지 않는다.
 *   - navigation.onOpen(cb)  → 해제 함수.  메뉴 막대에서 화면을 고르면 cb(route). 등록한 화면은 앱이 다시 불러오지 않고
 *                             주소만 보낸다(main/page-route.js). 등록하지 않은 옛 화면이면 앱이 loadURL 한다.
 *   - talkApp.find({ id, folder }) → Promise<string | null>  그 대화가 도는 터미널 앱의 이름. 모르면 null(main/talk-app.js)
 *   - talkApp.open({ id, folder }) → Promise<boolean>  그 앱을 앞으로 가져온다. 다시 찾아 없으면 false
 *   - summon.getState()·set(shortcut | null) → Promise<{ shortcut, taken } | null>  어디서든 작은 창을 부르는 단축키(main/summon.js).
 *                             null 을 주면 끈다. taken 이면 다른 앱이 쓰고 있어 듣지 못한다
 *   - files.icon(path)      → Promise<string | null>  그 종류의 파일에 맥이 쓰는 그림(data: 주소)
 *   - files.open(path)      → Promise<boolean>  늘 쓰는 앱으로 연다. 누르면 실행되는 것은 Finder 에서 보인다(main/files.js)
 *   - files.look(path)·drag(path)  맥의 미리 보기, 다른 앱으로 끌어다 놓기. drag 는 dragstart 안에서 부른다
 *   - menuBar.resize(height)·act(name, route)  메뉴 막대의 작은 창만 쓴다. 다른 창이 부르면 듣지 않는다(main.js menubarActs)
 *   - power.onLowPower(cb)  → 해제 함수.  맥의 저전력 모드를 바로 한 번, 그리고 바뀔 때마다 cb(켜졌나)(main/low-power.js)
 *   - brightness.getState() · set(mode)  'system' | 'light' | 'dark'. 바꾸면 모든 창의 prefers-color-scheme 이 바뀐다
 *   - language.onPick(cb) → 해제 함수  맥 메뉴에서 고른 언어(ko, en, ja, zh). 화면이 그 말로 바꾼다
 *   - windowFace.set({ light, dark, page })  고른 테마의 바탕색(#rrggbb)과 작은 창의 한 장이 쓸 색. 창을 다음에 열 때 첫 장부터 쓴다(main/window-face.js)
 *   노출 없이 하는 일(1): 화면의 가리기 표시(<html data-privacy-mask>, web lib/privacy-mask.ts)를 지켜보다 바뀌면
 *   'app:privacy-mask' 로 메인에 알린다 — 메뉴 막대 ④ 가 세션 이름 대신 번호를 보일지 정한다. 웹 코드는 그대로 둔다.
 *   노출 없이 하는 일(2): 오른쪽을 누른 자리에서 가장 가까운 [data-copy-id]·[data-copy-path]·[data-file-path] 값을 'app:copy-target' 으로
 *   넘긴다(main/context-menu.js). 메뉴의 찾기('app:find')는 화면의 ⌘F 와 같은 키로 바꿔 화면에 넘긴다.
 *
 * 보안 원칙:
 *   - ipcRenderer 를 그대로 노출하지 않는다. 채널은 아래 것만(main.js ipcMain 과 같은 이름).
 *   - 콜백 인자로 IPC event 객체를 넘기지 않는다(state 만).
 *
 * 호출 흐름: BrowserWindow webPreferences.preload → 렌더러 로딩 직전 실행 → contextBridge.exposeInMainWorld
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', Object.freeze({
  navigation: Object.freeze({
    travel: (way) => ipcRenderer.send('app:travel', way),
    onOpen: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, route) => cb(route);
      ipcRenderer.on('app:open-route', handler);
      ipcRenderer.send('app:route-ready', true);
      return () => {
        ipcRenderer.removeListener('app:open-route', handler);
        if (ipcRenderer.listenerCount('app:open-route') === 0) ipcRenderer.send('app:route-ready', false);
      };
    },
  }),
  loginItem: Object.freeze({
    getState: () => ipcRenderer.invoke('app:login-item:get'),
    set: (enabled) => ipcRenderer.invoke('app:login-item:set', enabled === true),
  }),
  talkApp: Object.freeze({
    find: (talk) => ipcRenderer.invoke('app:talk-app:find', talk),
    open: (talk) => ipcRenderer.invoke('app:talk-app:open', talk),
  }),
  summon: Object.freeze({
    getState: () => ipcRenderer.invoke('app:summon:get'),
    set: (shortcut) => ipcRenderer.invoke('app:summon:set', shortcut),
  }),
  brightness: Object.freeze({
    getState: () => ipcRenderer.invoke('app:brightness:get'),
    set: (mode) => ipcRenderer.invoke('app:brightness:set', mode),
  }),
  power: Object.freeze({
    onLowPower: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, on) => cb(on === true);
      ipcRenderer.on('app:low-power', handler);
      ipcRenderer.invoke('app:low-power:get').then((on) => cb(on === true), () => {});
      return () => ipcRenderer.removeListener('app:low-power', handler);
    },
  }),
  files: Object.freeze({
    icon: (file) => ipcRenderer.invoke('app:files:icon', file),
    open: (file) => ipcRenderer.invoke('app:files:open', file),
    look: (file) => ipcRenderer.send('app:files:look', file),
    drag: (file) => ipcRenderer.send('app:files:drag', file),
  }),
  language: Object.freeze({
    onPick: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, lang) => cb(lang);
      ipcRenderer.on('app:pick-language', handler);
      return () => ipcRenderer.removeListener('app:pick-language', handler);
    },
  }),
  windowFace: Object.freeze({
    set: (face) => ipcRenderer.send('app:window-face', face),
  }),
  menuBar: Object.freeze({
    resize: (height) => ipcRenderer.send('app:menubar:resize', height),
    act: (name, route) => ipcRenderer.send('app:menubar:act', name, route),
  }),
  update: Object.freeze({
    getState: () => ipcRenderer.invoke('update:get-state'),
    apply: () => ipcRenderer.invoke('update:apply'),
    onState: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, state) => cb(state);
      ipcRenderer.on('update:state', handler);
      return () => ipcRenderer.removeListener('update:state', handler);
    },
    onOpenDialog: (cb) => {
      if (typeof cb !== 'function') return () => {};
      // 화면이 확인 창을 열었다고 답한다 — 답이 없으면 앱이 macOS 확인 창으로 대신한다(main.js openInWindow).
      const handler = (_event, id) => {
        try { cb(); } catch { return; }
        ipcRenderer.send('update:open-dialog-ack', id);
      };
      ipcRenderer.on('update:open-dialog', handler);
      ipcRenderer.send('update:dialog-ready', true);
      return () => {
        ipcRenderer.removeListener('update:open-dialog', handler);
        if (ipcRenderer.listenerCount('update:open-dialog') === 0) ipcRenderer.send('update:dialog-ready', false);
      };
    },
    // 메뉴의 「업데이트 확인…」을 누른 결과. 새 버전이 있으면 onOpenDialog 로 온다.
    onFound: (cb) => {
      if (typeof cb !== 'function') return () => {};
      const handler = (_event, id, found) => {
        try { cb(found); } catch { return; }
        ipcRenderer.send('update:open-dialog-ack', id);
      };
      ipcRenderer.on('update:found', handler);
      ipcRenderer.send('update:found-ready', true);
      return () => {
        ipcRenderer.removeListener('update:found', handler);
        if (ipcRenderer.listenerCount('update:found') === 0) ipcRenderer.send('update:found-ready', false);
      };
    },
  }),
}));

// 가리기 상태를 메인에 알린다(메뉴 막대 ④). 처음 값은 화면이 표시를 붙이기 전일 수 있어 같은 저장소 값도 본다
//   (web lib/privacy-mask.ts PRIVACY_MASK_STORAGE_KEY — 켜짐이면 '1'). 그 뒤로는 표시가 바뀔 때만.
const PRIVACY_MASK_ATTR = 'data-privacy-mask';
const PRIVACY_MASK_STORAGE_KEY = 'spyglass.privacy-mask';
window.addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement;
  let stored = false;
  try { stored = window.localStorage.getItem(PRIVACY_MASK_STORAGE_KEY) === '1'; } catch { /* 저장소 막힘 — 표시만 본다 */ }
  let last = null;
  const report = (on) => {
    if (on === last) return;
    last = on;
    ipcRenderer.send('app:privacy-mask', on);
  };
  report(stored || root.hasAttribute(PRIVACY_MASK_ATTR));
  new MutationObserver(() => report(root.hasAttribute(PRIVACY_MASK_ATTR)))
    .observe(root, { attributes: true, attributeFilter: [PRIVACY_MASK_ATTR] });
});

// 화면의 첫 스크립트가 언어를 고르기 전에 앱이 아는 것을 화면의 저장소에 둔다(web lib/i18n.ts LANG_STORAGE_KEY). 작은 창도 이 길로 같은 말이 된다.
const LANG_STORAGE_KEY = 'spyglass:lang';
try {
  const { lang, chosen } = ipcRenderer.sendSync('app:language:get');
  if (chosen || window.localStorage.getItem(LANG_STORAGE_KEY) === null) window.localStorage.setItem(LANG_STORAGE_KEY, lang);
} catch { /* 저장소가 없는 쪽(앱이 그리는 한 장) */ }

// 창에서 고른 언어를 메인에 알린다(main.js 'app:language'). 화면이 고를 때 <html lang> 을 바꾼다(web lib/i18n.ts).
window.addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement;
  const report = () => ipcRenderer.send('app:language', root.lang);
  report();
  new MutationObserver(report).observe(root, { attributes: true, attributeFilter: ['lang'] });
});

const COPY_ID_ATTR = 'data-copy-id';
const COPY_PATH_ATTR = 'data-copy-path';
const FILE_PATH_ATTR = 'data-file-path';
window.addEventListener('contextmenu', (event) => {
  const near = (attr) => event.target?.closest?.(`[${attr}]`)?.getAttribute(attr) ?? null;
  // 답을 기다린다(sendSync) — 메인이 메뉴를 띄우기 전에 이 값을 받아 두어야 한다. 값이 없어도 보내 앞서 누른 값을 지운다.
  ipcRenderer.sendSync('app:copy-target', { id: near(COPY_ID_ATTR), path: near(COPY_PATH_ATTR), file: near(FILE_PATH_ATTR) });
}, true);

const FLOATING = '[role="dialog"], [role="menu"], [aria-modal="true"]';

/** Esc 를 누른 것처럼 한 겹을 닫는다. 떠 있는 것이 있었거나 화면이 그 Esc 를 받았으면 true. */
function closeOneLayer() {
  const floating = document.querySelector(FLOATING) !== null;
  const key = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  let passed = false;
  const pass = () => { passed = true; };
  window.addEventListener('keydown', pass);
  (document.activeElement ?? document).dispatchEvent(key);
  window.removeEventListener('keydown', pass);
  return floating || !passed || key.defaultPrevented;
}

ipcRenderer.on('app:travel', (_event, way) => {
  if (way === 'forward') window.history.forward();
  else if (way === 'back' && !closeOneLayer()) window.history.back();
});

// 전체 화면에서는 창의 단추 셋이 사라진다. 메뉴의 첫 줄이 그 자리로 올라가게 화면에 알린다.
ipcRenderer.on('app:full-screen', (_event, on) => {
  document.documentElement.toggleAttribute('data-full-screen', on === true);
});

ipcRenderer.on('app:find', () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true, cancelable: true }));
});
