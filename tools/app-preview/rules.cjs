/** rules.cjs — app-preview 의 정하는 일만. 창도 파일도 건드리지 않는다. */
const path = require('node:path');

const LIVE_PORT = '45277';
const HERE = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** 이 맥 안의 주소만 연다. 운영 서버는 뺀다. */
function allowed(raw) {
  let url;
  try { url = new URL(raw); } catch { return false; }
  if (['data:', 'blob:', 'devtools:', 'about:'].includes(url.protocol)) return true;
  return ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && HERE.has(url.hostname) && url.port !== LIVE_PORT;
}

const COMMANDS = new Set(['click', 'hover', 'select', 'type', 'key', 'eval', 'errors', 'status', 'check', 'cpu', 'drag', 'help']);
const VALUES = { '--name': 'name', '--size': 'size', '--shot': 'shot', '--window': 'window', '--before': 'before', '--wait': 'wait', '--seconds': 'seconds' };
const LISTS = { '--values': 'values', '--click': 'clicks' };
const THEMES = { '--dark': 'dark', '--light': 'light' };

function parseArgs(argv) {
  const out = { command: 'open', words: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { out.words.push(...argv.slice(i + 1)); break; }
    if (VALUES[a]) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} 뒤에 값이 없다`);
      out[VALUES[a]] = v;
    } else if (LISTS[a]) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} 뒤에 값이 없다`);
      (out[LISTS[a]] ??= []).push(v);
    } else if (a === '--all') out.all = true;
    else if (THEMES[a]) out.theme = THEMES[a];
    else if (a === '--show' || a === '--hide') out.show = a === '--show';
    else if (a === '--back' || a === '--covered') out.mood = a.slice(2);
    else if (a === '--calm') out.calm = true;
    else if (a === '--browser') out.browser = true;
    else if (a === '--stop') out.command = 'stop';
    else if (a === '--help' || a === '-h') out.command = 'help';
    else if (a.startsWith('--')) throw new Error(`모르는 선택: ${a}`);
    else if (out.command === 'open' && !out.words.length && COMMANDS.has(a)) out.command = a;
    else out.words.push(a);
  }
  if (out.size !== undefined) {
    const m = /^(\d{3,4})x(\d{3,4})$/.exec(out.size);
    if (!m) throw new Error('--size 는 1200x762 처럼 준다');
    out.size = [Number(m[1]), Number(m[2])];
  }
  if (out.wait !== undefined) {
    out.wait = Number(out.wait);
    if (!(out.wait >= 0 && out.wait <= 20000)) throw new Error('--wait 는 0~20000(밀리초)이다');
  }
  if (out.seconds !== undefined) {
    out.seconds = Number(out.seconds);
    if (!(out.seconds >= 1 && out.seconds <= 120)) throw new Error('--seconds 는 1~120 이다');
  }
  if (out.name !== undefined && !/^[\w가-힣-]{1,60}$/.test(out.name)) throw new Error('--name 은 글자, 숫자, - 만 쓴다');
  return out;
}

