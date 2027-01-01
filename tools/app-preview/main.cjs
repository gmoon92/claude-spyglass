/**
 * main.cjs — 시안과 만드는 중인 화면을 제품과 같은 앱 창에 띄워 두는 쪽
 *
 * 창은 투명하고 앞으로 나오지 않으며 Dock 에도 없다. 명령은 127.0.0.1 의 한 포트로 받고(app-preview 가 부른다),
 * 같은 포트가 폴더를 나눠 준다. 누르기와 글 넣기는 webContents.debugger(CDP)로 한다. 디버깅 포트는 열지 않는다.
 *
 * 창의 모양은 packages/desktop/src/main/main.js createMainWindow 와 맞춘다.
 */
const { app, BrowserWindow, ipcMain, nativeImage, nativeTheme, session, systemPreferences } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { allowed, browserAgent, cpuOf, dragAt, gapsOf, isUsers, keyOf, plain, pointOf, resolveInside, windowOptions } = require('./rules.cjs');
const page = require('./in-page.cjs');
const { KINDS, colorsIn, envsOf, findInCode, findInCss, readValues, report, scanCss, spotsOf } = require('./check.cjs');

const STATE = process.env.APP_PREVIEW_STATE;
const IDLE_MS = 30 * 60_000;
const USERS = isUsers(path.basename(path.dirname(STATE ?? '')));
const TITLE = 'Claude Spyglass';
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', woff2: 'font/woff2', woff: 'font/woff', wasm: 'application/wasm', mp4: 'video/mp4' };

app.commandLine.appendSwitch('use-mock-keychain');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1');
const CALM = process.env.APP_PREVIEW_CALM === '1';
if (CALM) app.commandLine.appendSwitch('force-prefers-reduced-motion');
const BROWSER = process.env.APP_PREVIEW_BROWSER === '1';
if (BROWSER) app.userAgentFallback = browserAgent(app.userAgentFallback);
app.setActivationPolicy?.('accessory');
app.dock?.hide();
nativeTheme.themeSource = 'dark';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let left = false;
/** 왜 꺼졌는지를 log.txt 에 남긴다. 끄면서 창도 닫히므로 처음 까닭만 적는다. */
const leave = (why) => { if (left) return; left = true; fs.writeSync(1, `${new Date().toLocaleString('sv')} 꺼짐: ${why}\n`); app.exit(0); };
const call = (code, ...args) => `(${code})(${args.map((a) => JSON.stringify(a)).join(',')})`;

let win = null;
let size = [1200, 762];
let shown = false;
/** 지금 띄운 것: { kind: 'folder', root, dir, file } 나 { kind: 'url', url }. */
let target = null;
let look = { options: {}, ignored: [] };
let lookFile = null;
/** 화면의 코드보다 먼저 돌 것(--before). */
let early = '';
let port = 0;
let problems = [];
/** 화면이 읽은 파일. 이 가운데 하나가 바뀔 때만 다시 그린다. */
const used = new Set();
let watcher = null;
/** 세는 동안만. 캔버스에 칠한 색을 적는 코드를 새 문서에 넣는다. */
let recording = false;
const sheets = new Map();

const note = (text) => { if (problems.at(-1) !== text) problems.push(text); if (problems.length > 200) problems.shift(); };

// ── 창 ──────────────────────────────────────────────────────────────

function readLook() {
  look = { options: {}, ignored: [] };
  if (!lookFile || !fs.existsSync(lookFile)) return;
  try { look = windowOptions(JSON.parse(fs.readFileSync(lookFile, 'utf8'))); } catch (e) { note(`window.json 을 읽지 못했다: ${e.message}`); }
  if (look.ignored.length) note(`window.json 에서 쓰지 않은 것: ${look.ignored.join(', ')}`);
}

function applyShown() {
  win.setOpacity(shown ? 1 : 0);
  win.setIgnoreMouseEvents(!shown);
  win.showInactive();
}

