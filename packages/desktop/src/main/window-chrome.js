/**
 * window-chrome.js — 제목 표시줄을 숨긴 창(titleBarStyle: 'hiddenInset')을 끌어서 옮길 수 있게 한다.
 *
 * 왜: 제목 표시줄을 숨기면 macOS 가 창을 잡을 곳이 사라진다. 웹 화면에 끌기 영역(-webkit-app-region: drag)이
 *   없으면 창 위쪽을 끌어도 창이 움직이지 않고 글자만 선택된다(2026-12-08 사용자 제보).
 * 방법: 웹 코드는 브라우저와 공유하므로 건드리지 않고, 데스크톱 창에만 CSS 를 주입한다 — 화면 맨 위의 얇은 띠를
 *   끌기 영역으로 만든다. 끌기 영역은 클릭을 가로채므로 띠 높이는 웹 화면의 가장 위 버튼(상단 24px, 2026-12-08 측정)보다 낮게 둔다.
 *
 * 호출: main.js createMainWindow → attachWindowDrag(win)  (페이지를 다시 불러올 때마다 다시 주입)
 */

/** 끌기 띠 높이(px). 웹 화면 최상단 버튼(top 24px)과 겹치면 그 버튼이 안 눌리므로 그보다 작게. */
export const DRAG_STRIP_PX = 20;

export const DRAG_CSS = `
html::before {
  content: '';
  position: fixed;
  top: 0; left: 0; right: 0;
  height: ${DRAG_STRIP_PX}px;
  -webkit-app-region: drag;
  z-index: 2147483647;
}`;

/** @param {import('electron').BrowserWindow} win */
export function attachWindowDrag(win) {
  win.webContents.on('dom-ready', () => {
    win.webContents.insertCSS(DRAG_CSS).catch(() => {});
  });
}
