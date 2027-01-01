/**
 * window-face.js — 창의 바탕색과, 서버가 답하지 않을 때의 한 장(menubar-page.js)이 쓰는 색.
 *
 * 바탕색은 화면이 그려지기 전과 창의 크기를 바꿀 때 보인다.
 *
 * 화면의 바탕과 다르면 번쩍인다. 고른 테마는 화면의 저장소에 있어 앱이 켤 때 읽을 수 없으므로, 화면이 알려 준 것을 적어 두고 다음에 켤 때 쓴다.
 * 밝기는 맥을 따라 바뀌어 밝을 때와 어두울 때를 함께 적는다.
 *
 * 호출 흐름: 화면(web themes/window-face.ts) → preload windowFace.set → main.js 'app:window-face' → keep
 */

/** 아직 들은 것이 없을 때. 웹의 --win-bg(assets/css/design-tokens.css)와 같다. */
export const PLAIN_FACE = Object.freeze({ light: '#f2f3ef', dark: '#0c0d0d' });

/** 한 장이 쓰는 이름. 웹의 themes/window-face.ts 와 같다. */
const PAGE_COLORS = ['face', 'ink', 'sub', 'line', 'brand', 'brand-ink'];

const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isFace = (v) => isColor(v?.light) && isColor(v?.dark);
/** 한 장의 css 에 그대로 들어가므로 색의 꼴만 받는다. */
const isPageColor = (v) => typeof v === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]{1,40}\))$/i.test(v);
const isPage = (v) => ['light', 'dark'].every((mode) => PAGE_COLORS.every((name) => isPageColor(v?.[mode]?.[name])));
const only = (colors) => Object.fromEntries(PAGE_COLORS.map((name) => [name, colors[name]]));
/** 아는 것만 골라 적는다. 한 장의 색이 빠졌거나 틀렸으면 바탕색만. */
const clean = ({ light, dark, page }) => ({ light, dark, ...(isPage(page) && { page: { light: only(page.light), dark: only(page.dark) } }) });

/** @param {{ readFileSync: Function, writeFileSync: Function }} fs @param {string} file */
export function createWindowFace({ readFileSync, writeFileSync }, file) {
  let face = PLAIN_FACE;
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (isFace(saved)) face = clean(saved);
  } catch { /* 처음 켰거나 읽을 수 없다 */ }
  return {
    color: (dark) => (dark ? face.dark : face.light),
    /** 한 장의 색. 들은 적이 없으면 null. */
    page: () => face.page ?? null,
    /** 바뀌었으면 true. */
    keep(next) {
      if (!isFace(next)) return false;
      const [text, before] = [JSON.stringify(clean(next)), JSON.stringify(face)];
      if (text === before) return false;
      face = JSON.parse(text);
      try { writeFileSync(file, text); } catch { /* 못 적으면 이번 실행에서만 쓴다 */ }
      return true;
    },
  };
}
