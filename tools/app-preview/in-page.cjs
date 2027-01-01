/** in-page.cjs — 화면 안에서 도는 코드. 글로 넘겨 돌린다(CDP Runtime.evaluate). */

/** 새 문서마다 먼저 돈다. 사용자의 클립보드를 건드리지 않고, 복사는 된 것으로 친다. */
const BEFORE = `(() => {
  const put = async (t) => { window.__copied = String(t); };
  try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: put, write: put, readText: async () => window.__copied ?? '' } }); } catch {}
  document.execCommand = () => true;
})()`;

/** 글자나 선택자로 보이는 요소를 찾는다. 글자는 똑같은 것, 그다음 들어 있는 것. 누르는 것을 먼저 고른다. */
const FIND = `(what) => {
  const shown = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length > 0;
  const press = 'button,a,summary,select,input,textarea,label,[role=button],[role=tab],[role=menuitem],[role=option],[role=switch],[tabindex],[onclick]';
  const said = (e) => [e.getAttribute('aria-label'), e.placeholder, e.title, e.innerText ?? e.textContent].filter(Boolean).map((s) => s.replace(/\\s+/g, ' ').trim());
  const all = [...document.querySelectorAll('body *')].filter(shown);
  const rank = (test) => { const hit = all.filter((e) => said(e).some(test)); return hit.filter((e) => e.matches(press)).pop() ?? hit.pop(); };
  let el = rank((s) => s === what) ?? null;
  if (!el) { try { el = [...document.querySelectorAll(what)].find(shown) ?? null; } catch {} }
  return el ?? rank((s) => s.includes(what)) ?? null;
}`;

/** 누를 자리. 가려졌으면 무엇에 가렸는지 말한다. */
const AIM = `(what) => {
  const el = (${FIND})(what);
  if (!el) return { error: '보이는 것 가운데 없다: ' + what };
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className ? '.' + e.className.trim().split(/\\s+/)[0] : '');
  if (el.matches('select')) return { error: '고르는 칸이다. app-preview select <칸> <고를 글> 로 고른다: ' + [...el.options].map((o) => o.text).join(' | ') };
  if (el.matches('input[type=file],input[type=color],input[type=date]')) return { error: '맥의 창을 띄우는 칸이라 누르지 않는다: ' + name(el) };
  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const r = el.getClientRects()[0];
  const x = Math.min(Math.max(r.x + r.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(r.y + r.height / 2, 1), innerHeight - 1);
  const top = document.elementFromPoint(x, y);
  if (top && !el.contains(top) && !top.contains(el)) return { error: name(el) + ' 이 ' + name(top) + ' 에 가려져 있다' };
  return { x, y, name: name(el), text: (el.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 60) };
}`;

const CHOOSE = `(what, want) => {
  let el = (${FIND})(what);
  if (el && !el.matches('select')) el = el.querySelector('select') ?? el.control ?? el;
  if (!el?.matches('select')) return { error: '고르는 칸이 없다: ' + what };
  const o = [...el.options].find((x) => x.text.trim() === want || x.value === want);
  if (!o) return { error: '고를 것에 없다: ' + [...el.options].map((x) => x.text).join(' | ') };
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, o.value);
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  return { text: o.text };
}`;

const FOCUSED = `(() => {
  let e = document.activeElement;
  while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
  return { select: !!e?.matches('select'), types: !!e && (e.isContentEditable || e.matches('textarea,input')) };
})()`;

/** 스크롤된 칸마다 자리를 적는다. 다시 그린 뒤 같은 길의 칸에 돌려놓는다. */
const KEEP = `(() => {
  const way = (e) => { const p = []; for (; e && e !== document.documentElement; e = e.parentElement) p.unshift(e.id ? '#' + CSS.escape(e.id) : e.tagName.toLowerCase() + ':nth-child(' + ([...e.parentElement.children].indexOf(e) + 1) + ')'); return p.join('>') || 'html'; };
  return [...document.querySelectorAll('*')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [way(e), e.scrollLeft, e.scrollTop]);
})()`;
const PUT_BACK = `(kept) => { for (const [way, x, y] of kept) { try { document.querySelector(way)?.scrollTo({ left: x, top: y, behavior: 'instant' }); } catch {} } }`;

