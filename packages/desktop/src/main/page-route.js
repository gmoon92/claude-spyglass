/**
 * page-route.js — 떠 있는 화면을 다시 불러오지 않고 화면 안에서 옮긴다(순수 — webContents 는 인자로 받는다).
 *
 * 왜: 메뉴 막대에서 화면을 열 때 loadURL 로 전체를 다시 불러와, 받아 둔 값이 사라지고 빈 화면이 보였다.
 * 옮길 수 있는 화면은 스스로 알린다(preload navigation.onOpen → 'app:route-ready'). 옛 화면·불러오는 중·다른 서버·
 * 오류로 내려간 화면은 알린 적이 없거나 알림이 거둬져 open 이 false 를 주고, 부른 쪽이 전처럼 loadURL 한다.
 *
 * 호출 흐름: main.js openWindow → pageRoutes.open → 'app:open-route' → preload → 웹 app/DesktopRouteSync.
 */

const originOf = (url) => {
  try { return new URL(url).origin; } catch { return null; }
};

/** @param {{ getServerOrigin: () => string | null }} deps */
export function createPageRoutes({ getServerOrigin }) {
  /** 화면 안에서 옮길 수 있다고 알린 webContents id. */
  const ready = new Set();
  return {
    setReady(contentsId, on) {
      if (on) ready.add(contentsId);
      else ready.delete(contentsId);
    },
    /**
     * @param {Pick<import('electron').WebContents, 'id' | 'getURL' | 'isLoadingMainFrame' | 'isCrashed' | 'send'>} contents
     * @param {string} route 예: '/settings#hooks'
     * @returns {boolean} 화면에 맡겼으면 true
     */
    open(contents, route) {
      const server = originOf(getServerOrigin() ?? '');
      if (!ready.has(contents.id) || contents.isCrashed() || contents.isLoadingMainFrame()) return false;
      if (server === null || originOf(contents.getURL()) !== server) return false;
      contents.send('app:open-route', route);
      return true;
    },
  };
}