function makeWindow() {
  const old = win;
  win = new BrowserWindow({
    ...(old ? { x: old.getPosition()[0], y: old.getPosition()[1] } : {}), width: size[0], height: size[1], minWidth: 720, minHeight: 600, enableLargerThanScreen: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0c0d0d' : '#ffffff', title: TITLE, show: false,
    ...look.options,
    ...(look.options.vibrancy ? { backgroundColor: '#00000000', visualEffectState: 'active' } : {}),
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false, backgroundThrottling: false, disableDialogs: true,
      ...(BROWSER ? {} : { preload: path.join(__dirname, '../../packages/desktop/src/preload/preload.cjs') }),
    },
  });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(({ url }) => { note(`새 창을 열려고 했다: ${url}`); return { action: 'deny' }; });
  wc.on('will-prevent-unload', (e) => e.preventDefault());
  win.on('page-title-updated', (e) => e.preventDefault());
  const self = win;
  win.on('closed', () => { if (win === self) leave('창을 닫았다'); });
  wc.on('did-fail-load', (_e, code, text, url, isMain) => { if (isMain && code !== -3) note(`열지 못했다: ${url} (${text})`); });
  wc.debugger.attach('1.3');
  wc.debugger.on('message', (_e, method, p) => {
    if (method === 'CSS.styleSheetAdded') sheets.set(p.header.styleSheetId, p.header);
    if (method === 'Runtime.exceptionThrown') { const d = p.exceptionDetails; note(`오류: ${(d.exception?.description ?? d.text).split('\n').slice(0, 3).join(' ')}${d.url ? ` (${short(d.url)}:${d.lineNumber + 1})` : ''}`); }
    if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) note(`${p.type === 'error' ? '콘솔 오류' : '콘솔 주의'}: ${p.args.map((a) => a.value ?? a.description ?? a.type).join(' ').slice(0, 400)}`);
  });
  const ready = (async () => {
    // 그리는 쪽이 아직 없으면 CDP 명령이 답하지 않는다.
    await wc.loadURL('about:blank');
    await cdp('Runtime.enable'); await cdp('Page.enable');
    await cdp('Page.addScriptToEvaluateOnNewDocument', { source: page.BEFORE });
    await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  })();
  applyShown();
  old?.destroy();
  return ready;
}

const cdp = (method, params) => win.webContents.debugger.sendCommand(method, params);
const short = (url) => { try { return decodeURIComponent(new URL(url).pathname); } catch { return url; } };