/** 스타일만 바뀌었으면 다시 그리지 않고 갈아 끼운다. 못 찾으면 false. */
const SWAP_CSS = `(async (paths) => {
  const links = [...document.querySelectorAll('link[rel=stylesheet]')].filter((l) => paths.includes(decodeURIComponent(new URL(l.href).pathname)));
  if (links.length < paths.length) return false;
  await Promise.all(links.map((l) => new Promise((done) => { const n = l.cloneNode(); const u = new URL(l.href); u.searchParams.set('v', Date.now()); n.href = u; n.onload = n.onerror = () => { l.remove(); done(); }; l.after(n); })));
  return true;
})`;

const SETTLED = `(async () => { await document.fonts.ready; await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); setTimeout(r, 500); }); return { title: document.title, size: innerWidth + 'x' + innerHeight, at: location.href }; })()`;

/** 찍은 그림에 맥의 제목 막대와 신호등을 그려 붙인다. w, h, bar 는 화면의 점, 그림은 모니터의 점이다. */
const FRAME = `async ({ src, w, h, bar, dark, lights, under, title }) => {
  const img = new Image(); img.src = src; await img.decode();
  const scale = img.naturalWidth / w;
  const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = Math.round(h * scale);
  const c = canvas.getContext('2d');
  if (under) { c.fillStyle = under; c.fillRect(0, 0, canvas.width, canvas.height); }
  c.drawImage(img, 0, Math.round(bar * scale));
  c.scale(scale, scale);
  if (bar > 0) {
    c.fillStyle = dark ? '#2b2b2b' : '#ececec'; c.fillRect(0, 0, w, bar);
    c.fillStyle = dark ? '#111' : '#d0d0d0'; c.fillRect(0, bar - 1, w, 1);
    c.fillStyle = dark ? '#b8b8b8' : '#4a4a4a'; c.font = '600 13px -apple-system'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(title, w / 2, bar / 2);
  }
  ['#ff5f57', '#febc2e', '#28c840'].forEach((color, i) => { c.fillStyle = color; c.beginPath(); c.arc(lights.x + 6 + i * 20, lights.y + 6, 6, 0, 7); c.fill(); });
  return canvas.toDataURL();
}`;

/** 캔버스에 칠한 색과 칠한 줄을 적는다. check 가 화면을 새로 열 때만 넣는다. */
const RECORD = `(() => {
  const drawn = window.__drawn = new Map();
  const note = (color) => {
    if (typeof color !== 'string' || drawn.has(color) || drawn.size > 20000) return;
    const line = new Error().stack.split('\\n').slice(3).find((l) => /:\\d+:\\d+/.test(l)) ?? '';
    drawn.set(color, (line.match(/((?:https?|file):[^\\s)]+):\\d+\\)?$/) ?? [])[1] ?? '');
  };
  for (const P of [window.CanvasRenderingContext2D, window.OffscreenCanvasRenderingContext2D].filter(Boolean).map((c) => c.prototype)) for (const k of ['fillStyle', 'strokeStyle', 'shadowColor']) {
    const was = Object.getOwnPropertyDescriptor(P, k);
    Object.defineProperty(P, k, { ...was, set(v) { note(v); was.set.call(this, v); } });
  }
  const stop = CanvasGradient.prototype.addColorStop;
  CanvasGradient.prototype.addColorStop = function (at, color) { note(color); return stop.call(this, at, color); };
})()`;
const DRAWN = `[...(window.__drawn ?? [])]`;

/** 바뀌는 중인 값을 세지 않게 끝으로 보낸다. 끝없이 도는 것은 그대로 둔다. */
const CALM = `document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })`;