const KEYS = {
  enter: ['Enter', 13, '\r'], tab: ['Tab', 9], escape: ['Escape', 27], backspace: ['Backspace', 8], delete: ['Delete', 46], space: [' ', 32, ' ', 'Space'],
  arrowup: ['ArrowUp', 38], arrowdown: ['ArrowDown', 40], arrowleft: ['ArrowLeft', 37], arrowright: ['ArrowRight', 39],
  home: ['Home', 36], end: ['End', 35], pageup: ['PageUp', 33], pagedown: ['PageDown', 34],
};
const SHORT = { esc: 'escape', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright', return: 'enter' };
const MODIFIERS = { alt: 1, option: 1, ctrl: 2, cmd: 4, meta: 4, shift: 8 };

/** CDP Input.dispatchKeyEvent 에 넣을 값. */
function keyOf(text) {
  const parts = text === '+' ? ['+'] : text.split('+');
  const last = parts.pop();
  let modifiers = 0;
  for (const p of parts) {
    const bit = MODIFIERS[p.toLowerCase()];
    if (!bit) throw new Error(`모르는 키: ${text}`);
    modifiers |= bit;
  }
  const typed = !(modifiers & ~MODIFIERS.shift);
  const low = last.toLowerCase();
  const named = KEYS[SHORT[low] ?? low];
  if (named) return { key: named[0], code: named[3] ?? named[0], windowsVirtualKeyCode: named[1], modifiers, ...(named[2] && typed ? { text: named[2] } : {}) };
  if ([...last].length !== 1) throw new Error(`모르는 키: ${text} (Enter, Esc, Tab, Space, Backspace, Up, Down, Left, Right, Home, End, PageUp, PageDown, 글자 하나, cmd+k)`);
  const code = /[a-z]/i.test(last) ? `Key${last.toUpperCase()}` : /\d/.test(last) ? `Digit${last}` : '';
  return { key: last, code, windowsVirtualKeyCode: code ? last.toUpperCase().charCodeAt(0) : 0, modifiers, ...(typed ? { text: last } : {}) };
}

function pointOf(text) {
  const m = /^(\d{1,4}),(\d{1,4})$/.exec(text);
  return m && { x: Number(m[1]), y: Number(m[2]) };
}

const WINDOW_KEYS = {
  titleBarStyle: (v) => ['default', 'hidden', 'hiddenInset'].includes(v),
  vibrancy: (v) => typeof v === 'string',
  trafficLightPosition: (v) => Number.isFinite(v?.x) && Number.isFinite(v?.y),
  backgroundColor: (v) => typeof v === 'string',
};

function windowOptions(json) {
  const options = {}; const ignored = [];
  for (const [k, v] of Object.entries(json ?? {})) {
    if (WINDOW_KEYS[k]?.(v)) options[k] = v; else ignored.push(k);
  }
  return { options, ignored };
}

/** 주소의 길을 나눠 주는 폴더 안의 파일로. 밖이면 null. */
function resolveInside(root, url) {
  let p;
  try { p = decodeURIComponent(new URL(url, 'http://x').pathname); } catch { return null; }
  const file = path.join(root, p);
  return p.split('/').includes('..') || !file.startsWith(root.endsWith('/') ? root : `${root}/`) ? null : file;
}

/** 빈 그림인가. 가장 많은 색이 아닌 점이 만에 하나도 안 되면 비었다고 본다. */
function plain(bitmap) {
  const dots = new Uint32Array(bitmap.buffer, bitmap.byteOffset, bitmap.byteLength >> 2);
  let most = 0; let lead = 0; let others = 0;
  for (const d of dots) { if (lead === 0) most = d; lead += d === most ? 1 : -1; }
  for (const d of dots) if (d !== most) others++;
  return others < dots.length / 10_000;
}

/**
 * 두 번 읽은 getAppMetrics 에서 그 사이 쓴 CPU(%). 코어 하나가 100 이다. 그 사이 새로 뜬 것은 처음부터, 사라진 것은 세지 않는다.
 * 본 과정은 시험 창을 부리는 일까지 하므로 따로 적는다.
 */
function cpuOf(before, after, ms) {
  const was = new Map(before.map((p) => [p.pid, p.cpu.cumulativeCPUUsage ?? 0]));
  const parts = after.map((p) => ({ type: p.type, percent: Math.max(0, ((p.cpu.cumulativeCPUUsage ?? 0) - (was.get(p.pid) ?? 0)) / (ms / 1000)) * 100 }));
  return { total: parts.reduce((n, p) => n + p.percent, 0), parts };
}

/** 창을 끄는 사람의 손. 0~1 의 때마다 크기를 준다: 줄였다가 늘이고, 빠르기가 처음과 끝에서 느리다. */
function dragAt(from, to, k) {
  const swing = (1 - Math.cos(k * 2 * Math.PI)) / 2;
  return from.map((v, i) => Math.round(v + (to[i] - v) * swing));
}

/** 장 사이 시간을 짧은 글로. 느린 5% 가 두 장(33ms) 안이어야 매끄럽다. */
function gapsOf(gaps) {
  const sorted = [...gaps].sort((a, b) => a - b);
  const at = (q) => (sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0).toFixed(1);
  return `가운데 ${at(.5)}ms, 느린 5% ${at(.95)}ms, 가장 긴 것 ${at(1)}ms (${sorted.length}장)`;
}

/** 앱의 이름과 Electron 을 뺀 User-Agent. 크롬이 보내는 것과 같은 꼴이다. */
const browserAgent = (agent) => agent.replace(/ (?!AppleWebKit\/|Chrome\/|Safari\/)[^ ()]+\/[^ ()]+/g, '');

/** 사용자에게 띄운 창. 명령으로 끄지 않고, 오래 안 써도 그대로 둔다. 사용자가 닫을 때만 꺼진다. */
const isUsers = (name) => name.startsWith('user-');

module.exports = { allowed, browserAgent, cpuOf, dragAt, gapsOf, isUsers, keyOf, parseArgs, plain, pointOf, resolveInside, windowOptions };
