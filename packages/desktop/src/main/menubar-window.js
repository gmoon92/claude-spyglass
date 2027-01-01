/**
 * menubar-window.js — 메뉴 막대 아이콘을 누르면 뜨는 작은 창.
 *
 * 누를 때 만들고 닫으면 없앤다 — 닫혀 있는 동안 메모리를 쓰지 않는다.
 * 서버가 답하면 서버의 /menubar.html(packages/web/src/menubar)을, 아니면 앱이 들고 있는 한 장(menubar-page.js)을 보인다.
 * 높이는 화면이 알려 준다. 그전에는 보이지 않으므로 빈 창이 번쩍이지 않는다.
 *
 * 의존성: 없음(창, 화면 배치, 앱의 한 장은 main.js 가 준다).
 * 호출 흐름: tray.js 누르기 → toggle → makeWindow → 화면이 resize → 보임 → 밖을 누르거나 Esc → close
 *            tray.js 판정 → show(서버의 지금) — 떠 있는 동안 서버가 멈추거나 살아나면 쪽을 바꾼다
 */

export const MENUBAR_PATH = '/menubar.html';
export const MENUBAR_WIDTH = 320;
/** 서버의 화면이 높이를 알리기를 기다리는 시간. 넘으면 앱의 한 장. */
const READY_WAIT_MS = 3000;
/** 창이 떠 있을 때 아이콘을 누르면 초점을 잃어 먼저 닫힌다. 그 누름으로 다시 열지 않는다. */
const SAME_CLICK_MS = 300;
/** 아이콘과 창, 창과 화면 끝의 사이. */
const GAP = 6;

/** 아이콘 아래 가운데. 화면 밖으로 나가지 않는다. */
export function placeUnder(icon, height, area) {
  const top = icon.y + icon.height + GAP;
  const x = Math.round(icon.x + icon.width / 2 - MENUBAR_WIDTH / 2);
  return {
    x: Math.max(area.x + GAP, Math.min(area.x + area.width - MENUBAR_WIDTH - GAP, x)),
    y: top,
    width: MENUBAR_WIDTH,
    height: Math.min(Math.ceil(height), area.y + area.height - top - GAP),
  };
}

/**
 * @typedef {import('./tray-state.js').ServerState} ServerState
 * @param {{
 *   makeWindow: () => import('electron').BrowserWindow,
 *   getOrigin: () => string | null,
 *   ownPage: (server: ServerState | 'no-page') => string,
 *   areaOf: (icon: { x: number, y: number, width: number, height: number }) => { x: number, y: number, width: number, height: number },
 *   now?: () => number,
 * }} ctx ownPage 는 앱이 들고 있는 한 장의 주소(data:)
 */
export function createMenubarWindow({ makeWindow, getOrigin, ownPage, areaOf, now = Date.now }) {
  /** @type {ServerState} */
  let server = 'checking';
  let open = null;
  let closedAt = -Infinity;
  /** 작은 창의 화면이 없는 서버(옛 판)의 주소. 다시 묻지 않는다. */
  let without = null;

  function close() {
    if (!open) return;
    const { win, timer } = open;
    open = null;
    closedAt = now();
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }

  function load() {
    const mine = open;
    clearTimeout(mine.timer);
    mine.ready = false;
    // 읽는 사이에 다시 읽으면 앞의 것은 실패로 끝난다. 그 실패가 뒤의 쪽을 덮지 않게 한다.
    const attempt = (mine.attempt = {});
    const waiting = () => open === mine && mine.attempt === attempt && !mine.ready;
    const origin = getOrigin();
    const own = (page) => { if (waiting()) mine.win.loadURL(ownPage(page)).catch(() => {}); };
    if (server !== 'up' || !origin || origin === without) { own(server === 'up' ? 'no-page' : server); return; }
    mine.win.loadURL(origin + MENUBAR_PATH).then(() => {
      if (!waiting()) return;
      // 다 읽었는데도 높이를 알리지 않으면 이 주소에 다른 화면이 온 것이다.
      mine.timer = setTimeout(() => { without = origin; own('no-page'); }, READY_WAIT_MS);
    }, () => own('no-page'));
  }

  return {
    close,
    toggle(icon) {
      if (open) { close(); return; }
      if (now() - closedAt < SAME_CLICK_MS) return;
      const win = makeWindow();
      const mine = { win, icon, ready: false, shown: false, timer: undefined, attempt: null };
      open = mine;
      const closeMine = () => { if (open === mine) close(); };
      win.on('blur', closeMine);
      win.on('closed', closeMine);
      win.webContents.on('render-process-gone', closeMine);
      load();
    },
    /** 화면이 알린 높이에 맞추고, 처음이면 보인다. */
    resize(height) {
      if (!open || !Number.isFinite(height) || height <= 0) return;
      open.ready = true;
      open.win.setBounds(placeUnder(open.icon, height, areaOf(open.icon)));
      if (open.shown) return;
      open.shown = true;
      open.win.show();
    },
    /** 이 화면이 작은 창인가. */
    owns: (contentsId) => open !== null && open.win.webContents.id === contentsId,
    /** @param {ServerState} next */
    show(next) {
      if (next === server) return;
      server = next;
      if (open) load();
    },
    /** 서버를 새로 띄웠다 — 새 서버에는 화면이 있을 수 있다. */
    serverStarted() { without = null; },
  };
}