async function run(code) {
  const r = await cdp('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0]);
  return r.result.value ?? (r.result.type === 'undefined' ? undefined : r.result.description ?? null);
}

// ── 띄우기와 다시 그리기 ─────────────────────────────────────────────

const urlOf = () => (target.kind === 'url' ? target.url : `http://127.0.0.1:${port}/${path.relative(target.root, target.file).split(path.sep).map(encodeURIComponent).join('/')}`);

/** 창이 그대로면 다시 부른다. 주소에 # 이 있으면 loadURL 은 같은 문서 안의 이동이 된다. */
async function load(url) {
  problems = []; used.clear(); readLook();
  const wc = win.webContents;
  const first = early ? await cdp('Page.addScriptToEvaluateOnNewDocument', { source: early }) : null;
  const recorder = recording ? await cdp('Page.addScriptToEvaluateOnNewDocument', { source: page.RECORD }) : null;
  if (wc.getURL() === url) {
    await new Promise((done) => { wc.once('did-stop-loading', done); wc.reloadIgnoringCache(); });
  } else await win.loadURL(url).catch((e) => { if (e.code !== 'ERR_ABORTED') throw new Error(`열지 못했다: ${url} (${e.code ?? e.message})`); });
  for (const added of [first, recorder]) if (added) await cdp('Page.removeScriptToEvaluateOnNewDocument', added);
  await run(page.SETTLED);
}

async function open({ path: file, url, windowFile }) {
  watcher?.close(); watcher = null;
  if (url) {
    if (!allowed(url)) throw new Error(`이 맥 안의 주소만 연다(운영 45277 은 빼고): ${url}`);
    target = { kind: 'url', url }; lookFile = windowFile ?? null;
  } else {
    const isDir = fs.statSync(file).isDirectory();
    const html = isDir ? path.join(file, 'index.html') : file;
    if (!fs.existsSync(html)) throw new Error(`index.html 이 없다: ${file}`);
    const dir = path.dirname(html);
    target = { kind: 'folder', root: path.dirname(dir), dir, file: html };
    lookFile = windowFile ?? path.join(dir, 'window.json');
    watch();
  }
  const before = JSON.stringify(look.options);
  readLook();
  if (!win || JSON.stringify(look.options) !== before) await makeWindow();
  await load(urlOf());
}

/** 나눠 주는 폴더(시안의 부모)를 지켜본다. 옆 폴더의 파일을 불러 쓰는 시안도 있다. */
function watch() {
  let timer = null; const changed = new Set();
  watcher = fs.watch(target.root, { recursive: true }, (_e, name) => {
    if (!name) return;
    const file = path.join(target.root, name).normalize('NFC');
    if (file !== lookFile?.normalize('NFC') && !used.has(file)) return;
    changed.add(file); clearTimeout(timer);
    timer = setTimeout(() => { const files = [...changed]; changed.clear(); touch(); void inTurn(() => redraw(files)).catch((e) => note(`다시 그리지 못했다: ${e.message}`)); }, 120);
  });
}

async function redraw(files) {
  const newLook = files.includes(lookFile?.normalize('NFC'));
  if (!newLook && files.every((f) => f.endsWith('.css')) && await run(call(page.SWAP_CSS, files.map((f) => `/${path.relative(target.root.normalize('NFC'), f)}`))).catch(() => false)) return;
  const at = win.webContents.getURL();
  const kept = await run(page.KEEP).catch(() => []);
  const held = await run('JSON.stringify(history.state)').catch(() => null);
  if (newLook) { readLook(); await makeWindow(); }
  await load(at);
  if (held && held !== 'null') await run(`history.replaceState(${held}, '')`).catch(() => undefined);
  // 늦게 그려지는 칸도 있어 두 번 돌려놓는다.
  for (const ms of [0, 300]) { await sleep(ms); await run(call(page.PUT_BACK, kept)); }
}

// ── 찍기 ────────────────────────────────────────────────────────────

/**
 * 창 그림에는 맥이 그리는 막대와 비치는 재질이 담기지 않는다. 막대는 잰 높이만큼 그려 붙인다.
 * 붙인 창을 다시 찍으면 그리기 전에 찍힐 때가 있어, 캔버스에 그린 것을 글로 받는다.
 */
async function shot(wait) {
  await run(page.SETTLED); await sleep(wait ?? 300);
  const [w, h] = win.getSize(); const bar = h - win.getContentSize()[1];
  const dark = nativeTheme.shouldUseDarkColors;
  const over = ['hidden', 'hiddenInset'].includes(look.options.titleBarStyle);
  const lights = look.options.trafficLightPosition ?? (look.options.titleBarStyle === 'hiddenInset' ? { x: 12, y: 11 } : over ? { x: 7, y: 6 } : { x: 9, y: Math.round((bar - 12) / 2) });
  const under = look.options.vibrancy ? (dark ? '#26282a' : '#e9e9eb') : null;
  const frame = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
  try {
    await frame.loadURL('about:blank');
    for (let i = 0; i < 5; i++) {
      const image = await win.webContents.capturePage();
      const made = nativeImage.createFromDataURL(await frame.webContents.executeJavaScript(call(page.FRAME, { src: image.toDataURL(), w, h, bar, dark, lights, under, title: TITLE })));
      // 신호등이 있는 윗줄은 빼고 본다. 화면이 비어도 그 셋은 늘 있다.
      const size = made.getSize(); const top = Math.round(size.height * Math.max(bar, lights.y + 14) / h);
      if (!plain(made.crop({ x: 0, y: top, width: size.width, height: size.height - top }).toBitmap())) return made.toPNG();
      await sleep(300);
    }
    throw new Error('그림이 한 색뿐이라 남기지 않았다. 화면이 비었는지 eval 과 errors 로 본다');
  } finally { frame.destroy(); }
}

// ── 기준에 없는 값 세기 ──────────────────────────────────────────────

/** 값 파일을 적어 준 폴더면 뼈대 하나와 테마마다 하나를 찾는다. */
function valueFiles(given) {
  return given.flatMap((g) => {
    if (!fs.statSync(g).isDirectory()) return [g];
    const inner = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).map((n) => path.join(dir, n, 'tokens.css')) : []);
    const found = [path.join(g, 'base.css'), ...inner(path.join(g, 'themes')), ...inner(g)].filter((f) => fs.existsSync(f));
    if (!found.length) throw new Error(`값 파일이 없다(base.css, themes/<이름>/tokens.css): ${g}`);
    return found;
  });
}

