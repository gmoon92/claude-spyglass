/**
 * window-state.js — 창의 마지막 크기·자리·전체 화면과 보던 화면을 남기고 다시 쓴다(순수 — fs·창·화면 목록은 인자로 받는다).
 *
 * 파일이 없거나 깨졌으면 기본 크기로 연다. 모니터가 빠져 창을 잡을 수 없는 자리면 보이는 화면 안으로 옮긴다.
 *
 * 호출 흐름: main.js createMainWindow → loadWindowState → resolveWindowState → BrowserWindow / 창 변경·닫기 → saveWindowState
 */

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {Rect & { fullScreen: boolean }} WindowState */

export const DEFAULT_SIZE = Object.freeze({ width: 1440, height: 900 });

/** 창을 끌 수 있으려면 보여야 하는 제목 막대의 높이·너비. */
const TITLE_BAR_HEIGHT = 28;
const GRAB_WIDTH = 100;

const overlap = (a, b) => ({
  width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)),
  height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)),
});
const area = (a, b) => { const o = overlap(a, b); return o.width * o.height; };
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const isState = (v) => v !== null && typeof v === 'object'
  && [v.x, v.y, v.width, v.height].every(Number.isFinite) && v.width > 0 && v.height > 0;

/**
 * @param {unknown} saved 저장해 둔 값(loadWindowState)
 * @param {Rect[]} workAreas 화면마다 메뉴 막대·Dock 을 뺀 자리. 주 화면이 첫째.
 * @returns {{ bounds: Rect | { width: number, height: number }, fullScreen: boolean }}
 */
export function resolveWindowState(saved, workAreas) {
  if (!isState(saved) || workAreas.length === 0) return { bounds: DEFAULT_SIZE, fullScreen: false };
  const fullScreen = saved.fullScreen === true;
  const { x, y, width, height } = saved;
  const screen = workAreas.reduce((best, a) => (area(saved, a) > area(saved, best) ? a : best));
  const fits = width <= screen.width && height <= screen.height;
  const titleBar = { x, y, width, height: TITLE_BAR_HEIGHT };
  const grabbable = workAreas.some((a) => {
    const seen = overlap(titleBar, a);
    return seen.width >= GRAB_WIDTH && seen.height === TITLE_BAR_HEIGHT;
  });
  if (fits && grabbable) return { bounds: { x, y, width, height }, fullScreen };

  const size = { width: Math.min(width, screen.width), height: Math.min(height, screen.height) };
  return {
    bounds: {
      x: clamp(x, screen.x, screen.x + screen.width - size.width),
      y: clamp(y, screen.y, screen.y + screen.height - size.height),
      ...size,
    },
    fullScreen,
  };
}

/**
 * 남길 값. 전체 화면이거나 Dock 으로 내려가 있으면 그 전의 크기를 남긴다.
 * @param {Pick<import('electron').BrowserWindow, 'isFullScreen' | 'isMinimized' | 'getBounds' | 'getNormalBounds'>} win
 * @returns {WindowState}
 */
export function captureWindowState(win) {
  const fullScreen = win.isFullScreen();
  // 확대한 창은 getNormalBounds 가 확대 전 크기를 주므로 보이는 크기(getBounds)를 쓴다.
  const { x, y, width, height } = fullScreen || win.isMinimized() ? win.getNormalBounds() : win.getBounds();
  return { x, y, width, height, fullScreen };
}

/** 남긴 화면의 주소. 우리 서버 안의 길이 아니면 null. */
export const placeOf = (place) => (typeof place === 'string' && /^\/(?![/\\])/.test(place) ? place : null);

/** @returns {unknown} 읽은 값 그대로. 없거나 깨졌으면 null */
export function loadWindowState(fs, statePath) {
  try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return null; }
}

/** 쓰지 못하면 다음에 앞서 남긴 크기로 열릴 뿐이라 알리지 않는다. */
export function saveWindowState(fs, statePath, state) {
  try {
    fs.mkdirSync(statePath.replace(/\/[^/]*$/, ''), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state));
  } catch { /* 디스크가 찼거나 권한이 없다 */ }
}
