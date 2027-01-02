#!/usr/bin/env bun
// design-samples: 제품의 값 파일을 읽어 견본(svg, md)을 만든다. 글에 베낀 값은 낡으므로 늘 값에서 뽑는다. 바깥 꾸러미를 쓰지 않는다.
//   bun tools/design-samples/design-samples.mjs          견본을 다시 만든다
//   bun tools/design-samples/design-samples.mjs --check  견본이 값보다 옛것이면 1 로 끝난다
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stable, valueTables } from './value-tables.mjs';

// ───── 자리: 값 파일이 옮겨 가면 여기만 고친다. 모두 저장소 루트에서 센다 ─────
const WEB = 'packages/web/src';
const SOURCES = {
  // 뼈대의 값과 부품의 모양. 여러 파일이면 차례대로 덮는다
  base: [`${WEB}/themes/base.css`, `${WEB}/components/kit/kit.css`, `${WEB}/app/window/frame.css`, `${WEB}/components/panels/panels.css`, `${WEB}/components/panels/this-computer/this-computer.css`, `${WEB}/menubar/menubar.css`],
  themes: `${WEB}/themes`, // <테마>/tokens.css
  // 함께 쓰는 기호가 먼저. 뒤의 것이 같은 모양이면 하나로 본다
  icons: [`${WEB}/components/kit/Icon.tsx`, `${WEB}/app/window/icons.tsx`, `${WEB}/menubar/MenuBar.tsx`, `${WEB}/components/panels/PanelButton.tsx`, `${WEB}/components/panels/Panels.tsx`, `${WEB}/components/panels/this-computer/ComputerPanel.tsx`],
};
const OUT = 'docs/design/samples';
const ROOT_FROM_HERE = '../..';
const COMMAND = 'bun tools/design-samples/design-samples.mjs';

// ───── 사람이 적는 것: 이름마다 쓰는 자리. 새 기호를 더하면 ICON_USE 에 한 줄 ─────
const THEME_NAMES = { landscape: '풍경', stone: '돌', clock: '시계', tree: '나무' };
const ICON_USE = {
  today: '메뉴 「오늘」', sessions: '메뉴 「대화」', docs: '메뉴 「문서」', settings: '메뉴 맨 아래의 설정',
  find: '찾는 칸', panel: '패널을 켜고 끄는 단추', copy: '복사 단추', shell: '대화가 있는 앱 열기',
  wall: '반복된 오류', again: '반복한 요청', close: '닫기', 'close-2': '패널 닫기', dots: '패널의 차례 바꾸기',
  go: '패널의 이름을 눌러 들어가기', 'go-2': '「이 컴퓨터」 크게 열기', open: '재발 없음',
  run: '작업 중', done: '넣었음', waiting: '입력 필요',
  wait: '「오늘」의 입력 필요', code: '코드 변경 이력 열기', more: '더 보기',
  full: '작은 창의 컨텍스트가 거의 찬 대화',
  globe: '언어를 고르는 곳: 설정의 첫 줄, 메뉴 맨 아래, 첫 연결 화면',
};
// 함께 쓰는 굵기(.kit-icon)와 다른 굵기로 그리는 기호. 굵기는 이 규칙에서 읽는다
const ICON_RULE = { panel: '.panels-button svg', dots: '.panel-move svg', 'close-2': '.panel-close svg', 'go-2': '.mac-sum svg' };
const COLOR_GROUPS = [
  ['바탕과 면', { bg: '창 바탕', face: '면(본문, 읽는 장면)', lift: '떠 있는 것, 이어진 고르기의 고른 칸, 대화 목록의 고른 줄', line: '테두리, 가르는 금' }],
  ['글', { ink: '본문 글', sub: '곁의 글', dim: '가장 흐린 글(눈금, 시각)', 'lead-sub': '그림 위 왼쪽 위의 곁글', 'lead-call': '그림 위 왼쪽 위의 주홍 글', 'call-text': '그림 위의 주홍 글', under: '그림 위 한 줄의 받침' }],
  ['테마색', { brand: '으뜸 단추, 지금, 키보드 테두리, 하나를 고르는 칸의 테두리', 'brand-ink': '테마색 위의 글', 'brand-mark': '기호의 채운 조각' }],
  ['대화', { t1: '대화 1', t2: '대화 2', t3: '대화 3', t4: '대화 4', t5: '대화 5', rest: '기타' }],
  ['상태', { call: '입력 필요, 반복된 오류', 'call-ink': '주홍 위의 글', live: '작업 중' }],
  ['덧칠과 그림자', { hover: '올렸을 때 덧칠', press: '눌렀을 때 덧칠', shadow: '떠 있는 것의 그림자' }],
  ['막대와 칸', { water: '컨텍스트와 한도의 찬 막대', usual: '평소의 선', 'weave-0': '문서의 날 칸(가장 옅음)', 'weave-1': '문서의 날 칸', 'weave-2': '문서의 날 칸', 'weave-3': '문서의 날 칸(가장 많이 사용됨)' }],
];
const ON_COLOR = { 'brand-ink': 'brand', 'call-ink': 'call' }; // 바탕이 아니라 이 색 위에서 대비를 잰다
const TYPE_SAMPLES = {
  big: ['평소의 1.6배', '1.6× usual', 'ふだんの1.6倍', '平时的 1.6 倍'],
  title: ['코드 변경 이력', 'Code change history', 'コードの変更履歴', '代码变更历史'],
  head: ['반복되는 문제', 'Recurring issues', '繰り返し起きる問題', '反复出现的问题'],
  body: ['생성·수정한 파일', 'Files created or edited', '作成・変更したファイル', '新建和修改的文件'],
  small: ['입력 필요 · 작업 중', 'Needs input · Working', '入力が必要・作業中', '需要输入 · 工作中'],
  tick: ['대기 중', 'Idle', '待機中', '空闲'],
};
const TYPE_USE = {
  big: ['--w-big', '화면의 큰 값 하나'], title: ['--w-big', '장면과 대화의 이름'], head: ['--w-mid', '작은 제목'],
  body: ['--w', '본문, 메뉴'], small: ['--w', '곁의 설명, 상태'], tick: ['--w', '눈금, 꼬리표'],
};