const READS = /\.(css|html|svg|[cm]?jsx?|tsx?)$/i;
function filesIn(given) {
  if (!fs.statSync(given).isDirectory()) return [given];
  return fs.readdirSync(given, { withFileTypes: true }).flatMap((d) => {
    if (d.name.startsWith('.') || ['node_modules', 'dist', '__tests__'].includes(d.name) || /\.(test|spec|d)\.[jt]sx?$/.test(d.name)) return [];
    const file = path.join(given, d.name);
    return d.isDirectory() ? filesIn(file) : READS.test(d.name) ? [file] : [];
  });
}

/** 그 값을 건 규칙의 자리. 못 찾으면 빈 글. */
async function sourceOf({ el, prop, pseudo }) {
  const { result } = await cdp('Runtime.evaluate', { expression: `window.__seen[${el}]` });
  await cdp('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp('DOM.requestNode', { objectId: result.objectId });
  const m = await cdp('CSS.getMatchedStylesForNode', { nodeId });
  const hits = (p) => !p.disabled && (p.name === prop || (/radius$/.test(prop) ? p.name === 'border-radius' : /gap$/.test(prop) ? /gap$/.test(p.name) : prop === 'font-size' ? p.name === 'font' : prop.startsWith(`${p.name}-`)));
  const lists = pseudo ? [(m.pseudoElements ?? []).find((x) => x.pseudoType === pseudo.slice(2))?.matches ?? []] : [m.matchedCSSRules ?? [], ...(prop === 'color' || prop === 'font-size' ? (m.inherited ?? []).map((x) => x.matchedCSSRules ?? []) : [])];
  const inline = pseudo ? [undefined] : [m.inlineStyle, ...(m.inherited ?? []).map((x) => x.inlineStyle)];
  for (let i = 0; i < lists.length; i++) {
    if (inline[i]?.cssProperties.some(hits)) return 'style 속성';
    for (const { rule } of [...lists[i]].reverse()) {
      const p = rule.style.cssProperties.findLast((q) => hits(q) && q.range) ?? rule.style.cssProperties.find(hits);
      if (!p) continue;
      if (rule.origin !== 'regular') return '브라우저 기본 모양';
      const line = (p.range ?? rule.style.range).startLine + 1; const from = sheets.get(rule.styleSheetId)?.sourceURL;
      return from ? `${short(from).slice(1)}:${line}` : '';
    }
  }
  return '';
}

/**
 * 적힌 것과 그려진 것을 모두 본다. 그려진 것은 어두운 바탕과 밝은 바탕에서 한 번씩 새로 열어 본다.
 * looks 는 #주소 나 ?물음. 없으면 첫 화면만 본다. clicks 는 화면마다 차례로 누를 것이고, 누를 때마다 다시 본다.
 */
async function check({ paths, url, looks, values: given, clicks = [], all }) {
  const files = valueFiles(given);
  const read = files.map((f) => readValues(fs.readFileSync(f, 'utf8')));
  const values = read.flatMap((r) => r.values); const allowed = read.flatMap((r) => r.allowed);
  const known = new Set(values.map((v) => v.name));
  const label = new Map(); const decls = []; const code = [];
  const add = (file, name) => {
    if (label.has(file)) return; label.set(file, name);
    const text = fs.readFileSync(file, 'utf8');
    if (file.endsWith('.css')) decls.push(...scanCss(text, name)); else code.push(...findInCode(text, name, known));
  };
  for (const p of paths) for (const f of filesIn(p)) add(f.normalize('NFC'), path.relative(path.dirname(p), f));

  const pages = [...paths.filter((p) => (fs.statSync(p).isDirectory() ? fs.existsSync(path.join(p, 'index.html')) : p.endsWith('.html'))).map((p) => ({ path: p })), ...(url ? [{ url }] : [])];
  const drawn = []; const painted = new Map(); let seenAt = 0;
  recording = true;
  try {
    for (const one of pages) {
      await open(one);
      const start = urlOf();
      await cdp('DOM.enable'); await cdp('CSS.enable');
      for (const look of looks.length ? looks : ['']) for (const mode of ['dark', 'light']) {
        await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode }] });
        await load(new URL(look, start).href); await sleep(400);
        await run(page.CALM); await run(page.SETTLED);
        for (const press of [null, ...clicks]) {
          if (press !== null) { await DO.click({ words: [press] }).catch((e) => { throw new Error(`${look || '첫 화면'}: ${e.message}`); }); await run(page.CALM); }
          const rows = await run(page.SEEN); seenAt++;
          for (const r of rows) { const source = await sourceOf(r).catch(() => ''); drawn.push({ ...r, source, where: `${r.where} ${r.prop}${r.n > 1 ? ` (${r.n}곳)` : ''} · ${mode === 'dark' ? '어두움' : '밝음'}${look ? ` ${look}` : ''}${press === null ? '' : ` · 누름 ${press}`}` }); }
        }
        for (const [text, at] of await run(page.DRAWN)) if (!painted.has(text)) painted.set(text, at);
      }
      if (target.kind === 'folder') for (const f of used) if (READS.test(f)) add(f, path.relative(target.root.normalize('NFC'), f));
    }
  } finally {
    recording = false;
    if (win) { await cdp('CSS.disable').catch(() => undefined); await cdp('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined); }
  }

  const written = [...findInCss(decls, known), ...code];
  const colors = (text) => colorsIn(text).map((c) => c.text);
  // 그림의 목록은 같은 폴더의 pictures.js 에만 통한다. 한 테마의 그림 색이 다른 테마로 넘어가지 않게.
  const art = read.flatMap((r, i) => r.pictures.map((text) => ({ kind: 'color', text, dir: path.dirname(files[i]).normalize('NFC') })));
  const artDir = new Map([...label].filter(([file]) => /^pictures\.[mc]?[jt]s$/.test(path.basename(file))).map(([file, name]) => [name, path.dirname(file)]));
  const basis = [
    ...values.flatMap((v) => (v.kind === 'color' ? colors(v.value).map((text) => ({ kind: 'color', text, name: v.name, value: v.value, scope: v.scope })) : v.kind ? [{ kind: v.kind, text: v.value, name: v.name, value: v.value, scope: v.scope }] : [])),
    ...allowed.map((a) => ({ ...a, name: null })),
  ];
  const shown = drawn.flatMap((d) => (d.kind === 'color' ? colorsIn(d.text).map((c) => ({ ...d, ...c })) : [d]));
  const paints = [...painted].map(([text, at]) => ({ kind: 'color', text, at }));
  const envs = envsOf(values, decls.filter((d) => d.prop.startsWith('--')));
  // em 은 둘레의 글자 크기에 달려 있어 적힌 글로만 견준다. 그려진 값은 따로 센다.
  const loose = (i) => /[\d.]em\b/.test(i.text) || (i.kind === 'text' && i.text.endsWith('%'));
  const items = [...new Map([...basis, ...art, ...written, ...shown, ...paints].map((i) => [`${i.kind} ${i.text}`, { kind: i.kind, text: i.text }])).values()];
  const solved = await solve(envs.length ? envs.map((e) => e.vars) : [[]], items);
  const keys = new Map(items.map((i, n) => [`${i.kind} ${i.text}`, loose(i) ? [i.text] : solved.map((s) => s[n])]));
  const keysOf = (i) => { const k = [...new Set(keys.get(`${i.kind} ${i.text}`).filter(Boolean))]; return i.text.includes('var(') ? k : k.slice(0, 1); };

  const base = Object.fromEntries(Object.keys(KINDS).map((k) => [k, []])); const fine = new Set();
  for (const b of basis) {
    const all = keys.get(`${b.kind} ${b.text}`);
    for (const key of new Set(b.scope ? (all.length > 1 ? spotsOf(envs, b).map((i) => all[i]) : all) : [keysOf(b)[0]])) {
      if (!key) continue;
      fine.add(`${b.kind} ${key}`); if (b.name) base[b.kind].push({ name: b.name, key });
    }
  }
  const artKeys = new Set(art.flatMap((a) => [`${a.dir} ${keysOf(a)[0]}`, ` ${keysOf(a)[0]}`]));
  const rows = new Map(); let typed = 0;
  const miss = (i, where) => {
    const found = keysOf(i);
    // 색 이름이 아닌 낱말과, js 가 정하는 변수라 지금 풀 수 없는 것은 넘긴다. 그려진 쪽이 잡는다.
    if (!found.length && (i.word || i.text.includes('var('))) return;
    const bad = found.length ? found.find((k) => !fine.has(`${i.kind} ${k}`)) : i.text;
    if (bad === undefined) { if (where === 'written' && !i.text.includes('var(') && base[i.kind].some((b) => b.key === found[0])) typed++; return; }
    if (i.kind === 'color' && artKeys.has(`${where === 'drawn' ? '' : artDir.get(i.file)} ${bad}`)) return;
    const id = `${i.kind} ${bad}`;
    if (!rows.has(id)) rows.set(id, { kind: i.kind, key: found.length || loose(i) ? bad : null, text: i.text, written: [], drawn: [] });
    rows.get(id)[where].push(i);
  };
  for (const w of written) miss(w, 'written');
  for (const d of shown) miss(d, 'drawn');
  const mixed = [...new Map(paints.map((p) => [keysOf(p)[0], p])).entries()].filter(([key]) => key && !fine.has(`color ${key}`) && !rows.has(`color ${key}`)).map(([key, p]) => ({ key, at: p.at.replace(/^https?:\/\/[^/]+\//, '') || '자리 모름' }));
  const where = `본 것: 파일 ${label.size}개${seenAt ? `, 화면 ${seenAt}번(어두움과 밝음)` : ', 그려진 화면 없음(적힌 것만)'}`;
  for (const r of rows.values()) r.picture = r.written.length > 0 && r.written.every((w) => artDir.has(w.file));
  const { text, sum } = report({ rows: [...rows.values()], base, mixed, typed, where, all });
  return { said: text, bad: sum };
}

/** 보이지 않는 빈 창에서 푼다. 보고 있는 화면의 스타일이 섞이지 않는다. */
async function solve(envs, items) {
  const box = new BrowserWindow({ show: false, width: size[0], height: size[1], webPreferences: { sandbox: true, backgroundThrottling: false } });
  try { await box.loadURL('about:blank'); return await box.webContents.executeJavaScript(call(page.RESOLVE, envs, items)); } finally { box.destroy(); }
}

// ── 명령 ────────────────────────────────────────────────────────────

/** 조회를 기다리는 화면은 늦게 그려진다. 나올 때까지 3초 기다린다. */
async function patient(code) {
  for (let i = 0; ; i++) { const r = await run(code); if (!r.error || i >= 15) return r; await sleep(200); }
}

async function aim(what) {
  const at = pointOf(what) ?? await patient(call(page.AIM, what));
  if (at.error) throw new Error(at.error);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
  return at;
}
const said = (at) => (at.name ? `${at.name} 「${at.text}」` : `${at.x},${at.y}`);
const after = async (text, before) => {
  await sleep(250); await run(page.SETTLED).catch(() => undefined);
  const n = problems.length - before;
  return n > 0 ? `${text}\n새 오류 ${n}개: app-preview errors` : text;
};

const DO = {
  async open(a) {
    if (a.theme) nativeTheme.themeSource = a.theme;
    if (a.path || a.url) early = a.before ?? '';
    if (a.size) { size = a.size; win?.setSize(...size); }
    if (a.show !== undefined) { shown = a.show; if (win) applyShown(); }
    if (a.path || a.url) await open(a);
    if (!win) throw new Error('띄운 것이 없다. 폴더나 html 이나 주소를 준다');
    await run(page.SETTLED);
    return { said: DO.status().said };
  },
  async shot(a) { if (!win) throw new Error('띄운 것이 없다'); return { png: await shot(a.wait), said: look.options.vibrancy ? '비치는 재질은 안 담김(고른 색으로 대신 칠함)' : '' }; },
  async click({ words: [what] }) {
    const n = problems.length; const at = await aim(what);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
    return { said: await after(`눌렀다: ${said(at)}`, n) };
  },
  async hover({ words: [what] }) { const n = problems.length; const at = await aim(what); return { said: await after(`올렸다: ${said(at)}`, n) }; },
  async select({ words: [what, want] }) {
    const n = problems.length; const r = await patient(call(page.CHOOSE, what, want));
    if (r.error) throw new Error(r.error);
    return { said: await after(`골랐다: ${r.text}`, n) };
  },
  async type({ words }) {
    const n = problems.length;
    if (!(await run(page.FOCUSED)).types) throw new Error('글을 넣을 칸을 먼저 누른다');
    await cdp('Input.insertText', { text: words.join(' ') });
    return { said: await after('넣었다', n) };
  },
  async key({ words }) {
    const n = problems.length; const keys = words.map(keyOf);
    for (const k of keys) {
      // 고르는 칸에서 키를 치면 맥의 목록이 사용자 화면에 뜬다.
      if (k.key !== 'Tab' && (await run(page.FOCUSED)).select) throw new Error('고르는 칸에 있다. app-preview select 로 고른다');
      await cdp('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined });
    }
    return { said: await after(`쳤다: ${words.join(' ')}`, n) };
  },
  async eval({ words }) { const v = await run(words.join(' ')); return { said: typeof v === 'string' ? v : JSON.stringify(v, null, 1) ?? 'undefined' }; },
  check,
  /** 가만히 두고 그 사이 쓴 CPU 를 잰다. 제품의 창처럼 덮이면 멈추게 하고, 끝나면 되돌린다. */
  async cpu({ seconds = 60, mood }) {
    const wc = win.webContents;
    const focus = (enabled) => cdp('Emulation.setFocusEmulationEnabled', { enabled });
    if (mood === 'back') { await focus(false); wc.blur?.(); }
    // 초점 흉내를 켜 두면 덮여도 보인다고 답한다
    if (mood === 'covered') { await focus(false); wc.setBackgroundThrottling(true); win.hide(); }
    try {
      await sleep(3_000); // 띄우고 바꾸느라 바빴던 것이 가라앉는다
      const seen = await run('[document.visibilityState, document.hasFocus() ? "앞" : "뒤"].join(" ")');
      const before = app.getAppMetrics(); const from = performance.now();
      await sleep(seconds * 1_000);
      const { total, parts } = cpuOf(before, app.getAppMetrics(), performance.now() - from);
      return { said: [`CPU ${total.toFixed(2)}% (코어 하나가 100%, ${seconds}초, ${seen})`, ...parts.map((p) => `  ${p.type} ${p.percent.toFixed(2)}%`)].join('\n') };
    } finally {
      if (mood === 'covered') { wc.setBackgroundThrottling(false); win.showInactive(); applyShown(); }
      if (mood) await focus(true);
    }
  },
  /**
   * 창을 끄는 것처럼 크기를 이어 바꾸며 장 사이 시간을 잰다. 멈춘 뒤 한 번 다시 그리는 것은 따로 적는다.
   * 캔버스는 GPU 과정이 그려 장 사이에 안 잡히므로 그동안 쓴 CPU 도 적는다.
   */
  async drag({ seconds = 4 }) {
    const from = win.getSize(); const [minW, minH] = win.getMinimumSize();
    const to = [Math.max(minW, Math.round(from[0] * .7)), Math.max(minH, Math.round(from[1] * .8))];
    await run(`(() => { const d = window.__drag = { gaps: [], after: null, last: performance.now(), on: true }; const f = (t) => { (d.after ?? d.gaps).push(t - d.last); d.last = t; if (d.on) requestAnimationFrame(f); }; requestAnimationFrame(f); })()`);
    const before = app.getAppMetrics(); const start = performance.now(); let k = 0;
    while (k < 1) { k = Math.min(1, (performance.now() - start) / (seconds * 1_000)); win.setSize(...dragAt(from, to, k)); await sleep(8); }
    const { total, parts } = cpuOf(before, app.getAppMetrics(), performance.now() - start);
    await run('window.__drag.after = []'); await sleep(700);
    const { gaps, after } = JSON.parse(await run('(() => { const d = window.__drag; d.on = false; return JSON.stringify({ gaps: d.gaps.slice(2), after: d.after }); })()'));
    return { said: `끄는 동안 ${from.join('x')} ↔ ${to.join('x')}: ${gapsOf(gaps)}\n그동안 CPU ${total.toFixed(0)}% (${parts.filter((q) => q.percent >= 1).map((q) => `${q.type} ${q.percent.toFixed(0)}`).join(', ')})\n멈춘 뒤 0.7초: ${gapsOf(after)}` };
  },
  errors() { return { said: problems.length ? problems.join('\n') : '오류 없음' }; },
  status() {
    if (!win) return { said: '띄운 것이 없다' };
    return { said: [
      `${decodeURIComponent(win.webContents.getURL())}`,
      `창 ${win.getSize().join('x')} 안 ${win.getContentSize().join('x')} ${nativeTheme.shouldUseDarkColors ? '어두움' : '밝음'}${CALM ? ' 동작 줄임' : ''} ${shown ? '보임' : '안 보임'} 오류 ${problems.length}개`,
      `화면 기록 허락: ${systemPreferences.getMediaAccessStatus('screen')}`,
    ].join('\n') };
  },
  stop() { if (USERS) throw new Error('사용자가 보는 창이라 끄지 않는다'); setTimeout(() => leave('--stop'), 50); return { said: '껐다' }; },
};

let turn = Promise.resolve();
const inTurn = (job) => { const p = turn.then(job); turn = p.catch(() => undefined); return p; };
let idle = null;
const touch = () => { clearTimeout(idle); if (!USERS) idle = setTimeout(() => leave('30분 동안 쓰지 않았다'), IDLE_MS); };

const server = http.createServer(async (req, res) => {
  const answer = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  // 이름을 바꿔 들어온 다른 누리집의 요청을 막는다.
  if (!['127.0.0.1', 'localhost'].includes((req.headers.host ?? '').split(':')[0])) return answer(403, 'text/plain', '');
  if (req.method === 'POST' && req.url === '/__do') {
    if (req.headers['x-app-preview'] !== '1') return answer(403, 'text/plain', '');
    touch();
    let body = ''; for await (const c of req) body += c;
    try {
      const a = JSON.parse(body);
      if (!Object.hasOwn(DO, a.command)) throw new Error(`모르는 명령: ${a.command}`);
      if (!win && !['open', 'check', 'stop', 'status'].includes(a.command)) throw new Error('띄운 것이 없다. 폴더나 html 이나 주소를 먼저 준다');
      const { png, said: text, bad } = await inTurn(() => DO[a.command](a));
      return answer(200, 'application/json', JSON.stringify({ said: text, png: png?.toString('base64'), bad }));
    } catch (e) { return answer(400, 'application/json', JSON.stringify({ error: e.message })); }
  }
  const file = target?.kind === 'folder' ? resolveInside(target.root, req.url) : null;
  if (!file) return answer(404, 'text/plain', '');
  used.add(file.normalize('NFC'));
  fs.readFile(file, (err, data) => {
    if (err) { if (!req.url.startsWith('/favicon')) note(`파일이 없다: ${short(`http://x${req.url}`)}`); return answer(404, 'text/plain', ''); }
    const type = TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';
    answer(200, /^text|json|javascript/.test(type) ? `${type};charset=utf-8` : type, data);
  });
});

if (!STATE || !app.requestSingleInstanceLock()) app.exit(0);
else app.whenReady().then(() => {
  // 여러 창을 한꺼번에 끄는 pkill 도 이 신호를 보낸다.
  process.on('SIGTERM', () => { if (USERS) fs.writeSync(1, `${new Date().toLocaleString('sv')} 끄라는 신호를 받았지만 사용자의 창이라 두었다\n`); else leave('끄라는 신호'); });
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest((d, done) => { const ok = allowed(d.url); if (!ok) note(`막은 주소: ${d.url.slice(0, 200)}`); done({ cancel: !ok }); });
  ses.setPermissionRequestHandler((_w, _p, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', (e) => e.preventDefault());
  // 제품의 preload 가 묻는 것들. 업데이트와 로그인 항목은 없는 것으로 답한다.
  for (const name of ['update:get-state', 'update:apply', 'app:login-item:get', 'app:login-item:set']) ipcMain.handle(name, () => null);
  // 답이 없으면 화면이 선다(sendSync). 언어는 앱이 정하지 않고 화면이 고르게 둔다.
  ipcMain.on('app:language:get', (event) => { event.returnValue = null; });
  ipcMain.handle('app:brightness:get', () => nativeTheme.themeSource);
  ipcMain.handle('app:brightness:set', (_event, mode) => { nativeTheme.themeSource = mode; return mode; });
  server.listen(0, '127.0.0.1', () => { port = server.address().port; touch(); fs.writeFileSync(STATE, JSON.stringify({ port, pid: process.pid, calm: CALM, browser: BROWSER })); });
  app.on('exit', () => fs.rmSync(STATE, { force: true }));
  process.on('exit', () => fs.rmSync(STATE, { force: true }));
}).catch((e) => { console.error(e); app.exit(1); });
app.on('window-all-closed', () => undefined);
