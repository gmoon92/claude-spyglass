/**
 * summon.js — 어디서든 작은 창을 부르는 단축키. 처음에는 꺼져 있고 설정에서 켠다.
 *
 * 맥이 앱마다 나눠 주는 단축키(globalShortcut)라 권한을 묻지 않는다. 다른 앱이 이미 쓰면 등록이 안 된다.
 * 누름은 다른 앱에 가지 않으므로 ⌘C 처럼 조합 키 하나짜리는 받지 않는다 — 모든 앱의 복사가 멈춘다.
 *
 * 의존성: 없음(globalShortcut 과 파일은 main.js 가 준다).
 * 호출 흐름: main.js 켤 때 → start · 설정 화면 → preload summon.set → set
 */

/** Electron Accelerator. 조합 키 둘 이상과 글쇠 하나. 모양은 화면 web lib/summon.ts 가 만든다. */
const SHAPE = /^(?:(?:Control|Alt|Shift|Command)\+){2,4}(?:[A-Z0-9]|F(?:[1-9]|1\d|20)|Space|Up|Down|Left|Right)$/;
export const isShortcut = (value) => typeof value === 'string' && SHAPE.test(value) && new Set(value.split('+')).size === value.split('+').length;

/**
 * @typedef {{ shortcut: string | null, taken: boolean }} SummonState taken 은 다른 앱이 쓰고 있어 듣지 못한다는 뜻
 * @param {{
 *   keys: { register: (shortcut: string, press: () => void) => boolean, unregister: (shortcut: string) => void },
 *   load: () => unknown, save: (shortcut: string | null) => void, press: () => void,
 * }} ctx
 */
export function createSummon({ keys, load, save, press }) {
  /** @type {SummonState} */
  let state = { shortcut: null, taken: false };
  const listen = (shortcut) => {
    try { return keys.register(shortcut, press); } catch { return false; }
  };

  return {
    /** app ready 뒤에 한 번. */
    start() {
      const saved = load();
      if (isShortcut(saved)) state = { shortcut: saved, taken: !listen(saved) };
    },
    state: () => state,
    /** null 이면 끈다. 새것을 다른 앱이 쓰고 있으면 쓰던 것을 그대로 두고 taken 을 준다. */
    set(next) {
      if (next !== null && !isShortcut(next)) return state;
      if (next === state.shortcut && !state.taken) return state;
      if (next !== null && !listen(next)) return { ...state, taken: true };
      if (state.shortcut !== null && state.shortcut !== next && !state.taken) keys.unregister(state.shortcut);
      state = { shortcut: next, taken: false };
      save(next);
      return state;
    },
  };
}
