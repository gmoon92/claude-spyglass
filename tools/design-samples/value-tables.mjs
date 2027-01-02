// value-tables: 값 이름이 없거나 css 곳곳에 흩어진 값을 세어 표로 만든다. design-samples.mjs 가 부른다.
// 여기서는 값을 정하지 않는다. 지금 쓰이는 것을 읽어 보일 뿐이다.

/** 지금의 앱이 쓰는 폴더. 옛 화면(assets/css)은 세지 않는다. */
const AREAS = ['app', 'components', 'features', 'menubar', 'themes'];

/** 쓰인 수와 쓰는 곳. css 를 고칠 때마다 달라지므로 --check 는 이 사이를 견주지 않는다. */
const loose = (value) => `<!--n-->${value}<!--/n-->`;
export const stable = (body) => body?.replace(/<!--n-->[\s\S]*?<!--\/n-->/g, '');

const collator = new Intl.Collator('en', { numeric: true });
const sorted = (values) => [...values].sort(collator.compare);
const cell = (value) => String(value).replace(/\|/g, '\\|');
const code = (value) => `\`${cell(value)}\``;
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${'---|'.repeat(head.length)}`, ...rows.map((r) => `| ${r.join(' | ')} |`)];
const uniq = (values) => sorted(new Set(values));
const shortFile = (f) => f.replace(/^components\/panels\//, 'panels/').replace(/^(components|features)\//, '');
const where = (hits) => loose(uniq(hits.map((h) => shortFile(h.file))).join(', '));

/** @media 안까지 읽는다. 규칙마다 파일, 조건, 고른 것, 선언. */
function parse(css, file) {
  const rules = [];
  const walk = (text, media) => {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) return;
      const head = text.slice(i, open).replace(/^[\s\S]*;/, '').trim();
      let depth = 1;
      let j = open + 1;
      for (; depth && j < text.length; j++) depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0;
      const body = text.slice(open + 1, j - 1);
      if (/^@(media|container|supports|layer)/.test(head)) walk(body, head);
      else if (!head.startsWith('@')) {
        rules.push({
          file, media,
          selectors: head.split(/,(?![^(]*\))/).map((s) => s.trim()),
          decls: body.split(';').filter((d) => d.includes(':')).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim().replace(/\s+/g, ' ')]),
        });
      }
      i = j;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), '');
  return rules;
}

export function valueTables(ctx) {
  const { WEB, DESKTOP_MAIN, appFiles, artKind, usedToken, NOWHERE, LOCALE, read, list, MARK, FONT, baseVars, themes, envOf, px, color, paint, resolveVar, text, rect, svg, box, icon, styleOf, exact } = ctx;

  const inAreas = (pattern) => AREAS.flatMap((area) => list(`${WEB}/${area}`, { recursive: true }).filter((f) => pattern.test(f) && !/__tests__|test-support/.test(f)).map((f) => `${area}/${f}`)).sort();
  const rules = inAreas(/\.css$/).flatMap((file) => parse(read(`${WEB}/${file}`), file));
  const decls = rules.flatMap((r) => r.decls.map(([prop, value]) => ({ ...r, prop, value })));
  /** 코드는 지금의 앱 폴더(제 css 가 있는 폴더와 lib)만 읽는다. 옛 화면의 코드는 세지 않는다. */
  const scripts = appFiles.filter((f) => /\.(tsx?|js)$/.test(f)).map((file) => [file, read(`${WEB}/${file}`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')]);

  const pick = (pattern) => decls.filter((d) => pattern.test(d.prop));
  const groupBy = (items, key) => items.reduce((map, item) => map.set(key(item), [...(map.get(key(item)) ?? []), item]), new Map());
  /** 값마다 한 줄: 값, 쓰는 속성, 수, 파일 */
  const byValue = (hits) => { const groups = groupBy(hits, (h) => h.value); return sorted(groups.keys()).map((v) => [code(v), uniq(groups.get(v).map((h) => h.prop)).join(', '), loose(groups.get(v).length), where(groups.get(v))]); };
  const VALUE_HEAD = ['값', '속성', '수', '파일'];
  const doc = (title, question, intro, ...sections) => [`# ${title}`, '', `이 글이 답하는 물음: ${question}`, '', MARK, '', ...intro, '', ...sections.flatMap(([head, lines]) => [`## ${head}`, '', ...lines, '']), '지금의 앱이 쓰는 css 만 센다(`app`, `components`, `features`, `menubar`, `themes`). 수와 파일은 다시 만들 때 새로 센다.'].join('\n') + '\n';

  const light = envOf(themes[0], 'light');
  const [ink, sub, line, face] = ['ink', 'sub', 'line', 'face'].map((n) => light[`--${n}`]);

  // ───── 간격과 모서리 ─────
  const tokens = (prefix) => Object.keys(baseVars).filter((k) => k.startsWith(prefix));
  const uses = (token, pattern) => pick(pattern).filter((d) => d.value.includes(`var(${token})`));
  const spaceRows = tokens('--space-').map((t) => [code(t), code(baseVars[t]), loose(uses(t, /^padding/).length), loose(uses(t, /^margin/).length), loose(uses(t, /gap$/).length)]);
  const literalPx = (pattern) => byValue(pick(pattern).filter((d) => /(?<![\w-])-?(?!0px)[\d.]+px/.test(d.value.replace(/var\([^)]*\)/g, ''))));
  const radiusHits = pick(/radius$/);
  const radiusRows = tokens('--radius-').map((t) => { const hit = uses(t, /radius$/); return [code(t), code(baseVars[t]), loose(hit.length), loose(uniq(hit.flatMap((h) => h.selectors)).slice(0, 5).map(code).join(' '))]; });
  const spacingMd = () => doc('간격과 모서리', '어느 간격과 모서리를 어디에 쓰고 있나?', ['간격과 모서리는 값 이름이 있다. 눈으로 보는 견본은 [부품 견본](parts.md)에 있다.'],
    ['간격', table(['이름', '값', '안쪽(padding)', '바깥(margin)', '사이(gap)'], spaceRows)],
    ['모서리', table(['이름', '값', '수', '쓰는 곳의 보기'], radiusRows)],
    ['이름을 쓰지 않은 모서리', table(VALUE_HEAD, byValue(radiusHits.filter((d) => !d.value.includes('var(--radius-'))))],
    ['이름을 쓰지 않은 간격(흩어져 있다)', table(VALUE_HEAD, literalPx(/^(padding|margin|gap|row-gap|column-gap)/))]);

  // ───── 선 ─────
  const lineHits = pick(/^(border(-(top|right|bottom|left|inline-start|inline-end|block-start|block-end))?(-width)?|outline|outline-offset)$/).filter((d) => !/^(0|none)$/.test(d.value));
  const strokeHits = pick(/^stroke-width$/);
  const canvas = scripts.flatMap(([file, s]) => [...s.matchAll(/\blineWidth\s*[=:]\s*([^;,\n}]+)/g)].map((m) => ({ file, value: m[1].trim() })));
  const canvasRows = [...groupBy(canvas, (c) => c.file)].map(([file, hits]) => [code(file), uniq(hits.map((h) => h.value).filter((v) => /^[\d.]+$/.test(v))).join(', ') || '—', loose(hits.filter((h) => !/^[\d.]+$/.test(h.value)).length)]);
  const widths = uniq([...strokeHits.map((d) => d.value), ...lineHits.map((d) => d.value)].map((v) => v.match(/^([\d.]+)(px)?(\s|$)/)?.[1]).filter(Boolean));
  const linesSvg = () => svg(560, widths.length * 32 + 24, '선 굵기', [rect(0, 0, 560, widths.length * 32 + 24, face), ...widths.flatMap((w, i) => [
    text(24, 32 + i * 32, `${w}px`, { size: 12, fill: ink }), `<path d="M96 ${28 + i * 32}H536" stroke-width="${w}" ${paint('stroke', ink)}/>`,
  ])]);
  const linesMd = () => doc('선 굵기', '테두리, 테, 그림의 선은 몇 px 인가?', ['선 굵기에는 값 이름이 거의 없다. css 곳곳에 흩어져 있다. 이름이 있는 것은 그래프의 `--tick-line` 하나다.', '', '![지금 쓰이는 선 굵기](lines.svg)'],
    ['테두리와 키보드 테', table(VALUE_HEAD, byValue(lineHits))],
    ['기호와 작은 그림의 선(stroke-width)', table(VALUE_HEAD, byValue(strokeHits))],
    ['그림 안의 선(canvas 의 lineWidth)', table(['파일', '수로 적은 굵기', '셈해서 정하는 곳의 수'], canvasRows)]);

  // ───── 그림자 ─────
  const shadowHits = pick(/^(box-shadow|text-shadow|filter|--shadow)$/).filter((d) => !/^none$/.test(d.value) && !(d.prop === 'filter' && !d.value.includes('drop-shadow')));
  const kindOf = (d) => (d.prop === 'text-shadow' || d.prop === 'filter' ? '글과 기호 뒤의 번짐' : /var\(--shadow\)/.test(d.value) ? '떠 있는 것' : /^inset 0 0 0/.test(d.value) ? '안쪽 테두리' : /^inset/.test(d.value) ? '안쪽 한 변' : /^0 0 0/.test(d.value) ? '바깥 테두리' : '그 밖');
  const KINDS = ['떠 있는 것', '안쪽 테두리', '안쪽 한 변', '바깥 테두리', '글과 기호 뒤의 번짐', '그 밖'];
  const shadowsSvg = () => {
    const body = [];
    themes.forEach((theme, row) => ['light', 'dark'].forEach((mode, col) => {
      const env = envOf(theme, mode);
      const x = col * 420;
      const y = row * 120;
      body.push(rect(x, y, 420, 120, env['--bg']));
      body.push(text(x + 16, y + 22, `${theme.name} · ${mode === 'light' ? '밝음' : '어두움'}`, { size: 12, fill: env['--sub'] }));
      body.push(box(x + 24, y + 40, 170, 56, { background: env['--lift'], 'box-shadow': env['--shadow'], 'border-radius': baseVars['--radius-card'] }, env, '--shadow'));
      body.push(box(x + 226, y + 40, 170, 56, { background: env['--lift'], 'box-shadow': `inset 0 0 0 1px ${env['--line']}`, 'border-radius': baseVars['--radius-card'] }, env, '안쪽 테두리'));
    }));
    return svg(840, themes.length * 120, '떠 있는 것의 그림자와 안쪽 테두리', body);
  };
  const shadowsMd = () => doc('그림자', '무엇에 그림자를 달고 무엇에 선을 두르나?', ['떠 있는 것만 `--shadow` 를 쓴다. 나머지 `box-shadow` 는 그림자가 아니라 자리를 밀지 않는 테두리다.', '', '![테마마다의 그림자와 안쪽 테두리](shadows.svg)'],
    ['`--shadow` 의 값', table(['테마', '밝음', '어두움'], themes.map((t) => [t.name, code(envOf(t, 'light')['--shadow']), code(envOf(t, 'dark')['--shadow'])]))],
    ...KINDS.map((kind) => [kind, byValue(shadowHits.filter((d) => d.prop !== '--shadow' && kindOf(d) === kind))]).filter(([, rows]) => rows.length).map(([kind, rows]) => [kind, table(VALUE_HEAD, rows)]));

  // ───── 커서 ─────
  const CURSOR = { default: '보통 화살표', pointer: '손가락', grab: '편 손(끌 수 있음)', grabbing: '쥔 손(끄는 중)', 'ew-resize': '좌우 화살표', text: '글 고르는 막대', 'not-allowed': '못 함' };
  const cursorGroups = groupBy(pick(/^cursor$/), (d) => d.value);
  const cursorsMd = () => doc('커서', '어느 것 위에서 커서가 어떤 모양인가?', ['커서의 값 이름은 없다. css 곳곳에 흩어져 있다. 커서의 크기와 생김새는 macOS 가 그리고, 앱은 종류만 고른다.'],
    ['지금 쓰는 커서', table(['값', '모양', '수', '쓰는 곳'], sorted(cursorGroups.keys()).map((v) => [code(v), CURSOR[v] ?? '—', loose(cursorGroups.get(v).length), loose(uniq(cursorGroups.get(v).flatMap((h) => h.selectors)).map(code).join(' '))]))]);

  // ───── 누를 것의 크기와 상태 ─────
  const STATES = [['올림', /:hover/], ['누름', /:active/], ['고름', /\[(aria-(pressed|current|selected|checked|expanded)|data-(on|lit|picked|open))[^\]]*\]/], ['키보드', /:focus(-visible|-within)?/], ['못 누름', /:disabled|\[aria-disabled[^\]]*\]|\[data-gone\]/]];
  const strip = (s) => STATES.reduce((out, [, re]) => out.replace(new RegExp(re, 'g'), ''), s).replace(/:not\([\s,]*\)/g, '').trim();
  /** `a :is(b, c)` 는 두 줄이다 */
  const expand = (s) => { const m = s.match(/:(?:is|where)\(([^()]*)\)/); return m ? m[1].split(',').flatMap((one) => expand(s.replace(m[0], () => one.trim()))) : [s]; };
  const unplaced = (s) => s.replace(/^((\[data-theme\]|\.kit|\.win|\.menubar)\s+)+/, '');
  /** 빈칸, >, +, ~ 로 가른 조각. 괄호 안은 가르지 않는다 */
  const compounds = (s) => s.match(/(?:\((?:[^()]|\([^()]*\))*\)|[^\s>+~()])+|[>+~]/g) ?? [];
  const stateful = (c) => STATES.some(([, re]) => re.test(c));
  const parts = new Map();
  const at = (key, file) => parts.get(key) ?? parts.set(key, { file, states: new Set(), size: new Map() }).get(key);
  for (const rule of rules) for (const selector of rule.selectors.flatMap(expand)) {
    const all = compounds(unplaced(selector));
    const held = all.findIndex(stateful);
    if (held < 0) continue;
    const key = strip(all.slice(0, held + 1).join(' '));
    if (!key || /[>+~]$/.test(key) || /::/.test(key)) continue;
    const part = at(key, rule.file);
    for (const [name, re] of STATES) if (re.test(all[held])) part.states.add(name);
    const shrink = /:active/.test(all[held]) && held === all.length - 1 ? rule.decls.flatMap(([p, v]) => (p === 'scale' ? [v] : p === 'transform' ? [v.match(/scale\(([^)]+)\)/)?.[1]] : [])).find(Boolean) : null;
    if (shrink) part.shrink = shrink;
  }
  for (const rule of rules) for (const selector of rule.selectors.flatMap(expand)) {
    const part = parts.get(unplaced(selector)) ?? (/(input|field|textarea)[\w-]*$/.test(selector) ? at(unplaced(selector), rule.file) : null);
    if (part && !rule.media) for (const [p, v] of rule.decls) if (/^(min-)?(height|width)$/.test(p) && !/^(0|auto|100%|max-content)$/.test(v)) part.size.set(p, v);
  }
  const clickable = sorted([...parts.keys()].filter((k) => parts.get(k).states.has('올림') || parts.get(k).states.has('누름')));
  const sizeText = (size) => [...size].map(([p, v]) => `${{ height: '높이', 'min-height': '높이≥', width: '너비', 'min-width': '너비≥' }[p]} ${code(v)}`).join(' ') || '—';
  const marks = (k) => STATES.map(([n]) => (!parts.get(k).states.has(n) ? '—' : n === '누름' && parts.get(k).shrink ? `● ${code(parts.get(k).shrink)}배` : '●'));
  const statesMd = () => doc('누를 것의 크기와 상태', '누를 것은 얼마나 크고, 올림·누름·고름·못 누름을 어디까지 그리나?', [
    `단추의 높이는 \`--ctl-h\`(\`${baseVars['--ctl-h']}\`) 하나다. 그보다 작은 것은 아래 표에서 높이를 따로 적은 것이다. 단추의 상태를 눈으로 보려면 [부품 견본](parts.md)을 연다.`,
    '', '● 는 그 상태의 모양을 css 가 따로 그린다는 뜻이다. `—` 는 따로 그리지 않는다. 키보드 테는 `.kit :focus-visible` 하나가 `.kit` 안의 모든 것에 두른다.',
    '', '누름은 표와 따로 모든 단추에 `--press` 가 한 겹 깔린다(`packages/web/assets/css/app-feel.css`). 「누름」 칸은 그 위에 더 그리는 것이고, 배수는 줄어드는 크기다.',
    '', '여기는 지금의 css 에서 뽑은 크기다. 새것의 가장 작은 크기는 [새로 만들 때의 기준](../components.md#새로-만들-때의-기준)에 있다.',
  ], ['누를 것(올림이나 누름을 그리는 것)', table(['css 의 이름', '파일', '크기', ...STATES.map(([n]) => n)], clickable.map((k) => [code(k), code(shortFile(parts.get(k).file)), sizeText(parts.get(k).size), ...marks(k)]))],
  ['입력칸', table(['css 의 이름', '파일', '크기', ...STATES.map(([n]) => n)], sorted([...parts.keys()].filter((k) => /input|field|textarea|select\b|search/i.test(k) && (parts.get(k).size.size || parts.get(k).states.size))).map((k) => [code(k), code(shortFile(parts.get(k).file)), sizeText(parts.get(k).size), ...marks(k)]))]);

  // ───── 움직임의 길이 ─────
  const MOTION = { '--quick': '누름, 올림, 작은 고르기', '--move': '열림, 옮김', '--shut': '닫힘', '--grow': '그림이 솟음', '--ease': '곡선', '--settle': '창을 끌다 멈췄다고 보는 시간', '--stretch': '창을 끌 때 그림을 늘여 쓰는 한도' };
  const motionHits = pick(/^(transition|animation)(-duration|-delay|-timing-function)?$/);
  const motionRows = Object.keys(MOTION).filter((t) => baseVars[t]).map((t) => { const hit = motionHits.filter((d) => d.value.includes(`var(${t})`)); return [code(t), code(baseVars[t]), MOTION[t], usedToken(t.slice(2)) ? '쓴다' : NOWHERE, loose(hit.length), where(hit)]; });
  const durationsMd = () => doc('움직임의 길이', '움직임은 몇 초이고 어느 곡선인가?', ['무엇이 언제 움직이는지는 [움직임](../motion.md)과 [창](../window.md)에 있다.'],
    ['이름이 있는 값', table(['이름', '값', '쓰는 때', '코드와 css', 'css 에서 쓰는 수', 'css 파일'], motionRows)],
    ['이름 없이 초를 적은 곳(흩어져 있다)', table(VALUE_HEAD, byValue(motionHits.filter((d) => /(?<![\w.-])[\d.]+m?s\b/.test(d.value.replace(/var\([^)]*\)/g, '')))))]);

  // ───── 창 너비 ─────
  const conditions = rules.filter((r) => /(width|height)/.test(r.media) && /^@(media|container)/.test(r.media));
  const byMedia = groupBy(conditions, (r) => r.media);
  const queries = scripts.flatMap(([file, s]) => [...s.matchAll(/['"`]\(((?:max|min)-(?:width|height):\s*[\d.]+px)\)['"`]/g)].map((m) => ({ file, value: m[1] })));
  const byQuery = groupBy(queries, (q) => q.value);
  const widthsMd = () => doc('창 너비마다 달라지는 것', '몇 px 에서 무엇이 달라지나?', ['말로 적은 것은 [창](../window.md)과 [배치](../layout.md)에 있다. 여기는 코드의 값이다.'],
    ['이름이 있는 값', table(['이름', '값'], ['--slim-at', '--win-min-w', '--win-min-h'].filter((t) => baseVars[t]).map((t) => [code(t), code(baseVars[t])]))],
    ['css 의 조건', table(['조건', '바뀌는 것', '파일'], sorted(byMedia.keys()).map((m) => [code(m), loose(uniq(byMedia.get(m).flatMap((r) => r.selectors)).map(code).join(' ')), where(byMedia.get(m))]))],
    ['코드가 묻는 조건', table(['조건', '파일'], sorted(byQuery.keys()).map((q) => [code(q), where(byQuery.get(q))]))]);

  // ───── 화살표와 글자 기호 ─────
  const words = Object.entries(JSON.parse(read(LOCALE)));
  const ARROWS = /[←-⇿▦-◿‹›✓✕×]/g;
  /** 언어 파일은 지금의 앱 코드가 부르는 키만 본다. 키나 그 앞부분이 코드에 글자로 있다 */
  const allCode = scripts.map(([, s]) => s).join('\n');
  const called = (key) => allCode.includes(key) || (key.split('.').length > 2 && allCode.includes(`${key.slice(0, key.lastIndexOf('.'))}.`));
  const glyphs = [
    ...words.filter(([key]) => called(key)).flatMap(([key, value]) => (String(value).match(ARROWS) ?? []).map((g) => ({ g, at: key }))),
    ...scripts.flatMap(([file, s]) => (s.match(ARROWS) ?? []).map((g) => ({ g, at: shortFile(file) }))),
  ];
  const byGlyph = groupBy(glyphs, (x) => x.g);
  const symbolsMd = () => doc('화살표와 글자 기호', '화살표는 어떤 모양이고 어디에 쓰나?', [
    '화살표는 두 가지다. 단추, 이름, 링크 곁의 것은 직접 그린 기호이고([기호 견본](icons.md)의 `go`), 글 안의 것은 글자다. 글자의 모양은 글꼴이 정한다.',
  ], ['글자로 적는 것', table(['글자', '수', '보기(언어 파일의 키나 코드 파일)'], sorted(byGlyph.keys()).map((g) => [g, loose(byGlyph.get(g).length), loose(uniq(byGlyph.get(g).map((x) => x.at)).slice(0, 4).map(code).join(' '))]))]);

  // ───── 줄 높이와 글자 사이 ─────
  const typeDetailMd = () => doc('줄 높이, 글자 사이, 이름 없는 글자 값', '글의 크기와 굵기 말고 또 무엇이 정해져 있나?', ['크기와 굵기의 이름은 [글자 견본](type.md)에 있다. 줄 높이와 글자 사이는 값 이름이 없다.'],
    ['글자 크기마다 — 새 글은 이 값', table(['글', 'css 의 이름', '크기', '줄 높이', '글자 사이'], sizedRows)],
    ['곁의 설명과 눈금', ['`--text-small` 과 `--text-tick` 은 줄 높이와 글자 사이를 따로 정하지 않고 본문의 것을 따른다. 아래 표는 화면마다 달리 적은 값이다.']],
    ['줄 높이', table(VALUE_HEAD, byValue(pick(/^line-height$/)))],
    ['글자 사이', table(VALUE_HEAD, byValue(pick(/^letter-spacing$/).filter((d) => d.value !== 'inherit')))],
    ['이름을 쓰지 않은 크기와 굵기', table(VALUE_HEAD, byValue(pick(/^(font-size|font-weight)$/).filter((d) => !/var\(|inherit|normal|bold/.test(d.value))))]);

  // ───── 새 화면을 만들 때: 틀, 목록의 줄, 바탕과 면 ─────
  /** css 에 적힌 이름 그대로인 규칙의 선언. 창의 너비에 따라 바뀌는 것(@media)은 뺀다 */
  const ruleOf = (selector) => Object.fromEntries(rules.filter((r) => !r.media && r.selectors.flatMap(expand).includes(selector)).flatMap((r) => r.decls));
  const show = (rule, ...props) => props.map((p) => rule[p]).filter(Boolean).map(code).join(' ') || '—';
  const look = (rule) => [['바탕', rule.background ?? rule['background-color']], ['테', rule['box-shadow'] ?? rule.outline ?? rule.border], ['글', rule.color]].filter(([, v]) => v && v !== 'none').map(([n, v]) => `${n} ${code(v)}`).join(' ') || '—';
  const ruleRows = (list, ...props) => list.map(([label, selector]) => [label, code(selector), ...props.map((p) => show(ruleOf(selector), ...[p].flat()))]);

  const desktop = read(DESKTOP_MAIN);
  const traffic = desktop.match(/trafficLightPosition:\s*\{\s*x:\s*(\d+),\s*y:\s*(\d+)/);
  const FRAME = [['왼쪽 메뉴', '.win-side'], ['좁은 창의 메뉴', '.win[data-slim] .win-side'], ['창 머리', '.win-head'], ['본문의 둥근 면', '.win > .product-view'], ['패널이 쌓이는 곳', '.panels'], ['패널 하나', '.panel']];
  const NAV = [['넓은 창', '.win-side .win-nav'], ['좁은 창', '.win[data-slim] .win-nav']];
  const frameMd = () => doc('틀의 간격', '틀 사이와 창 가장자리는 얼마나 띄우고, Mac 의 창 단추는 어디에 앉나?', ['창의 뼈대에 적힌 값이다. 좁은 창의 줄은 넓은 창의 값에서 달라지는 것만 적혀 있다. 이름의 값은 [값 이름 모두](names.md)에 있다.'],
    ['틀', table(['자리', 'css 의 이름', '너비·높이', '바깥', '안쪽', '사이', '모서리'], ruleRows(FRAME, ['width', 'height'], 'margin', ['padding', 'padding-inline', 'padding-top'], 'gap', 'border-radius'))],
    ['메뉴의 항목', table(['창', 'css 의 이름', '높이', '글자 크기', '글자 사이', '사이'], ruleRows(NAV, 'height', 'font-size', 'letter-spacing', 'gap'))],
    ['Mac 의 창 단추', table(['무엇', '값'], [
      ['단추 셋의 자리(창 왼쪽 위에서)', traffic ? `가로 ${code(`${traffic[1]}px`)}, 세로 ${code(`${traffic[2]}px`)}` : '—'],
      ['단추가 앉게 비우는 메뉴 위쪽', show(ruleOf('html[data-desktop-app]:not([data-full-screen]) .win-side'), 'padding-top')],
      ['메뉴를 접었을 때 창 머리의 왼쪽', show(ruleOf('html[data-desktop-app] .win[data-nav-hidden] .win-head'), 'padding-inline-start')],
    ])]);

  const ROWS = [['왼쪽 메뉴', '.win-side .win-nav', '[aria-current]'], ['사용량이 많은 대화', '.top-talks .top-talk', '[aria-pressed=true]'], ['대화 목록', '.talks .talks-row', '[aria-current]'], ['반복되는 문제', '.again-row'], ['문서', '.docs-row'], ['고칠 문서', '.docs-row[data-fix]'], ['생성·수정한 파일', '.made-row', '[aria-current]'], ['Mac 사용 현황', '.mac-line']];
  const rowRows = ROWS.map(([label, selector, held]) => {
    const rule = ruleOf(selector);
    const hover = { ...ruleOf(`${selector}:hover`), ...ruleOf(`${selector}:not([aria-current]):hover`) };
    return [label, code(selector), show(rule, 'height', 'min-height'), show(rule, 'padding'), show(rule, 'gap'), show(rule, 'border-radius'), look(hover), held ? look(ruleOf(`${selector}${held}`)) : '—'];
  });
  const EMPTY = [['대화 목록', '.talks-none'], ['문서', '.docs-empty']];
  const BARS = [['바탕 길', '.meter'], ['찬 부분', '.meter b'], ['기준 금', '.meter i'], ['넘친 것', '.meter[data-long] b'], ['접은 패널', '.panel-fold .meter']];
  const HELD = /\[(aria-(pressed|current|selected|checked)|data-on)[^\]]*\]/;
  const heldRows = sorted(uniq(rules.flatMap((r) => r.selectors.flatMap(expand)).filter((s) => HELD.test(s) && !/:not\([^)]*\[|:hover/.test(s))))
    .map((s) => [s, look(ruleOf(s))]).filter(([, v]) => v !== '—').map(([s, v]) => [code(s), v]);
  const rowsMd = () => doc('목록의 줄, 가로 막대, 고른 것', '줄 하나와 막대 하나는 어떻게 생겼고, 고른 것은 무슨 색인가?', [
    '함께 쓰는 줄 부품은 아직 없다. 화면마다 제 줄을 갖는다. 새 목록은 [새로 만들 때의 기준](../components.md#새로-만들-때의-기준)을 따른다.'],
    ['목록의 줄', table(['줄', 'css 의 이름', '높이', '안쪽', '사이', '모서리', '올림', '고름'], rowRows)],
    ['빈 목록', table(['목록', 'css 의 이름', '안쪽', '사이', '위의 금'], ruleRows(EMPTY, 'padding', 'gap', 'border-top'))],
    ['가로 막대', table(['부분', 'css 의 이름', '두께·너비', '모서리', '색', '테'], ruleRows(BARS, ['height', 'width'], 'border-radius', 'background', 'box-shadow'))],
    ['고른 것의 모양', table(['css 의 이름', '모양'], heldRows)]);

  // ───── 바탕과 면 ─────
  const SURFACES = [['--wash', '창의 맨 뒤. 그림이 창 전체인 화면에서는 그림이 대신한다'], ['--glass', '바탕이나 그림 위에 얹는 틀: 메뉴, 창 안에 놓인 패널, 창 머리의 단추'], ['--glass-on', '비치는 판에 올렸을 때'], ['--face', '읽는 화면의 둥근 면, 좁은 창에서 위에 뜬 패널'], ['--lift', '면 위에 올라온 것: 보통 단추, 카드, 메뉴, 고른 칸'], ['--bg', '면 안으로 들어간 것: 입력칸, 코드 칸']];
  const painted = decls.filter((d) => /^background(-color)?$/.test(d.prop));
  const surfacesSvg = () => {
    const env = light;
    const panel = (x, y, w, h, fill, radius) => box(x, y, w, h, { background: fill, 'box-shadow': `inset 0 0 0 1px ${env['--line']}`, 'border-radius': radius }, env, '');
    const tag = (x, y, n, name, what) => [text(x, y, `${n} ${name}`, { size: 13, weight: 650, fill: env['--ink'], font: ctx.MONO }), text(x, y + 18, what, { size: 11, fill: env['--sub'] })];
    const r = (n) => baseVars[`--radius-${n}`];
    return svg(760, 420, '바탕과 면을 고르는 차례', [
      rect(0, 0, 760, 420, env['--bg']), ...tag(24, 392, '①', '--wash', '창의 맨 뒤'),
      panel(16, 16, 150, 350, env['--glass'], r('panel')), ...tag(28, 44, '②', '--glass', '메뉴'),
      panel(590, 16, 154, 190, env['--glass'], r('panel')), ...tag(602, 44, '②', '--glass', '패널'),
      panel(178, 16, 400, 390, env['--face'], r('panel')), ...tag(198, 44, '③', '--face', '읽는 면'),
      panel(198, 84, 360, 130, env['--lift'], r('card')), ...tag(214, 112, '④', '--lift', '카드, 보통 단추, 고른 칸'),
      panel(214, 150, 328, 40, env['--bg'], r('ctl')), ...tag(226, 174, '⑤', '--bg', ''),
      text(290, 174, '입력칸, 코드 칸', { size: 11, fill: env['--sub'] }),
    ]);
  };
  const surfacesMd = () => doc('바탕과 면', '새 화면에 바탕과 면을 어느 차례로 고르나?', ['뒤에서 앞으로 고른다.', '', '![창의 맨 뒤부터 입력칸까지의 차례](surfaces.svg)', '', '「오늘」처럼 화면 하나가 그림 한 장이면 그림이 창 끝까지 가고 틀만 비치는 판으로 얹는다. 「대화」처럼 목록과 글 사이에 그림이 들면 읽는 면(둥근 면 하나) 안에 놓는다.'],
    ['차례', table(['차례', '이름', '놓이는 것'], SURFACES.map(([name, what], i) => [i + 1, code(name), what]))],
    ['지금 쓰는 곳', table(['이름', 'css 의 이름'], SURFACES.map(([name]) => [code(name), loose(uniq(painted.filter((d) => d.value.includes(`var(${name})`)).flatMap((d) => d.selectors)).map(code).join(' '))]))]);

  // ───── 글자 크기마다 줄 높이와 글자 사이 ─────
  const SIZED = [['본문, 메뉴', '.kit'], ['화면의 제목', '.kit h1'], ['큰 값 하나', '.kit h1.kit-big'], ['작은 제목', '.kit h2']];
  const sizedRows = SIZED.map(([label, selector]) => {
    const rule = Object.fromEntries(rules.filter((r) => !r.media && r.selectors.includes(selector)).flatMap((r) => r.decls));
    const size = rule['font-size'] ?? rule.font?.match(/var\(--text-[\w-]+\)/)?.[0];
    const height = rule['line-height'] ?? rule.font?.match(/\)\/([\d.]+)/)?.[1];
    return [label, code(selector), size ? code(size) : '—', height ? code(height) : '—', show(rule, 'letter-spacing')];
  });

  // ───── 값 이름으로 찾기 ─────
  const SEE = [
    [/^--space-|^--radius-/, '[간격과 모서리](spacing.md)'], [/^--(text-|w$|w-|font|mono)/, '[글자](type.md)'],
    [/^--(quick|move|grow|ease|shut|settle|stretch)/, '[움직임의 길이](durations.md)'], [/^--(slim-at|win-)/, '[창 너비](widths.md)'],
    [/^--(bar-h|nav-|panel-w)/, '[틀의 간격](frame.md)'], [/^--ctl-h/, '[누를 것의 크기](states.md)'], [/^--(bar-min|tick-line)/, '[선 굵기](lines.md)'],
    [/^--shadow/, '[그림자](shadows.md)'], [/^--(glass|chosen|wash)/, '[색](../color.md)'],
  ];
  const baseNames = Object.keys(baseVars);
  const themeNames = uniq(themes.flatMap((t) => Object.keys(t.light))).filter((n) => !baseNames.includes(n));
  const namesMd = () => [
    '# 값 이름으로 찾기', '', '이 글이 답하는 물음: css 에서 본 이 이름은 무슨 값이고 어디를 보나?', '', MARK, '',
    '## 뼈대의 값(모든 테마가 같다)', '', ...table(['이름', '값', '보는 곳'], sorted(baseNames).map((n) => [code(n), code(baseVars[n]), SEE.find(([re]) => re.test(n))?.[1] ?? '—'])),
    '', '테마마다 다른 값은 [테마마다 다른 값](names-theme.md)에 있다.',
    '', '## 값 파일 밖에서 만드는 이름', '', '부품이 제 안에서만 쓰는 이름이다. 밖에서 쓰지 않는다.', '',
    ...table(['이름', '만드는 파일'], uniq(decls.filter((d) => d.prop.startsWith('--') && !baseNames.includes(d.prop) && !themeNames.includes(d.prop) && !/tokens\.css$/.test(d.file)).map((d) => d.prop)).map((n) => [code(n), where(decls.filter((d) => d.prop === n))])),
  ].join('\n') + '\n';
  // 테마가 늘 때마다 길어지는 표라 따로 한 장이다(한 장은 200줄까지)
  const namesThemeMd = () => [
    '# 테마마다 다른 값', '', '이 글이 답하는 물음: css 에서 본 이 이름은 어느 테마에 있고 어디를 보나?', '', MARK, '',
    ...table(['이름', '있는 테마', '보는 곳'], themeNames.map((n) => [code(n), themes.filter((t) => n in t.light).map((t) => t.name).join(', '),
      n === '--shadow' ? '[그림자](shadows.md)' : themes.every((t) => t.light[n] && artKind(t, n.slice(2)) === 'other') ? '값 파일 `themes/<테마>/tokens.css`' : themes.map((t) => `[${t.name}](color-${t.id}.md)`).join(' ')])),
  ].join('\n') + '\n';

  // ───── 하지 않는 것의 본보기 ─────
  const dontSvg = () => {
    const body = [rect(0, 0, 760, 516, face)];
    const r = (name) => baseVars[`--radius-${name}`];
    const main = { ...styleOf(['kit-btn', 'main']), color: 'var(--brand-ink)' };
    const plain = styleOf(['kit-btn', 'plain']);
    const h = px(baseVars['--ctl-h'], light);
    const head = (y, value) => body.push(`<path d="M24 ${y - 22}H736" ${paint('stroke', line)}/>`, text(24, y, value, { size: 13, weight: 650, fill: ink }), text(220, y, '이렇게', { size: 11, fill: sub }), text(490, y, '이렇게 하지 않는다', { size: 11, fill: light['--call'] }));
    head(40, '으뜸 단추는 하나');
    body.push(box(220, 52, 96, h, main, light, '저장'), box(324, 52, 96, h, plain, light, '취소'), box(490, 52, 96, h, main, light, '저장'), box(594, 52, 96, h, main, light, '취소'));
    head(136, '안으로 갈수록 덜 둥글게');
    const nest = (x, outer, inner) => body.push(
      box(x, 148, 200, 76, { background: light['--bg'], 'box-shadow': `inset 0 0 0 1px ${light['--line']}`, 'border-radius': outer }, light, ''),
      box(x + 12, 160, 176, 52, { background: light['--lift'], 'box-shadow': `inset 0 0 0 1px ${light['--line']}`, 'border-radius': inner }, light, ''));
    nest(220, r('panel'), r('ctl'));
    nest(490, r('tag'), r('panel'));
    head(262, '상태는 색과 모양을 함께');
    const call = light['--call'];
    body.push(icon('waiting', 220, 276, 20, call, call), icon('wall', 300, 276, 20, call, call), text(244, 291, '입력 필요', { size: 13, fill: ink }), text(324, 291, '오류', { size: 13, fill: ink }));
    [[490, call, '입력 필요'], [570, call, '오류']].forEach(([x, fill, label]) => body.push(rect(x, 280, 12, 12, fill, '', 6), text(x + 20, 291, label, { size: 13, fill: ink })));
    head(342, '글자는 여섯 크기 안에서');
    const size = (name) => px(baseVars[`--text-${name}`], light);
    body.push(text(220, 372, '제목', { size: size('head'), weight: 650, fill: ink }), text(220, 396, '본문과 메뉴', { size: size('body'), fill: ink }), text(220, 418, '곁의 설명', { size: size('small'), fill: sub }));
    [22, 19, 17, 16, 14].forEach((n, i) => body.push(text(490 + i * 46, 390, '글', { size: n, fill: ink })));
    body.push(text(490, 418, '크기가 비슷비슷하면 위아래가 안 보인다', { size: 11, fill: sub }));
    head(448, '못 누름은 흐리게');
    body.push(box(220, 462, 96, h, { ...plain, ...exact('.kit-btn:disabled') }, light, '저장'), box(490, 462, 96, h, { ...plain, color: 'var(--call)' }, light, '저장'));
    return svg(760, 516, '하지 않는 것의 본보기', body);
  };
  const dontMd = () => ['# 하지 않는 것의 본보기', '', '이 글이 답하는 물음: 흔히 어긋나는 모양은 무엇인가?', '', MARK, '', '![왼쪽은 이렇게, 오른쪽은 하지 않는다](dont.svg)', '',
    '까닭은 [부품](../components.md), [색](../color.md), [글자](../typography.md), [읽고 누를 수 있게](../accessibility.md)에 있다.'].join('\n') + '\n';

  return {
    index: [
      ['간격과 모서리(쓰는 수)', 'spacing.md'], ['선 굵기', 'lines.md'], ['그림자', 'shadows.md'], ['커서', 'cursors.md'], ['누를 것의 크기와 상태, 입력칸', 'states.md'],
      ['움직임의 길이', 'durations.md'], ['창 너비마다 달라지는 것', 'widths.md'], ['화살표와 글자 기호', 'symbols.md'], ['줄 높이와 글자 사이', 'type-detail.md'],
      ['틀의 간격, Mac 창 단추', 'frame.md'], ['목록의 줄, 가로 막대, 고른 것', 'rows.md'], ['바탕과 면을 고르는 차례', 'surfaces.md'],
      ['하지 않는 것의 본보기', 'dont.md'], ['값 이름으로 찾기', 'names.md'], ['테마마다 다른 값의 이름', 'names-theme.md'],
    ],
    files: [
      ['spacing.md', spacingMd()], ['lines.md', linesMd()], ['lines.svg', linesSvg()], ['shadows.md', shadowsMd()], ['shadows.svg', shadowsSvg()],
      ['cursors.md', cursorsMd()], ['states.md', statesMd()], ['durations.md', durationsMd()], ['widths.md', widthsMd()], ['symbols.md', symbolsMd()],
      ['type-detail.md', typeDetailMd()],
      ['frame.md', frameMd()], ['rows.md', rowsMd()], ['surfaces.md', surfacesMd()], ['surfaces.svg', surfacesSvg()], ['names.md', namesMd()], ['names-theme.md', namesThemeMd()], ['dont.md', dontMd()], ['dont.svg', dontSvg()],
    ],
  };
}