/** 보이는 요소에 실제로 걸린 값. 같은 값은 하나로 묶고, 처음 본 요소를 window.__seen 에 둔다. */
const SEEN = `(() => {
  const rows = new Map(); window.__seen = [];
  const name = (e) => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  const add = (kind, prop, text, e, pseudo) => {
    const id = kind + prop + text, was = rows.get(id);
    if (was) { was.n++; return; }
    rows.set(id, { kind, prop, text, n: 1, pseudo, el: window.__seen.push(e) - 1, where: (e.parentElement && e.parentElement !== document.documentElement ? name(e.parentElement) + ' > ' : '') + name(e) + pseudo });
  };
  const shapes = 'path,rect,circle,ellipse,line,polyline,polygon,text,tspan,use';
  const sides = ['top', 'right', 'bottom', 'left'];
  const look = (e, pseudo) => {
    const s = getComputedStyle(e, pseudo || null), map = pseudo ? null : e.computedStyleMap();
    const length = (prop) => { const v = map ? map.get(prop) : null; return map ? (v instanceof CSSUnitValue ? v.value + (v.unit === 'percent' ? '%' : v.unit) : null) : s.getPropertyValue(prop); };
    const space = (prop) => { const v = length(prop); if (v && /^-?[\\d.]+(px|%)$/.test(v) && parseFloat(v) !== 0) add('space', prop, v.replace(/^-/, ''), e, pseudo); };
    const writes = pseudo ? !/^(none|normal|""|'')$/.test(s.content) : [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || e.matches('input,textarea,select');
    if (e instanceof SVGElement) {
      if (e.matches('stop')) add('color', 'stop-color', s.stopColor, e, pseudo);
      if (e.matches(shapes)) for (const k of ['fill', 'stroke']) if (!/^(none|url)/.test(s[k])) add('color', k, s[k], e, pseudo);
      if (writes) add('text', 'font-size', s.fontSize, e, pseudo);
      return;
    }
    if (writes) { add('color', 'color', s.color, e, pseudo); add('text', 'font-size', s.fontSize, e, pseudo); }
    if (!/^(rgba\\(0, 0, 0, 0\\)|transparent)$/.test(s.backgroundColor)) add('color', 'background-color', s.backgroundColor, e, pseudo);
    if (s.backgroundImage !== 'none') add('color', 'background-image', s.backgroundImage, e, pseudo);
    if (s.boxShadow !== 'none') add('color', 'box-shadow', s.boxShadow, e, pseudo);
    if (writes && s.textShadow !== 'none') add('color', 'text-shadow', s.textShadow, e, pseudo);
    for (const k of sides) if (s.getPropertyValue('border-' + k + '-style') !== 'none' && parseFloat(s.getPropertyValue('border-' + k + '-width')) > 0) add('color', 'border-' + k + '-color', s.getPropertyValue('border-' + k + '-color'), e, pseudo);
    if (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) add('color', 'outline-color', s.outlineColor, e, pseudo);
    for (const k of ['top-left', 'top-right', 'bottom-right', 'bottom-left']) for (const v of new Set(s.getPropertyValue('border-' + k + '-radius').split(' '))) if (parseFloat(v) !== 0) add('radius', 'border-' + k + '-radius', v, e, pseudo);
    for (const k of sides) { space('padding-' + k); if (!pseudo) space('margin-' + k); }
    if (/flex|grid/.test(s.display)) { space('row-gap'); space('column-gap'); }
  };
  const walk = (root) => { for (const e of root.querySelectorAll('*')) {
    if (e.matches('stop') || e.checkVisibility()) { look(e, ''); if (!(e instanceof SVGElement)) for (const p of ['::before', '::after']) if (!/^(none|normal)$/.test(getComputedStyle(e, p).content)) look(e, p); }
    if (e.shadowRoot) walk(e.shadowRoot);
  } };
  walk(document);
  return [...rows.values()];
})()`;

/** 적힌 값을 브라우저가 푼 열쇠로. envs 는 테마마다의 변수, 답은 테마마다의 열쇠다. 못 풀면 null. */
const RESOLVE = `(envs, items) => envs.map((env) => {
  const box = document.createElement('div'); document.body.append(box);
  for (const [k, v] of env) box.style.setProperty(k, v);
  const keys = items.map(({ kind, text }) => {
    const probe = document.createElement('div'); box.append(probe);
    if (kind === 'color') {
      if (!text.includes('var(') && !CSS.supports('color', text)) return null;
      probe.style.color = 'rgb(from ' + text + ' r g b / alpha)';
      const m = /^color\\(srgb ([^ )]+) ([^ )]+) ([^ )]+)(?: \\/ ([^ )]+))?\\)$/.exec(getComputedStyle(probe).color);
      if (!m) return null;
      const byte = (v) => Math.min(255, Math.max(0, Math.round((parseFloat(v) || 0) * 255))), alpha = m[4] === undefined ? 1 : Math.round((parseFloat(m[4]) || 0) * 100) / 100;
      return alpha === 0 ? '0,0,0,0' : [byte(m[1]), byte(m[2]), byte(m[3]), alpha].join(',');
    }
    const prop = kind === 'text' ? 'font-size' : 'padding-left';
    probe.style.setProperty(prop, text);
    const v = probe.style.getPropertyValue(prop) && probe.computedStyleMap().get(prop);
    return v instanceof CSSUnitValue ? Math.round(v.value * 100) / 100 + (v.unit === 'percent' ? '%' : v.unit) : null;
  });
  box.remove(); return keys;
})`;

module.exports = { AIM, BEFORE, CALM, CHOOSE, DRAWN, FOCUSED, FRAME, KEEP, PUT_BACK, RECORD, RESOLVE, SEEN, SETTLED, SWAP_CSS };
