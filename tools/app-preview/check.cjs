/**
 * check.cjs — 기준 값에 없는 색, 모서리, 간격, 글자 크기를 찾는 규칙. 창도 파일도 건드리지 않는다.
 *
 * 찾은 것 하나는 { kind, text, file, line, prop }. 글로 적힌 값이 같은 값인지는 브라우저가 풀어 준 열쇠(key)로 견준다.
 * 색의 열쇠는 "r,g,b,a", 길이의 열쇠는 "13px" 이다.
 */

const KINDS = { color: '색', radius: '모서리', space: '간격', text: '글자 크기' };
const SPACE = /^(margin|padding)(-(top|right|bottom|left|inline|block)(-(start|end))?)?$|^((row|column|grid|grid-row|grid-column)-)?gap$/;
const kindOfProp = (p) => (/^border(-\w+)*-radius$/.test(p) ? 'radius' : SPACE.test(p) ? 'space' : p === 'font-size' || p === 'font' ? 'text' : null);
const PAINTS = /^(color|background(-color|-image)?|border(-\w+)*|outline(-color)?|fill|stroke|stop-color|flood-color|lighting-color|(box|text)-shadow|caret-color|accent-color|text-decoration(-color)?|text-emphasis(-color)?|column-rule(-color)?|scrollbar-color|filter|backdrop-filter|mask(-image)?|-webkit-text-(fill|stroke)(-color)?|-webkit-tap-highlight-color)$/;
const LENGTH = /(?<![\w#.-])-?(?:\d+\.?\d*|\.\d+)(?:px|rem|em|%|vw|vh|vmin|vmax|dvh|svh|lvh|cqw|cqh|ch|ex|lh|pt)(?![\w%])/gi;
const NOT_COLOR = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer', 'currentcolor', 'none', 'auto', 'normal']);
const COLOR_CALL = /^(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)$/i;

const closing = (text, at) => { let d = 0; for (let i = at; i < text.length; i++) { if (text[i] === '(') d++; if (text[i] === ')' && --d === 0) return i; } return text.length - 1; };
const lineAt = (text, at) => { let n = 1; for (let i = 0; i < at; i++) if (text.charCodeAt(i) === 10) n++; return n; };

/** 값 하나에 적힌 색. 낱말은 색 이름인지 여기서 모르므로 word 로 표시해 브라우저에 묻는다. */
function colorsIn(value) {
  const out = []; const text = value.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  const re = /#[0-9a-f]{3,8}\b|(--)?-?[a-z][\w-]*/gi;
  for (let m; (m = re.exec(text));) {
    if (m[0][0] === '#') { out.push({ text: m[0] }); continue; }
    if (text[re.lastIndex] === '(') {
      const end = closing(text, re.lastIndex);
      if (COLOR_CALL.test(m[0])) { out.push({ text: text.slice(m.index, end + 1) }); re.lastIndex = end + 1; }
      else if (/^url$/i.test(m[0])) re.lastIndex = end + 1;
      else if (/^(var|env)$/i.test(m[0])) {
        // 앞의 이름은 건너뛰고, 쉼표 뒤의 대신 쓸 값은 본다.
        const comma = text.indexOf(',', re.lastIndex); re.lastIndex = comma > 0 && comma < end ? comma : end + 1;
      }
      continue;
    }
    if (m[1] || /[\d.%#]/.test(text[m.index - 1] ?? '') || NOT_COLOR.has(m[0].toLowerCase())) continue;
    out.push({ text: m[0], word: true });
  }
  return out;
}

/** 길이는 부호를 떼고 센다. 셈 안의 %는 모자란 만큼을 채우는 쓰임이라 뺀다. */
function lengthsIn(prop, value) {
  const inCalc = (at) => /(calc|min|max|clamp)\([^()]*(\([^()]*\)[^()]*)*$/i.test(value.slice(0, at));
  const all = [...value.matchAll(LENGTH)].filter((m) => !(m[0].endsWith('%') && inCalc(m.index))).map((m) => m[0].replace(/^-/, '').toLowerCase());
  if (prop === 'font') return all.slice(0, 1);
  if (prop === 'font-size') return all.concat(value.match(/\b(xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)\b/g) ?? []);
  const zero = value.split(/[\s/]+/).filter((p) => p === '0');
  return zero.length ? [...new Set(['0', ...all])] : all;
}

/** 규칙 안의 선언을 줄과 함께. 안에 넣은 규칙도 읽는다. */
function scanCss(raw, file, from = 1) {
  const text = raw.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const out = []; const scopes = []; let start = 0; let quote = ''; let depth = 0;
  const take = (end) => {
    const m = /^\s*(--[\w-]+|-?[a-z][a-z-]*)\s*:\s*([\s\S]*?)\s*(!important\s*)?$/i.exec(text.slice(start, end));
    if (m && scopes.length && m[2]) out.push({ prop: m[1].startsWith('--') ? m[1] : m[1].toLowerCase(), value: m[2], file, line: from - 1 + lineAt(text, start + text.slice(start, end).search(/\S/)), scope: scopes.join(' ') });
    start = end + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === '\\') i++; else if (ch === quote || ch === '\n') quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (depth) continue;
    else if (ch === '{') { scopes.push(text.slice(start, i).trim().replace(/\s+/g, ' ')); start = i + 1; }
    else if (ch === '}') { take(i); scopes.pop(); }
    else if (ch === ';') take(i);
  }
  return out;
}

const varsIn = (value) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);

/** known 은 값 파일의 변수 이름. 그 밖의 변수에 담긴 길이는 무엇에 쓰였는지 따라가 적힌 줄에서 센다. */
function findInCss(decls, known) {
  const out = []; const uses = new Map();
  const use = (value, kind) => { for (const n of varsIn(value)) if (!known.has(n)) { if (!uses.has(n)) uses.set(n, new Set()); uses.get(n).add(kind); } };
  const lengths = (d, kind) => { for (const text of lengthsIn(d.prop, d.value)) out.push({ kind, text, file: d.file, line: d.line, prop: d.prop }); use(d.value, kind); };
  const own = decls.filter((d) => d.prop.startsWith('--') && !known.has(d.prop));
  for (const d of decls) {
    if (d.prop.startsWith('--') ? !known.has(d.prop) : PAINTS.test(d.prop)) for (const c of colorsIn(d.value)) out.push({ kind: 'color', ...c, file: d.file, line: d.line, prop: d.prop });
    const kind = kindOfProp(d.prop);
    if (kind) lengths(d, kind);
  }
  const done = new Set();
  for (let more = true; more;) {
    more = false;
    for (const d of own) for (const kind of uses.get(d.prop) ?? []) {
      const id = `${d.file}:${d.line}:${d.prop}:${d.scope}:${kind}`;
      if (!done.has(id)) { done.add(id); more = true; lengths(d, kind); }
    }
  }
  const order = new Map(decls.map((d, i) => [`${d.file}:${d.line}:${d.prop}`, i]));
  return out.sort((a, b) => order.get(`${a.file}:${a.line}:${a.prop}`) - order.get(`${b.file}:${b.line}:${b.prop}`));
}

/** 주석은 빈칸으로 바꾸고, 어디가 따옴표 안인지 함께 준다. */
function strings(raw) {
  let text = ''; const inside = []; let quote = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === '\\') { text += ch + (raw[i + 1] ?? ''); inside.push(true, true); i++; continue; }
      if (ch === quote || (ch === '\n' && quote !== '`')) quote = '';
      text += ch; inside.push(quote !== ''); continue;
    }
    const close = raw.startsWith('//', i) ? '\n' : raw.startsWith('/*', i) ? '*/' : raw.startsWith('<!--', i) ? '-->' : null;
    if (close && !(close === '\n' && raw[i - 1] === ':')) {
      const end = raw.indexOf(close, i + 2); const stop = end < 0 ? raw.length : close === '\n' ? end : end + close.length;
      for (; i < stop; i++) { text += raw[i] === '\n' ? '\n' : ' '; inside.push(false); }
      i--; continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    text += ch; inside.push(false);
  }
  return { text, inside };
}

/** js 와 html 에 적힌 색. html 의 style 칸과 style 속성은 CSS 로 읽는다. */
function findInCode(raw, file, known = new Set()) {
  const out = []; let code = raw;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  if (/\.(html|svg)$/i.test(file)) {
    const css = [];
    code = code.replace(/<!--[\s\S]*?-->/g, blank)
      .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (all, open, body, _c, at) => { css.push(...scanCss(body, file, lineAt(raw, at + open.length))); return blank(all); })
      .replace(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi, (all, _q, a, b, at) => { css.push(...scanCss(`x{${a ?? b}}`, file, lineAt(raw, at + 1))); return blank(all); })
      .replace(/\b(href|id|for)\s*=\s*("[^"]*"|'[^']*')/gi, blank);
    out.push(...findInCss(css, known));
  }
  const { text, inside } = strings(code);
  for (const m of text.matchAll(/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^()"'`$+]*\)/gi)) {
    if (!inside[m.index]) continue;
    const before = text[m.index - 1]; const after = text.slice(m.index + m[0].length);
    // 글 속의 번호(#298)는 색이 아니다.
    if (m[0][0] === '#' && (!/^(["'`,;)]|\s+[\d.]|\s*$)/.test(after) || !/["'`\s,(:]/.test(before) || (/^#\d+$/.test(m[0]) && m[0].length < 7 && /\s/.test(before)))) continue;
    out.push({ kind: 'color', text: m[0], file, line: lineAt(text, m.index), prop: '글' });
  }
  return out;
}

const kindOfValue = (name, value) => {
  if (/^--(color|colour|c)-/.test(name)) return 'color';
  if (/(^|-)(radius|radii|corner|round)(-|$)/.test(name)) return 'radius';
  if (/(^|-)(space|gap|pad|padding|margin)(-|$)/.test(name)) return 'space';
  if (/^--(text|font|type|size)-/.test(name) && /^(calc|clamp|[\d.])/.test(value)) return 'text';
  return colorsIn(value).some((c) => !c.word) ? 'color' : null;
};

function readValues(raw) {
  const decls = scanCss(raw, 'values').filter((d) => d.prop.startsWith('--'));
  const words = (text) => text.match(/[\w-]+\([^()]*\)|\S+/g) ?? [];
  const allowed = [];
  for (const m of raw.matchAll(/\/\*\s*check-allow\s+(\S+)\s+([\s\S]*?)\s*\*\//g)) {
    if (!KINDS[m[1]]) throw new Error(`값 파일의 check-allow 는 ${Object.keys(KINDS).join(', ')} 만 안다: ${m[1]}`);
    for (const text of words(m[2])) allowed.push({ kind: m[1], text });
  }
  const pictures = [...raw.matchAll(/\/\*\s*check-pictures\s+([\s\S]*?)\s*\*\//g)].flatMap((m) => words(m[1]));
  return { allowed, pictures, values: decls.map((d) => ({ name: d.prop, value: d.value, scope: d.scope, kind: kindOfValue(d.prop, d.value) })) };
}

const reaches = (from, scope) => /^(:root|html|:host)$/.test(from) || scope.startsWith(from);

/** 테마와 밝기마다의 변수 한 벌. 앞이 같은 자리(:root, [data-theme=a])의 것을 물려받는다. */
function envsOf(values, own = []) {
  const scopes = [...new Set(values.map((v) => v.scope))];
  return scopes.map((scope) => ({ scope, vars: [...new Map([...own.map((d) => [d.prop, d.value]), ...values.filter((v) => reaches(v.scope, scope)).map((v) => [v.name, v.value])])] }));
}

const light = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
function oklab(key) {
  const [r, g, b, a] = key.split(',').map(Number); const [R, G, B] = [light(r), light(g), light(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, a * 0.5];
}

/** base 는 { name, key }[]. 길이는 단위가 같은 것끼리만 견준다. */
function nearest(kind, key, base) {
  if (!key) return null;
  let best = null; let least = Infinity;
  const unit = (k) => k.replace(/[\d.-]/g, '');
  const mine = kind === 'color' ? oklab(key) : null;
  for (const b of base) {
    if (!b.key || (kind !== 'color' && unit(b.key) !== unit(key))) continue;
    const far = mine ? Math.hypot(...oklab(b.key).map((v, i) => v - mine[i])) : Math.abs(parseFloat(b.key) - parseFloat(key));
    if (far < least) { least = far; best = b; }
  }
  return best;
}

const hex = (key) => { const [r, g, b, a] = key.split(',').map(Number); const h = `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`; return a === 1 ? h : a === 0 ? 'transparent' : `${h} ${Math.round(a * 100)}%`; };
const show = (kind, key) => (key && kind === 'color' ? hex(key) : key);

/**
 * rows: { kind, key, text, picture, written: [{file,line,prop}], drawn: [{where, source}] }[]
 * mixed: 캔버스에 칠한 색 가운데 기준에도 글에도 없는 것 { key, at }[]
 */
function report({ rows, base, mixed, typed, where, all }) {
  const few = all ? Infinity : 3; const total = {};
  const art = rows.filter((r) => r.picture).length;
  const out = [`틀 ${rows.length - art}, 그림 ${art} (기준에 없는 값. 그림은 pictures.js 에만 적힌 색)`];
  for (const [kind, picture] of [...Object.keys(KINDS).map((k) => [k, false]), ['color', true]]) {
    const mine = rows.filter((r) => r.kind === kind && !!r.picture === picture).sort((a, b) => b.written.length + b.drawn.length - a.written.length - a.drawn.length);
    total[kind] = (total[kind] ?? 0) + mine.length;
    if (!mine.length) continue;
    out.push(`\n${picture ? '그림의 ' : ''}${KINDS[kind]} ${mine.length}가지`);
    for (const r of mine) {
      const near = nearest(kind, r.key, base[kind]);
      const name = show(kind, r.key) ?? r.text;
      out.push(`  ${name}${r.text !== name && r.text.length < 60 ? ` (${r.text})` : ''} → ${near ? `${near.name} ${show(kind, near.key)}` : '가까운 값 없음'}`);
      const places = [...new Set(r.written.map((w) => `${w.file}:${w.line} ${w.prop}`))];
      for (const p of places.slice(0, few)) out.push(`      ${p}`);
      if (places.length > few) out.push(`      그 밖에 적힌 곳 ${places.length - few}`);
      if (!r.written.length || all) {
        for (const d of r.drawn.slice(0, few)) out.push(`      그려짐 ${d.where}${d.source ? ` ← ${d.source}` : ''}`);
        if (r.drawn.length > few) out.push(`      그 밖에 그려진 곳 ${r.drawn.length - few}`);
      }
    }
  }
  const sum = Object.values(total).reduce((a, b) => a + b, 0);
  out.push(`\n기준에 없는 값 ${sum}${sum ? `: ${Object.entries(total).map(([k, n]) => `${KINDS[k]} ${n}`).join(', ')}` : ''}`);
  out.push(where);
  const notes = [];
  if (typed) notes.push(`기준과 같은 값이지만 변수를 쓰지 않고 적은 곳 ${typed}`);
  if (mixed.length) {
    const lines = new Map(); for (const m of mixed) lines.set(m.at, (lines.get(m.at) ?? 0) + 1);
    const top = [...lines].sort((a, b) => b[1] - a[1]);
    notes.push(`캔버스에서 섞거나 셈해 칠한 색 ${mixed.length}가지: ${top.slice(0, all ? Infinity : 5).map(([at, n]) => `${at} (${n})`).join(', ')}${!all && top.length > 5 ? ` 그 밖에 ${top.length - 5}줄` : ''}`);
  }
  if (notes.length) out.push('틀린 것으로 치지 않은 것', ...notes.map((n) => `  ${n}`));
  return { text: out.join('\n').trim(), sum };
}

/** 값 하나가 그대로 쓰이는 자리. 다른 변수를 섞은 값은 자리마다 다르게 풀린다. */
const spotsOf = (envs, { scope, name, value }) => envs.flatMap((e, i) => (reaches(scope, e.scope) && e.vars.some(([k, v]) => k === name && v === value) ? [i] : []));

module.exports = { KINDS, colorsIn, envsOf, findInCode, findInCss, nearest, readValues, report, scanCss, spotsOf };