// ───── 읽기 ─────
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), ROOT_FROM_HERE);
/** 맥이 파일 열기를 가끔 EPERM 으로 거절한다. 조금 쉬고 다시 한다. */
function patient(run) {
  for (let i = 0; ; i++) {
    try { return run(); } catch (error) {
      if (error.code !== 'EPERM' || i === 5) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * 2 ** i);
    }
  }
}
const read = (path) => patient(() => readFileSync(join(ROOT, path), 'utf8'));
const readOr = (path, other) => { try { return read(path); } catch (error) { if (error.code === 'ENOENT') return other; throw error; } };
const list = (path, options) => patient(() => readdirSync(join(ROOT, path), options));

/** `:is(a, b)` 를 풀고, 부품이 놓인 자리(.kit, .win, .menubar)를 뗀다. */
function selectorsOf(selector) {
  const open = (s) => { const m = s.match(/:is\(([^()]*)\)/); return m ? m[1].split(',').flatMap((one) => open(s.replace(m[0], one.trim()))) : [s]; };
  return selector.split(/,(?![^(]*\))/).flatMap((s) => open(s.trim())).map((s) => s.replace(/^((\[data-theme\]|\.kit|\.win|\.menubar|\.win-head(?= \.win-seg)) )+/, ''));
}
function parseCss(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let flat = '';
  for (let i = 0; i < text.length;) {
    if (text[i] !== '@') { flat += text[i++]; continue; }
    // @media 블록은 건너뛴다(창 너비와 맥 설정에 따라 바뀌는 것)
    let depth = 1;
    let j = text.indexOf('{', i) + 1;
    for (; depth && j < text.length; j++) depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0;
    i = j;
  }
  return [...flat.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selectors: selectorsOf(selector),
    decls: Object.fromEntries(body.split(';').filter((d) => d.includes(':')).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])),
  }));
}
const vars = (decls) => Object.fromEntries(Object.entries(decls).filter(([k]) => k.startsWith('--')));

const baseRules = SOURCES.base.flatMap((path) => parseCss(read(path)));
const baseVars = Object.assign({}, ...baseRules.filter((r) => r.selectors.some((s) => s === ':root' || s === '[data-theme]')).map((r) => vars(r.decls)));

const order = Object.keys(THEME_NAMES);
const themeIds = list(SOURCES.themes, { withFileTypes: true })
  .filter((d) => d.isDirectory() && readOr(`${SOURCES.themes}/${d.name}/tokens.css`, ''))
  .map((d) => d.name)
  .sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
const themes = themeIds.map((id) => {
  const rules = parseCss(read(`${SOURCES.themes}/${id}/tokens.css`));
  const pick = (dark) => Object.assign({}, ...rules.filter((r) => r.selectors.some((s) => s === `[data-theme=${id}]${dark ? '[data-mode=dark]' : ''}`)).map((r) => vars(r.decls)));
  const light = pick(false);
  return { id, name: THEME_NAMES[id] ?? id, light, dark: { ...light, ...pick(true) } };
});
if (!themes.length || !themes.every((t) => t.light['--bg'])) throw new Error('테마의 값을 읽지 못했다. SOURCES.themes 를 확인한다');

