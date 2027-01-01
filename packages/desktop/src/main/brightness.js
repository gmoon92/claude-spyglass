/**
 * brightness.js — 밝게, 어둡게, 맥의 설정에 맞춤. 고른 적이 없으면 맥의 설정이다.
 *
 * nativeTheme 에 넣으면 모든 창의 prefers-color-scheme 이 함께 바뀐다. 그래서 화면은 밝기를 따로 기억하지 않고, 창의 바탕색과 작은 창도 저절로 같다.
 *
 * 의존성: 없음(nativeTheme 과 파일은 main.js 가 준다).
 * 호출 흐름: main.js 켤 때 → start · 설정 화면 → preload brightness.set → set
 */
const MODES = ['system', 'light', 'dark'];

/** @param {{ theme: { themeSource: string }, load: () => unknown, save: (mode: string) => void }} ctx */
export function createBrightness({ theme, load, save }) {
  return {
    /** 창을 만들기 전에 한 번. */
    start() {
      const saved = load();
      if (MODES.includes(saved)) theme.themeSource = saved;
    },
    mode: () => theme.themeSource,
    /** 바꾼 뒤의 값을 준다. 모르는 값이면 그대로다. */
    set(mode) {
      if (MODES.includes(mode) && mode !== theme.themeSource) {
        theme.themeSource = mode;
        save(mode);
      }
      return theme.themeSource;
    },
  };
}
