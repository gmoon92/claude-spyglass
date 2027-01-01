/**
 * menubar-page.js — 서버가 답하지 않을 때 작은 창에 보이는 한 장. 서버가 답하면 작은 창은 서버의 /menubar.html 을 쓴다.
 *
 * 언제부터 멈췄는지와 단추를 보인다. 서버에서 받을 수 있는 것이 없어 문구와 모양을 앱이 들고 있다. 색은 고른 테마의 것을 적어 두었다 쓴다(window-face.js).
 * 순수 함수만 둔다(electron 미의존). 문구는 desktop-text.js.
 */
import { desktopText, pickLang } from './desktop-text.js';
import { clockLabel } from './when.js';

/** 아직 테마의 색을 들은 것이 없을 때. */
const PLAIN = {
  light: { face: '#fff', ink: '#1d1d1f', sub: '#6b6b70', line: '#0000001f', brand: '#1d1d1f', 'brand-ink': '#fff' },
  dark: { face: '#1e1f20', ink: '#f2f2f2', sub: '#a5a5aa', line: '#ffffff24', brand: '#f2f2f2', 'brand-ink': '#1d1d1f' },
};
const rootOf = (colors) => `:root{${Object.entries(colors).map(([name, color]) => `--${name}:${color}`).join(';')}}`;

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

/** 언어마다 먼저 쓸 글꼴과 줄을 바꾸는 법. 한자는 앞선 글꼴의 것으로 그려지고, 띄어 쓰지 않는 말은 keep-all 이면 줄을 바꾸지 못한다. */
const LETTERS = {
  ko: ['"Apple SD Gothic Neo"', 'keep-all'],
  en: ['"Apple SD Gothic Neo"', 'normal'],
  ja: ['"Hiragino Sans"', 'auto-phrase'],
  zh: ['"PingFang SC"', 'normal'],
};

/** 쪽마다 머리글, 풀이, 단추 [할 일, 이름]. 첫 단추가 으뜸이다. */
function contentOf(server, t, since) {
  const stopped = since === null ? t.stopped : t.stoppedSince(since);
  switch (server) {
    case 'checking': return { head: t.preparing };
    case 'updating': return { head: t.replacing };
    case 'stopped': return { head: stopped, why: t.stoppedWhy, buttons: [['restart', t.restart]] };
    case 'restart-failed': return { head: t.failed, why: stopped, buttons: [['recovery', t.how], ['diagnostics', t.diagnostics]] };
    case 'external-down': return { head: stopped, why: t.stoppedWhy, buttons: [['recovery', t.how], ['diagnostics', t.diagnostics]] };
    default: return { head: t.noPage, why: t.noPageWhy };
  }
}

/**
 * @param {import('./tray-state.js').ServerState | 'no-page'} server no-page 는 서버는 답하지만 작은 창의 화면이 없는 것(옛 서버)
 * @param {{ since: number | null, now: number, locale?: string | null, colors?: typeof PLAIN | null }} o
 */
export function menubarPageHtml(server, { since, now, locale, colors }) {
  const { light, dark } = colors ?? PLAIN;
  const lang = pickLang(locale);
  const t = desktopText(locale).tray;
  const { head, why, buttons = [] } = contentOf(server, t, since === null ? null : clockLabel(since, now, lang, 'date'));
  const [font, wrap] = LETTERS[lang];
  const button = ([act, label], i) => `<button data-act="${act}"${i === 0 ? ' class="main"' : ''}>${esc(label)}</button>`;
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><title>Spyglass</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
  :root{color-scheme:light dark}
  ${rootOf(light)}
  @media (prefers-color-scheme:dark){${rootOf(dark)}}
  *{box-sizing:border-box;margin:0}
  html,body{background:transparent;overflow:hidden}
  body{font:500 15px/1.5 -apple-system,${font},sans-serif;color:var(--ink);-webkit-font-smoothing:antialiased;word-break:${wrap};user-select:none;cursor:default}
  main{position:relative;background:var(--face);border-radius:18px;overflow:hidden}
  main::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1px var(--line);pointer-events:none}
  section{display:grid;gap:8px;padding:16px}
  h1{font-size:18px;line-height:1.35;font-weight:650}
  p{font-size:13px;color:var(--sub)}
  button{height:36px;padding:0 16px;border:0;border-radius:10px;background:none;box-shadow:inset 0 0 0 1px var(--line);color:var(--ink);font:inherit;font-weight:650}
  button.main{background:var(--brand);color:var(--brand-ink);margin-top:4px}
  button:disabled{opacity:.5}
  footer{display:flex;justify-content:space-between;padding:8px;border-top:1px solid var(--line)}
  footer button{height:32px;padding:0 12px;box-shadow:none;color:var(--sub);font-size:13px}
  button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
</style></head>
<body><main>
  <section><h1>${esc(head)}</h1>${why ? `<p>${esc(why)}</p>` : ''}${buttons.map(button).join('')}</section>
  <footer>${button(['open', t.open], 1)}<button data-act="quit" title="${esc(t.quitTip)}">${esc(t.quit)}</button></footer>
</main>
<script>
  const menuBar = window.electronAPI.menuBar;
  const said = ${JSON.stringify({ restart: t.restarting, diagnostics: t.copied })};
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const { act } = b.dataset;
    if (said[act]) { b.textContent = said[act]; b.disabled = true; }
    menuBar.act(act, act === 'open' ? '/' : undefined);
  });
  document.addEventListener('keydown', (e) => {
    const act = e.key === 'Escape' ? 'close' : e.metaKey && { o: 'open', q: 'quit' }[e.key];
    if (act) { e.preventDefault(); menuBar.act(act, act === 'open' ? '/' : undefined); }
  });
  menuBar.resize(document.querySelector('main').offsetHeight);
</script></body></html>`;
}