/** 표에 적은 것(`이름: <>…</>`)과 홀로 선 것(`const 이름Icon = () => <svg>…`)을 읽는다. 메뉴 막대의 네모와 동그라미는 css 가 채운다. */
function parseIcons(source) {
  const clean = (jsx) => jsx.replace(/<\/?>/g, '').replace(/className="fill"/g, 'class="p"').replace(/<(rect|circle) (?!class)/g, '<$1 class="p" ').replace(/ \/>/g, '/>').trim();
  const rows = [...source.matchAll(/^\s*['"]?([a-z][\w-]*)['"]?:\s*(<>.*?<\/>|<(?:path|rect|circle)[^\n]*?\/>),?\s*$/gm)];
  const alone = [...source.matchAll(/const ([A-Z]\w*?)Icon = \(\): ReactElement => \(?\s*<svg viewBox="0 0 20 20"[^>]*>(.*?)<\/svg>/g)];
  return [...rows.map(([, name, jsx]) => [name, clean(jsx)]), ...alone.map(([, name, jsx]) => [name.toLowerCase(), clean(jsx)])];
}

// ───── 쓰는 곳 ─────
/** 테마의 값을 쓰는 폴더만 읽는다: 제 css 가 있는 폴더와 WITHOUT_CSS. 옛 화면까지 다 열면 시험이 몇십 초 걸린다. */
const WITHOUT_CSS = ['components/frame', 'lib'];
const sources = list(WEB, { recursive: true }).filter((f) => /\.(css|tsx?|js)$/.test(f) && !/__tests__|test-support/.test(f)).sort();
const themed = [...new Set([...sources.filter((f) => f.endsWith('.css')).map(dirname), ...WITHOUT_CSS])];
const code = sources.filter((f) => themed.some((folder) => f.startsWith(`${folder}/`)))
  .map((f) => [f, read(`${WEB}/${f}`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')]);
const shared = code.filter(([f]) => !/^themes\/[^/]+\/pictures\.js$/.test(f));
const called = new Set(shared.flatMap(([f, s]) => [...s.matchAll(f.endsWith('.css') ? /var\(--([\w-]+)/g : /--([a-z][\w-]*)/g)].map((m) => m[1])));
/** 테마의 그림은 이름을 글자로 적어 읽는다: '--sky-0', 'face lift line', 'sky-' + i */
const drawn = Object.fromEntries(themeIds.map((id) => [id, new Set((code.find(([f]) => f === `themes/${id}/pictures.js`)?.[1].match(/'[^'\n]*'/g) ?? []).flatMap((s) => s.slice(1, -1).split(/\s+/)).map((s) => s.replace(/^--/, '')))]));
const named = (names, token) => names.has(token) || [...names].some((n) => n.endsWith('-') && token.startsWith(n)) || (/^t\d$/.test(token) && (names.has('t') || names.has('t1')));
const usedToken = (token, id) => named(called, token) || (id ? named(drawn[id], token) : themeIds.some((t) => named(drawn[t], token)));
const NOWHERE = '쓰는 곳 없음';

const kitCalls = new Set(code.filter(([, s]) => /from '[^']*\/kit\/Icon'/.test(s)).flatMap(([, s]) => [...s.matchAll(/<Icon\b[^>]*?\bname=(?:"([\w-]+)"|\{([^}]*)\})/g)]).flatMap(([, one, more]) => one ?? [...more.matchAll(/'([\w-]+)'/g)].map((m) => m[1])));
const icons = [];
const usedIcon = new Set(kitCalls);
SOURCES.icons.forEach((path, n) => {
  for (const [name, shape] of parseIcons(read(path))) {
    const key = shape.replace(/(?<=\d)L/g, ' ');
    const same = icons.find((i) => i.key === key);
    const own = same?.name ?? (icons.some((i) => i.name === name) ? `${name}-2` : name);
    if (!same) icons.push({ name: own, shape, key });
    if (n > 0) usedIcon.add(own);
  }
});
if (!icons.length) throw new Error('기호를 읽지 못했다. SOURCES.icons 를 확인한다');
const iconUse = (name) => (usedIcon.has(name) ? ICON_USE[name] ?? '쓰는 자리 미정' : NOWHERE);

// ───── 색과 값 ─────
const resolveVar = (value, env) => String(value ?? '').replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (_, n, fallback) => (env[n] !== undefined ? resolveVar(env[n], env) : fallback ?? ''));
function color(value) {
  const v = String(value).trim();
  let m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (m) {
    const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4), 16), a: 1 };
  }
  m = v.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const [r, g, b, a = 1] = m[1].split(',').map(Number);
    return { r, g, b, a };
  }
  if (v === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  m = v.match(/^color-mix\(in oklab,\s*(.+?)\s+([\d.]+)%,\s*transparent\)$/);
  if (m) {
    const c = color(m[1]);
    return c && { ...c, a: c.a * (Number(m[2]) / 100) };
  }
  return null;
}
const hex = (c) => `#${[c.r, c.g, c.b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
const paint = (attr, value) => {
  const c = color(value);
  return !c ? `${attr}="none"` : `${attr}="${hex(c)}"${c.a < 1 ? ` ${attr}-opacity="${+c.a.toFixed(3)}"` : ''}`;
};
const luminance = (c) => [c.r, c.g, c.b].map((n) => n / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
function contrast(a, b) {
  const [x, y] = [color(a), color(b)];
  if (!x || !y || x.a < 1 || y.a < 1) return '—';
  const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p);
  return ((hi + 0.05) / (lo + 0.05)).toFixed(1);
}
const envOf = (theme, mode) => ({ ...baseVars, ...theme[mode] });
const px = (value, env) => Number((resolveVar(value, env).match(/-?[\d.]+(?=px)/) ?? [0])[0]);

// ───── svg ─────
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = baseVars['--font'];
const MONO = baseVars['--mono'];
const MARK = '<!-- design-samples 가 만든다. 손으로 고치지 않는다 -->';
const text = (x, y, value, { size = 13, fill = '#16151d', weight = 500, font = FONT, anchor = 'start' } = {}) =>
  `<text x="${x}" y="${y}" font-family="${esc(font)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" ${paint('fill', fill)}>${esc(value)}</text>`;
const rect = (x, y, w, h, fill, extra = '', r = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" ${paint('fill', fill)}${extra ? ` ${extra}` : ''}/>`;
const svg = (w, h, title, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n${MARK}\n<title>${esc(title)}</title>\n${body.join('\n')}\n</svg>\n`;

const strokeOf = (name) => Object.assign({}, ...baseRules.filter((r) => r.selectors.includes(ICON_RULE[name] ?? '.kit-icon')).map((r) => r.decls))['stroke-width'] ?? 2;
const shapeOf = Object.fromEntries(icons.map((i) => [i.name, i.shape]));
function icon(name, x, y, size, ink, mark) {
  const body = shapeOf[name].replace(/class="p"/g, `${paint('fill', mark ?? ink)} stroke="none"`);
  return `<g transform="translate(${x} ${y}) scale(${size / 20})" fill="none" ${paint('stroke', ink)} stroke-width="${strokeOf(name)}" stroke-linecap="round" stroke-linejoin="round">${body}</g>`;
}

// 색 ─ 테마마다 한 장, 밝음과 어두움을 나란히
const colorNames = (theme) => Object.keys(theme.light).map((k) => k.slice(2));
// 값으로 가른다. 색과 그라데이션만 색 칸이 되고, 수 하나는 표에만 적고, 나머지(모양의 path 같은 것)는 이름만 남긴다
const stopsOf = (value) => {
  const stops = value.split(',').map((s) => s.trim().match(/^([\d.]+) (#[0-9a-f]{6})$/i));
  return stops.length > 1 && stops.every(Boolean) ? stops : null;
};
const kindOf = (value) => (color(value) || stopsOf(value) ? 'paint' : /^-?(\d*\.)?\d+(px|%|m?s)?$/.test(value) ? 'number' : 'other');
const artKind = (theme, name) => kindOf(resolveVar(envOf(theme, 'light')[`--${name}`], envOf(theme, 'light')));
const groupsOf = (theme) => {
  const names = colorNames(theme);
  const known = new Set(COLOR_GROUPS.flatMap(([, uses]) => Object.keys(uses)));
  const groups = COLOR_GROUPS.map(([label, uses]) => [label, Object.entries(uses).filter(([n]) => names.includes(n))]).filter(([, rows]) => rows.length);
  return { groups, art: names.filter((n) => !known.has(n)) };
};
function colorSvg(theme) {
  const { groups, art } = groupsOf(theme);
  const columns = ['light', 'dark'].map((mode, i) => {
    const env = envOf(theme, mode);
    const x = i * 480;
    const ink = env['--ink'];
    const sub = env['--sub'];
    const out = [];
    let y = 40;
    out.push(text(x + 24, y, `${theme.name} · ${mode === 'light' ? '밝음' : '어두움'}`, { size: 18, weight: 750, fill: ink }));
    for (const [label, rows] of groups) {
      y += 36;
      out.push(text(x + 24, y, label, { size: 13, weight: 650, fill: sub }));
      for (const [name, use] of rows) {
        y += 12;
        const value = resolveVar(env[`--${name}`], env);
        if (name === 'shadow') {
          out.push(rect(x + 30, y + 4, 44, 20, env['--lift'], 'filter="url(#drop-' + mode + ')"', 6));
        } else {
          out.push(rect(x + 24, y, 56, 28, value, paint('stroke', env['--line']), 6));
        }
        out.push(text(x + 92, y + 12, `--${name}`, { size: 12, weight: 650, fill: ink, font: MONO }));
        out.push(text(x + 92, y + 27, use, { size: 11, fill: sub }));
        out.push(text(x + 456, y + 12, value.replace(/^.*?(rgba)/, '$1'), { size: 11, fill: ink, font: MONO, anchor: 'end' }));
        const on = env[`--${ON_COLOR[name] ?? 'bg'}`];
        const ratio = name === 'bg' || name === 'shadow' ? '—' : contrast(value, on);
        if (ratio !== '—') out.push(text(x + 456, y + 27, `${ON_COLOR[name] ? `--${ON_COLOR[name]} 위` : '바탕 위'} ${ratio}`, { size: 11, fill: sub, anchor: 'end' }));
        y += 28;
      }
    }
    y += 36;
    out.push(text(x + 24, y, '그림 안에서만', { size: 13, weight: 650, fill: sub }));
    const chips = art.filter((name) => artKind(theme, name) === 'paint');
    chips.forEach((name, n) => {
      const cx = x + 24 + (n % 4) * 112;
      const cy = y + 12 + Math.floor(n / 4) * 48;
      const value = resolveVar(env[`--${name}`], env);
      const stops = stopsOf(value);
      if (stops) {
        const id = `g-${mode}-${name}`;
        const last = Number(stops.at(-1)[1]) || 1;
        out.push(`<linearGradient id="${id}">${stops.map((s) => `<stop offset="${+(s[1] / last).toFixed(3)}" stop-color="${s[2]}"/>`).join('')}</linearGradient><rect x="${cx}" y="${cy}" width="100" height="24" rx="4" fill="url(#${id})"/>`);
      } else {
        out.push(rect(cx, cy, 100, 24, value, paint('stroke', env['--line']), 4));
      }
      out.push(text(cx, cy + 38, `--${name}`, { size: 10, fill: sub, font: MONO }));
    });
    const height = y + 12 + Math.ceil(chips.length / 4) * 48 + 16;
    const shadow = resolveVar(env['--shadow'], env).match(/^0 (\d+)px (\d+)px (rgba\([^)]+\))/);
    const defs = shadow ? `<filter id="drop-${mode}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="${shadow[1] / 3}" stdDeviation="${shadow[2] / 8}" flood-color="${hex(color(shadow[3]))}" flood-opacity="${color(shadow[3]).a}"/></filter>` : '';
    return { out: [defs, ...out], height, bg: env['--bg'] };
  });
  const height = Math.max(...columns.map((c) => c.height));
  return svg(960, height, `${theme.name} 테마의 색`, columns.flatMap((c, i) => [rect(i * 480, 0, 480, height, c.bg), ...c.out]));
}
function colorMd(theme) {
  const { groups, art } = groupsOf(theme);
  const [light, dark] = ['light', 'dark'].map((m) => envOf(theme, m));
  const cell = (env, name) => `\`${resolveVar(env[`--${name}`], env)}\``;
  const ratio = (env, name) => (name === 'bg' || name === 'shadow' ? '—' : contrast(resolveVar(env[`--${name}`], env), env[`--${ON_COLOR[name] ?? 'bg'}`]));
  const lines = [
    `# 색 견본: ${theme.name}`, '', `이 글이 답하는 물음: ${theme.name} 테마의 색 이름마다 지금 값은 무엇인가?`, '', MARK, '',
    `![${theme.name} 테마의 색 조각](color-${theme.id}.svg)`, '',
    '대비는 바탕(`--bg`) 위에서 잰다. `-ink` 는 그 색 위에서 잰다. 비치는 색은 재지 않는다.', '',
    '| 이름 | 밝음 | 대비 | 어두움 | 대비 | 쓰는 자리 |', '|---|---|---|---|---|---|',
  ];
  for (const [, rows] of groups) for (const [name, use] of rows) lines.push(`| \`--${name}\` | ${cell(light, name)} | ${ratio(light, name)} | ${cell(dark, name)} | ${ratio(dark, name)} | ${usedToken(name, theme.id) ? use : NOWHERE} |`);
  lines.push('', '## 그림 안에서만 쓰는 값', '', '이 테마의 `pictures.js` 만 읽는다. 단추와 글에는 쓰지 않는다.', '', '| 이름 | 밝음 | 어두움 |', '|---|---|---|');
  const shown = art.filter((name) => artKind(theme, name) !== 'other');
  for (const name of shown) lines.push(`| \`--${name}\`${usedToken(name, theme.id) ? '' : ` ${NOWHERE}`} | ${cell(light, name)} | ${cell(dark, name)} |`);
  if (shown.length < art.length) lines.push('', '모양을 그리는 값은 여기에 적지 않는다. 이름은 [테마마다 다른 값](names-theme.md)에, 값은 값 파일에 있다.');
  return `${lines.join('\n')}\n`;
}

// 기호 ─ 20칸 격자 위에 크게, 그 옆에 제 크기로
function iconSvg() {
  const theme = themes[0];
  const env = envOf(theme, 'light');
  const [ink, sub, line, bg, mark] = ['ink', 'sub', 'line', 'lift', 'brand-mark'].map((n) => env[`--${n}`]);
  const cols = 4;
  const w = 240;
  const h = 232;
  const body = [rect(0, 0, cols * w, Math.ceil(icons.length / cols) * h, env['--bg'])];
  icons.forEach(({ name }, n) => {
    const x = (n % cols) * w + 8;
    const y = Math.floor(n / cols) * h + 8;
    body.push(rect(x, y, w - 16, h - 16, bg, '', 14));
    const gx = x + 16;
    const gy = y + 16;
    for (let i = 0; i <= 20; i++) {
      body.push(`<path d="M${gx + i * 7} ${gy}v140M${gx} ${gy + i * 7}h140" ${paint('stroke', line)} stroke-width="${i % 10 ? 0.5 : 1.2}"/>`);
    }
    body.push(icon(name, gx, gy, 140, ink));
    body.push(icon(name, x + 176, y + 40, 20, ink), icon(name, x + 176, y + 84, 20, ink, mark));
    body.push(text(x + 186, y + 76, '20px', { size: 10, fill: sub, anchor: 'middle' }), text(x + 186, y + 120, '메뉴', { size: 10, fill: sub, anchor: 'middle' }));
    body.push(text(gx, y + 178, name, { size: 14, weight: 650, fill: ink, font: MONO }));
    body.push(text(gx, y + 198, iconUse(name), { size: 12, fill: sub }));
  });
  return svg(cols * w, Math.ceil(icons.length / cols) * h, '기호 모두', body);
}
const iconMd = () => [
  '# 기호 견본', '', '이 글이 답하는 물음: 지금 있는 기호는 무엇이고 어디에 쓰나?', '', MARK, '',
  '![기호 모두. 20칸 격자 위의 큰 그림과 제 크기](icons.svg)', '',
  '| 이름 | 쓰는 자리 |', '|---|---|',
  ...icons.map(({ name }) => `| \`${name}\` | ${iconUse(name)} |`),
].join('\n') + '\n';

// 글자
const sizes = () => Object.keys(baseVars).filter((k) => k.startsWith('--text-')).map((k) => k.slice(7));
function typeSvg() {
  const env = envOf(themes[0], 'light');
  const [ink, sub, line] = ['ink', 'sub', 'line'].map((n) => env[`--${n}`]);
  const body = [];
  const langs = ['한국어', 'English', '日本語', '中文'];
  let y = 32;
  langs.forEach((l, i) => body.push(text(200 + i * 260, y, l, { size: 12, weight: 650, fill: sub })));
  for (const name of sizes()) {
    const size = px(baseVars[`--text-${name}`], env);
    const weight = resolveVar(baseVars[TYPE_USE[name]?.[0] ?? '--w'], env);
    y += size + 36;
    body.push(`<path d="M24 ${y - size - 22}H1216" ${paint('stroke', line)}/>`);
    body.push(text(24, y - 14, `--text-${name}`, { size: 12, weight: 650, fill: ink, font: MONO }), text(24, y + 3, `${size}px · ${weight}`, { size: 11, fill: sub }));
    (TYPE_SAMPLES[name] ?? ['가나다', 'Abc', 'あいう', '中文']).forEach((s, i) => body.push(text(200 + i * 260, y, s, { size, weight, fill: ink })));
  }
  y += 56;
  body.push(text(24, y, '--mono', { size: 12, weight: 650, fill: ink, font: MONO }), text(200, y, 'no matches found: *.tmp', { size: 13, fill: ink, font: MONO }));
  return svg(1240, y + 24, '글자 크기의 본보기', [rect(0, 0, 1240, y + 24, env['--face']), ...body]);
}
const typeMd = () => {
  const env = envOf(themes[0], 'light');
  return [
    '# 글자 견본', '', '이 글이 답하는 물음: 크기와 굵기마다 지금 값은 무엇인가?', '', MARK, '',
    '![크기마다 네 말의 본보기](type.svg)', '',
    '| 크기 | 값 | 굵기 | 쓰는 자리 |', '|---|---|---|---|',
    ...sizes().map((n) => `| \`--text-${n}\` | ${px(baseVars[`--text-${n}`], env)}px | \`${TYPE_USE[n]?.[0] ?? '--w'}\` ${resolveVar(baseVars[TYPE_USE[n]?.[0] ?? '--w'], env)} | ${TYPE_USE[n]?.[1] ?? '쓰는 자리 미정'} |`),
    '', '| 글꼴 | 값 |', '|---|---|', `| \`--font\` | \`${FONT}\` |`, `| \`--mono\` | \`${MONO}\` |`,
  ].join('\n') + '\n';
};

// 부품 ─ 뼈대의 규칙을 읽어 그린다
const missing = new Set();
function styleOf(classes) {
  const have = new Set(classes);
  const out = {};
  for (const rule of baseRules) {
    for (const selector of rule.selectors) {
      const s = selector.replace(/:(hover|active|disabled|focus-within|focus-visible)/g, '.$1');
      if (/^(\.[\w-]+)+$/.test(s) && s.slice(1).split('.').every((c) => have.has(c))) Object.assign(out, rule.decls);
    }
  }
  return out;
}
/** 디자인에는 있고 제품에는 함께 쓰는 모양이 아직 없는 것. 지어내지 않고 빈자리로 둔다. */
function absent(x, y, w, h, env, label) {
  missing.add(label);
  return rect(x, y, w, h, 'transparent', `${paint('stroke', env['--dim'])} stroke-dasharray="3 4"`, 8) + text(x + w / 2, y + h / 2 + 4, `${label} 없음`, { size: 11, fill: env['--sub'], anchor: 'middle' });
}
const exact = (selector) => Object.assign({}, ...baseRules.filter((r) => r.selectors.includes(selector)).map((r) => r.decls));
const splitTop = (value) => value.split(/,(?![^(]*\))/).map((s) => s.trim());
function box(x, y, w, h, style, env, label, { ink = env['--ink'], anchor = 'middle', size } = {}) {
  const fg = style.color ? resolveVar(style.color, env).replace('currentColor', ink) : ink;
  const radius = px(style['border-radius'], env);
  const out = [];
  let filter = '';
  const lines = [];
  for (const part of style['box-shadow'] ? splitTop(resolveVar(style['box-shadow'], env)) : []) {
    let m = part.match(/^(inset )?0 0 0 ([\d.]+)px (.+)$/);
    if (m) { lines.push({ inset: Boolean(m[1]), width: Number(m[2]), color: m[3] === 'currentColor' ? fg : m[3] }); continue; }
    m = part.match(/^0 (\d+)px (\d+)px (rgba\([^)]+\))/);
    if (m) {
      const c = color(m[3]);
      const id = `d${x}-${y}`;
      out.push(`<filter id="${id}" x="-50%" y="-60%" width="200%" height="240%"><feDropShadow dx="0" dy="${m[1] / 2}" stdDeviation="${m[2] / 4}" flood-color="${hex(c)}" flood-opacity="${c.a}"/></filter>`);
      filter = `filter="url(#${id})"`;
    }
  }
  const background = resolveVar(style.background ?? style['background-color'], env);
  out.push(rect(x, y, w, h, color(background) ? background : 'transparent', filter, radius));
  const overlay = resolveVar(style['background-image'], env).match(/^linear-gradient\((rgba\([^)]+\)|#[0-9a-f]+),/i);
  if (overlay) out.push(rect(x, y, w, h, overlay[1], '', radius));
  for (const l of lines) {
    const d = l.inset ? l.width / 2 : -l.width / 2;
    out.push(rect(x + d, y + d, w - d * 2, h - d * 2, 'transparent', `${paint('stroke', l.color)} stroke-width="${l.width}"`, Math.max(radius - d, 0)));
  }
  const outline = style.outline && resolveVar(style.outline, env).match(/^([\d.]+)px solid (.+)$/);
  if (outline) {
    const gap = px(style['outline-offset'], env) + Number(outline[1]) / 2;
    out.push(rect(x - gap, y - gap, w + gap * 2, h + gap * 2, 'transparent', `${paint('stroke', outline[2])} stroke-width="${outline[1]}"`, radius + gap));
  }
  if (label) {
    const fontSize = size ?? px(resolveVar(style['font-size'] ?? '', env) || baseVars['--text-body'], env);
    const weight = resolveVar(style['font-weight'] ?? 'var(--w)', env);
    out.push(text(anchor === 'middle' ? x + w / 2 : x + 12, y + h / 2 + fontSize * 0.36, label, { size: fontSize, weight, fill: fg, anchor }));
  }
  const scale = style.transform?.match(/scale\(([\d.]+)\)/)?.[1];
  const attrs = [
    scale ? `transform="translate(${x + w / 2} ${y + h / 2}) scale(${scale}) translate(${-x - w / 2} ${-y - h / 2})"` : '',
    style.opacity && style.opacity !== '1' ? `opacity="${style.opacity}"` : '',
  ].filter(Boolean).join(' ');
  return attrs ? `<g ${attrs}>${out.join('')}</g>` : out.join('');
}
const BUTTONS = [['main', '으뜸'], ['plain', '보통'], ['danger', '위험'], ['text', '글']];
const STATES = [['그대로', []], ['올림', ['hover']], ['누름', ['hover', 'active']], ['키보드', ['focus-visible']], ['못 누름', ['disabled']]];
const STATUS = [['svg.waiting', 'waiting', '입력 필요'], ['svg.stuck', 'wall', '반복된 오류'], ['svg.running', 'run', '작업 중'], ['svg.done', 'done', '대기 중']];
function partsColumn(theme, mode, x0) {
  const env = envOf(theme, mode);
  const [ink, sub, dim, line] = ['ink', 'sub', 'dim', 'line'].map((n) => env[`--${n}`]);
  const out = [];
  let y = 36;
  const head = (label, names) => {
    y += 28;
    out.push(text(x0 + 24, y, label, { size: 13, weight: 650, fill: ink }), text(x0 + 576, y, names, { size: 11, fill: sub, font: MONO, anchor: 'end' }));
    y += 16;
  };
  out.push(text(x0 + 24, y, `${theme.name} · ${mode === 'light' ? '밝음' : '어두움'}`, { size: 18, weight: 750, fill: ink }));
  const ctl = px(baseVars['--ctl-h'], env);

  head('단추', '.kit-btn + .main .plain .text');
  BUTTONS.forEach(([, label], i) => out.push(text(x0 + 150 + i * 112, y + 4, label, { size: 11, fill: sub, anchor: 'middle' })));
  y += 16;
  for (const [stateName, extra] of STATES) {
    out.push(text(x0 + 24, y + ctl / 2 + 4, stateName, { size: 12, fill: sub }));
    BUTTONS.forEach(([kind, label], i) => {
      const x = x0 + 100 + i * 112;
      const has = baseRules.some((r) => r.selectors.includes(`.kit-btn.${kind}`));
      if (has) out.push(box(x, y, 100, ctl, styleOf(['kit-btn', kind, ...extra]), env, `${label} 단추`));
      else if (!extra.length) out.push(absent(x, y, 100, ctl, env, `${label} 단추`));
    });
    y += ctl + 14;
  }

  head('이어진 고르기, 꼬리표', '.win-seg');
  const seg = styleOf(['win-seg']);
  const segPad = px(seg.padding, env);
  const segH = px(exact('.win-seg button').height, env);
  out.push(box(x0 + 24, y, segPad * 2 + 3 * 72, segH + segPad * 2, seg, env));
  ['하루', '한 주', '30일'].forEach((label, i) => {
    const style = { ...exact('.win-seg button'), ...(i === 0 ? exact('.win-seg button[aria-pressed=true]') : {}), ...(i === 1 ? exact('.win-seg button:hover') : {}) };
    out.push(box(x0 + 24 + segPad + i * 72, y + segPad, 72, segH, style, env, label));
  });
  ['고름', '올림', '그대로'].forEach((label, i) => out.push(text(x0 + 24 + segPad + i * 72 + 36, y + segH + segPad * 2 + 14, label, { size: 10, fill: sub, anchor: 'middle' })));
  out.push(absent(x0 + 300, y + 4, 100, 28, env, '꼬리표'));
  y += segH + segPad * 2 + 20;

  head('입력칸', '.kit-field');
  [['그대로', []], ['치는 중', ['focus-within']]].forEach(([label, extra], i) => {
    out.push(box(x0 + 24 + i * 280, y, 256, ctl, { ...styleOf(['kit-field', ...extra]), ...(extra.length ? { color: exact('.kit-field input').color } : {}) }, env, label === '치는 중' ? '매출' : '요청, 파일, 코드 찾기', { anchor: 'start', ink: extra.length ? ink : sub, size: 15 }));
    out.push(text(x0 + 24 + i * 280, y + ctl + 14, label, { size: 10, fill: sub }));
  });
  y += ctl + 20;

  head('상태 표시', 'svg + .waiting .stuck .running');
  STATUS.forEach(([kind, mark, label], i) => {
    const fg = resolveVar(exact(kind).color, env);
    const x = x0 + 24 + i * 138;
    if (!fg) { out.push(absent(x, y - 4, 108, 28, env, label)); return; }
    if (shapeOf[mark]) out.push(icon(mark, x, y, 20, fg));
    out.push(text(x + 28, y + 15, label, { size: px(baseVars['--text-small'], env), weight: baseVars['--w-mid'], fill: fg }));
  });
  y += 28;

  head('패널, 카드, 떠 있는 것', '.panel  .kit-card  .panel-menu');
  const panelPad = px(styleOf(['panel']).padding, env);
  // 패널의 바탕은 비치는 재질이라 뒤의 그림에 따라 달라진다. 비치지 않을 때의 면으로 그린다
  const panel = { ...styleOf(['panel']), background: 'var(--face)' };
  out.push(box(x0 + 24, y, 236, 104, panel, env));
  out.push(text(x0 + 24 + panelPad, y + panelPad + 16, '한도', { size: px(baseVars['--text-head'], env), weight: 650, fill: ink }));
  if (shapeOf['close-2']) out.push(icon('close-2', x0 + 24 + 236 - panelPad - 14, y + panelPad + 2, 14, sub));
  out.push(text(x0 + 24 + panelPad, y + panelPad + 40, '지금까지 얼마나 찼는지', { size: px(baseVars['--text-small'], env), fill: sub }));
  out.push(box(x0 + 280, y, 130, 104, styleOf(['kit-card']), env, '카드'));
  out.push(box(x0 + 438, y, 130, 104, styleOf(['panel-menu']), env, '떠 있는 것'));
  y += 124;

  head('모서리', '--radius-*');
  Object.keys(baseVars).filter((k) => k.startsWith('--radius-')).forEach((k, i) => {
    const x = x0 + 24 + i * 110;
    out.push(rect(x, y, 84, 56, env['--lift'], `${paint('stroke', dim)} stroke-width="1"`, px(baseVars[k], env)));
    out.push(text(x, y + 72, k.slice(9), { size: 11, fill: ink, font: MONO }), text(x, y + 86, baseVars[k], { size: 11, fill: sub }));
  });
  y += 96;

  head('간격 눈금', '--space-*');
  Object.keys(baseVars).filter((k) => k.startsWith('--space-')).forEach((k) => {
    out.push(text(x0 + 24, y + 11, k, { size: 11, fill: ink, font: MONO }), rect(x0 + 120, y, px(baseVars[k], env), 14, env['--brand'], paint('stroke', line)), text(x0 + 182, y + 11, baseVars[k], { size: 11, fill: sub }));
    y += 22;
  });
  return { out, height: y + 16, bg: env['--bg'] };
}
function partsSvg(theme) {
  const columns = ['light', 'dark'].map((mode, i) => partsColumn(theme, mode, i * 600));
  const height = Math.max(...columns.map((c) => c.height));
  return svg(1200, height, `${theme.name} 테마의 부품`, columns.flatMap((c, i) => [rect(i * 600, 0, 600, height, c.bg), ...c.out]));
}
const partsMd = () => [
  '# 부품 견본', '', '이 글이 답하는 물음: 단추, 칸, 패널은 상태마다 어떻게 보이고 크기의 값은 얼마인가?', '', MARK, '',
  '부품의 모양은 모든 테마가 같고 색만 다르다. 점선은 디자인에는 있고 제품에는 함께 쓰는 모양이 아직 없는 것이다.', '',
  ...themes.flatMap((t) => [`## ${t.name}`, '', `![${t.name} 테마의 단추, 칸, 상태, 패널, 모서리, 간격](parts-${t.id}.svg)`, '']),
  '## 크기와 움직임의 값', '', '| 이름 | 값 |', '|---|---|',
  ...Object.entries(baseVars).filter(([k]) => !k.startsWith('--text-') && !['--font', '--mono'].includes(k)).map(([k, v]) => `| \`${k}\`${usedToken(k.slice(2)) ? '' : ` ${NOWHERE}`} | \`${v}\` |`),
].join('\n') + '\n';

// 한눈에
function overviewSvg() {
  const env = envOf(themes[0], 'light');
  const [ink, sub, line] = ['ink', 'sub', 'line'].map((n) => env[`--${n}`]);
  const body = [];
  let y = 40;
  [[24, '테마'], [140, '메인 색  --brand'], [420, '바탕  --bg'], [700, '대화의 다섯 색  --t1 ~ --t5']].forEach(([x, label]) => body.push(text(x, y, label, { size: 13, weight: 650, fill: ink })));
  y += 16;
  for (const theme of themes) {
    body.push(`<path d="M24 ${y}H1176" ${paint('stroke', line)}/>`);
    body.push(text(24, y + 52, theme.name, { size: 18, weight: 750, fill: ink }));
    ['light', 'dark'].forEach((mode, i) => {
      const e = envOf(theme, mode);
      const label = mode === 'light' ? '밝음' : '어두움';
      [['brand', 140 + i * 128], ['bg', 420 + i * 128]].forEach(([name, x]) => {
        body.push(rect(x, y + 14, 112, 52, e[`--${name}`], paint('stroke', line), 10));
        body.push(text(x, y + 82, `${label} ${e[`--${name}`]}`, { size: 11, fill: sub, font: MONO }));
      });
      const x = 700 + i * 244;
      body.push(rect(x, y + 14, 232, 52, e['--bg'], paint('stroke', line), 10));
      [1, 2, 3, 4, 5].forEach((n) => body.push(rect(x + 10 + (n - 1) * 44, y + 22, 36, 36, e[`--t${n}`], '', 8)));
      body.push(text(x, y + 82, label, { size: 11, fill: sub }));
    });
    y += 98;
  }
  body.push(`<path d="M24 ${y}H1176" ${paint('stroke', line)}/>`);
  y += 34;
  body.push(text(24, y, '글꼴', { size: 13, weight: 650, fill: ink }), text(140, y + 2, '가나다 ABC 123 あいう 中文', { size: 24, weight: 750, fill: ink }), text(520, y, `--font: ${FONT}`, { size: 11, fill: sub, font: MONO }));
  y += 34;
  body.push(text(140, y, 'no matches found: *.tmp', { size: 13, fill: ink, font: MONO }), text(520, y, `--mono: ${MONO}`, { size: 11, fill: sub, font: MONO }));
  y += 40;
  body.push(text(24, y + 24, '기호', { size: 13, weight: 650, fill: ink }));
  ['today', 'sessions', 'docs', 'find', 'again', 'wall', 'waiting', 'run', 'settings'].filter((n) => shapeOf[n]).forEach((n, i) => {
    const x = 140 + i * 112;
    body.push(icon(n, x, y, 40, ink, env['--brand-mark']), text(x + 20, y + 58, n, { size: 11, fill: sub, font: MONO, anchor: 'middle' }));
  });
  y += 80;
  return svg(1200, y, '한눈에 보는 색, 글꼴, 기호', [rect(0, 0, 1200, y, env['--face']), ...body]);
}

const more = valueTables({ WEB, MONO, DESKTOP_MAIN: 'packages/desktop/src/main/main.js', appFiles: code.map(([file]) => file), artKind, usedToken, NOWHERE, LOCALE: 'packages/web/locales/ko/ui.json', read, list, MARK, FONT, baseVars, themes, envOf, px, color, paint, resolveVar, text, rect, svg, box, icon, styleOf, exact });

const indexMd = () => [
  '# 견본', '', '이 글이 답하는 물음: 색, 기호, 글자, 부품을 눈으로 보려면 어디를 여나?', '', MARK, '',
  '| 보고 싶은 것 | 견본 |', '|---|---|',
  ...themes.map((t) => `| ${t.name} 테마의 색 | [color-${t.id}.md](color-${t.id}.md) |`),
  '| 기호 | [icons.md](icons.md) |', '| 글자 | [type.md](type.md) |', '| 단추, 칸, 패널, 모서리, 간격 | [parts.md](parts.md) |', '| 한 장에 모은 것 | [overview.svg](overview.svg) |',
  ...more.index.map(([label, name]) => `| ${label} | [${name}](${name}) |`),
  '', '## 읽은 값 파일', '', ...[...SOURCES.base, ...themes.map((t) => `${SOURCES.themes}/${t.id}/tokens.css`), ...SOURCES.icons].map((p) => `- \`${p}\``),
  '', '값 이름이 없는 것(선, 커서, 상태 같은 것)은 지금의 앱이 쓰는 css 와 코드를 모두 읽어 센다.',
  '', '## 다시 만들기', '', '```bash', COMMAND, `${COMMAND} --check`, '```', '',
  '값이나 css 를 고치면 첫 줄로 다시 만든다. 둘째 줄은 값이 새로 생기거나 바뀌거나 없어졌는데 견본이 그대로면 0 이 아닌 값으로 끝난다. 쓰인 수와 파일 목록은 견주지 않는다.',
].join('\n') + '\n';

// ───── 내기 ─────
const files = new Map([
  ['README.md', indexMd()], ['overview.svg', overviewSvg()], ['icons.svg', iconSvg()], ['icons.md', iconMd()],
  ['type.svg', typeSvg()], ['type.md', typeMd()], ['parts.md', partsMd()],
  ...themes.flatMap((t) => [[`color-${t.id}.svg`, colorSvg(t)], [`color-${t.id}.md`, colorMd(t)], [`parts-${t.id}.svg`, partsSvg(t)]]),
  ...more.files,
]);
const dir = join(ROOT, OUT);
const existing = () => { try { return list(OUT).filter((f) => /\.(svg|md)$/.test(f)); } catch (error) { if (error.code === 'ENOENT') return []; throw error; } };
const unnamed = icons.map((i) => i.name).filter((n) => !ICON_USE[n]);

/** 처음 달라진 줄. 어느 값이 바뀌었는지 여기서 보인다. */
function firstChange(saved, now) {
  const [a, b] = [stable(saved).split('\n'), stable(now).split('\n')];
  const n = b.findIndex((line, i) => line !== a[i]);
  return `${n < 0 ? b.length + 1 : n + 1}째 줄`;
}
/** 견본과 지금 값이 어긋난 것. 없으면 빈 목록. 시험도 이것을 부른다. */
export function check() {
  return [
    ...[...files].flatMap(([name, body]) => {
      const saved = readOr(`${OUT}/${name}`, null);
      return stable(saved ?? undefined) === stable(body) ? [] : [saved === null ? `없음: ${OUT}/${name}` : `값과 다름: ${OUT}/${name} ${firstChange(saved, body)}`];
    }),
    ...existing().filter((name) => !files.has(name)).map((name) => `남은 옛 견본: ${OUT}/${name}`),
    ...unnamed.map((name) => `쓰는 자리가 없는 기호: ${name} (도구의 ICON_USE 에 적는다)`),
  ];
}

function make() {
  mkdirSync(dir, { recursive: true });
  for (const name of existing()) if (!files.has(name) && read(`${OUT}/${name}`).includes(MARK)) rmSync(join(dir, name));
  for (const [name, body] of files) patient(() => writeFileSync(join(dir, name), body));
  console.log(`견본 ${files.size}개를 ${OUT} 에 만들었다. 테마 ${themes.length}, 기호 ${icons.length}.`);
  if (missing.size) console.warn(`제품에 함께 쓰는 모양이 없어 점선으로 둔 것: ${[...missing].join(', ')}`);
  if (unnamed.length) console.warn(`쓰는 자리가 없는 기호: ${unnamed.join(' ')} (도구의 ICON_USE 에 적는다)`);
}

if (import.meta.main) {
  if (process.argv.includes('--check')) {
    const problems = check();
    if (problems.length) {
      console.error(`${problems.join('\n')}\n견본이 옛것이다(${problems.length}건). ${COMMAND} 로 다시 만든다.`);
      process.exit(1);
    }
    console.log(`견본 ${files.size}개가 값과 같다.`);
  } else make();
}
