/**
 * themes/window-face.ts — 고른 테마의 바탕색을 남긴다. 다음에 열 때 테마를 읽기 전의 첫 그림과 앱의 창이 이 색으로 선다.
 *
 * 테마의 값은 파일을 읽은 뒤에야 있다. 밝기는 맥을 따라 바뀌어 밝을 때와 어두울 때를 함께 남긴다.
 * 앱에는 작은 창의 한 장(desktop menubar-page.js)이 쓸 색도 함께 준다. 서버가 멈추면 앱이 테마의 파일을 읽을 수 없다.
 * 호출 흐름: main.tsx → keepWindowFace → 저장소(index.html 의 첫 스크립트가 읽는다) · electronAPI.windowFace(데스크톱 window-face.js)
 */
import { useThemeStore } from './theme-store';

/** index.html 의 첫 스크립트와 같은 이름. */
export const FACE_KEY = 'spyglass:window-face';

/** 앱의 한 장이 쓰는 이름. desktop window-face.js 의 PAGE_COLORS 와 같다. */
const PAGE_COLORS = ['face', 'ink', 'sub', 'line', 'brand', 'brand-ink'] as const;

type Mode = 'light' | 'dark';
export type WindowFace = Record<Mode, string>;
type PageColors = Record<(typeof PAGE_COLORS)[number], string>;
interface Bridge { set: (face: WindowFace & { page: Record<Mode, PageColors> }) => void }

const bridge = (): Bridge | undefined => (window as unknown as { electronAPI?: { windowFace?: Bridge } }).electronAPI?.windowFace;

/** 테마의 값은 data-theme 을 단 요소 안에서만 산다. 보이지 않는 요소를 잠깐 달아 읽는다. */
function colorsOf(theme: string, mode: Mode): { bg: string; page: PageColors } {
  const probe = document.createElement('i');
  probe.hidden = true;
  probe.dataset.theme = theme;
  probe.dataset.mode = mode;
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const color = (name: string): string => style.getPropertyValue(`--${name}`).trim();
  const colors = { bg: color('bg'), page: Object.fromEntries(PAGE_COLORS.map((name) => [name, color(name)])) as PageColors };
  probe.remove();
  return colors;
}

export function keepWindowFace(): () => void {
  return useThemeStore.subscribe(({ shown }, before) => {
    if (!shown || shown === before.shown) return;
    const [light, dark] = [colorsOf(shown.name, 'light'), colorsOf(shown.name, 'dark')];
    const face: WindowFace = { light: light.bg, dark: dark.bg };
    try { localStorage.setItem(FACE_KEY, JSON.stringify(face)); } catch { /* 못 남겨도 지금 화면은 그대로다 */ }
    document.documentElement.style.setProperty('--first-bg', `light-dark(${face.light}, ${face.dark})`);
    bridge()?.set({ ...face, page: { light: light.page, dark: dark.page } });
  });
}
