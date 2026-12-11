/**
 * server-process.test.js — 앱은 보기 전용(5.0.2): 앱이 띄운 서버도 앱이 끝난 뒤 그대로 돈다.
 *
 * 재현한 문제(5.0.1):
 *   재부팅 뒤 로그인 항목인 앱이 먼저 켜지면 서버가 없으므로 ensureServer 가 `serve` 를 앱의 자식(detached: false,
 *   출력은 앱 파이프)으로 띄웠다. 앱이 끝나면(⌘Q·메뉴 막대 종료·터미널 Ctrl+C) 서버도 같이 꺼져,
 *   프록시(ANTHROPIC_BASE_URL)를 쓰는 모든 Claude 세션의 요청이 실패했다.
 *
 * 방법: 진짜 앱 대신 가짜 앱 프로세스(FAKE_APP)가 server-process.js 를 그대로 불러 ensureServer 를 부른다.
 *   electron 은 Bun 플러그인(ELECTRON_STUB)으로 가짜 `app`(패키징됨·버전은 환경변수)으로 바꾼다.
 *   서버 바이너리는 가짜(`<번들>.app/Contents/Resources/bin/spyglass-server`) — /health·/api/version 에 답하고
 *   run/server.json 에 pid 를 쓴다(진짜 서버 runtime-info.ts 와 같은 자리).
 *   앱 종료는 가짜 앱의 프로세스 그룹 전체에 SIGTERM 을 보내 흉내 낸다 — 앱과 한 그룹에 묶인 자식은 같이 꺼진다.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const DIR = mkdtempSync(path.join(tmpdir(), 'spyglass-server-process-'));
const SERVER_PROCESS = path.join(import.meta.dir, '..', 'main', 'server-process.js');
const STUB_PLUGIN = path.join(DIR, 'electron-stub-plugin.js');
const FAKE_APP = path.join(DIR, 'fake-app.js');

const ELECTRON_STUB_SOURCE = `
export const app = { isPackaged: true, getVersion: () => process.env.FAKE_APP_VERSION };
export default { app };
`;
// 런타임 플러그인은 bare 이름 resolve 를 바꾸지 못한다 — electron 패키지의 진입 파일을 불러올 때 내용을 바꿔 준다.
writeFileSync(STUB_PLUGIN, `
import { plugin } from 'bun';
plugin({
  name: 'electron-stub',
  setup(build) {
    build.onLoad({ filter: /[\\/]electron[\\/]index\\.js$/ }, () => ({ contents: ${JSON.stringify(ELECTRON_STUB_SOURCE)}, loader: 'js' }));
  },
});
`);
// 가짜 앱 — ensureServer 결과를 한 줄 JSON 으로 알리고, 끝내라는 신호가 올 때까지 앱처럼 살아 있다.
writeFileSync(FAKE_APP, `
process.resourcesPath = process.env.FAKE_RESOURCES;
const { ensureServer } = await import(${JSON.stringify(SERVER_PROCESS)});
try {
  const r = await ensureServer({ port: Number(process.env.FAKE_PORT), host: '127.0.0.1' });
  console.log(JSON.stringify({ ok: true, mode: r.mode }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
}
setInterval(() => {}, 1000);
`);

/** 가짜 서버 바이너리 — 앱 번들 안 자리(…/X.app/Contents/Resources/bin/spyglass-server)에 만든다. */
function makeBundle(name) {
  const resources = path.join(DIR, `${name}.app`, 'Contents', 'Resources');
  mkdirSync(path.join(resources, 'bin'), { recursive: true });
  const bin = path.join(resources, 'bin', 'spyglass-server');
  writeFileSync(bin, `#!${process.execPath}
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
const port = Number(process.env.SPYGLASS_SERVER_PORT);
const host = process.env.SPYGLASS_SERVER_HOST;
const version = process.env.SPYGLASS_APP_VERSION;
console.log('[Server] booting ' + version);
Bun.serve({ port, hostname: host, fetch(req) {
  const url = new URL(req.url);
  if (url.pathname === '/health') return new Response('ok');
  if (url.pathname === '/api/version') return Response.json({ data: { currentVersion: version, updateChannel: process.env.SPYGLASS_UPDATE_CHANNEL } });
  return new Response(String(process.pid));
} });
const run = path.join(process.env.SPYGLASS_HOME, 'run');
mkdirSync(run, { recursive: true });
// 진짜 서버 runtime-info.ts 처럼 앱이 띄운 서버는 띄울 때의 번들 경로(appBundle)를 적는다(5.1 C2).
const appBundle = process.env.SPYGLASS_APP_BUNDLE;
writeFileSync(path.join(run, 'server.json'), JSON.stringify({ port, host, pid: process.pid, version, ...(appBundle ? { appBundle } : {}) }));
console.log('[Server] Running on ' + port);
process.on('SIGTERM', () => { try { unlinkSync(path.join(run, 'server.json')); } catch {} process.exit(0); });
`);
  chmodSync(bin, 0o755);
  return resources;
}

const leftovers = new Set();
afterAll(() => {
  for (const pid of leftovers) { try { process.kill(pid, 'SIGKILL'); } catch { /* 이미 종료 */ } }
  rmSync(DIR, { recursive: true, force: true });
});

function freePort() {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
async function health(port) {
  try { return (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; }
}
async function serverPid(port) {
  return Number(await (await fetch(`http://127.0.0.1:${port}/`)).text());
}
async function serverVersion(port) {
  return (await (await fetch(`http://127.0.0.1:${port}/api/version`)).json()).data.currentVersion;
}
function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}
async function until(fn, ms = 5000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
}

/**
 * 가짜 앱을 띄우고 ensureServer 결과를 기다린다. detached 로 띄워 가짜 앱이 자기 프로세스 그룹의 장이 된다
 * (Dock·로그인 항목으로 뜬 앱, 터미널에서 띄운 desktop:dev 와 같은 모양).
 */
async function startApp({ home, resources, port, version }) {
  const app = spawn(process.execPath, ['--preload', STUB_PLUGIN, FAKE_APP], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SPYGLASS_HOME: home, FAKE_RESOURCES: resources, FAKE_PORT: String(port), FAKE_APP_VERSION: version },
  });
  leftovers.add(app.pid);
  let out = '';
  let err = '';
  app.stderr.on('data', (c) => { err += c; });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`fake app gave no result\nstdout:${out}\nstderr:${err}`)), 20_000);
    app.stdout.on('data', (c) => {
      out += c;
      const line = out.split('\n').find((l) => l.startsWith('{'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
    });
    app.once('exit', (code) => { clearTimeout(timer); reject(new Error(`fake app exited ${code}\nstdout:${out}\nstderr:${err}`)); });
  });
  return { app, result };
}

/** 앱 종료 — 앱 프로세스 그룹 전체에 SIGTERM(터미널 Ctrl+C·앱 종료 때 앱과 한 그룹인 자식이 받는 신호). */
async function quitApp(app) {
  const exited = new Promise((r) => (app.exitCode !== null ? r() : app.once('exit', r)));
  try { process.kill(-app.pid, 'SIGTERM'); } catch { /* 이미 종료 */ }
  await exited;
  leftovers.delete(app.pid);
}

function newHome() {
  const home = mkdtempSync(path.join(DIR, 'home-'));
  return home;
}

describe('앱은 보기 전용 — 앱이 띄운 서버는 앱 종료와 무관하게 돈다', () => {
  it('재현 — 앱이 서버를 띄운 뒤 앱이 끝나도 서버가 응답한다', async () => {
    const home = newHome();
    const resources = makeBundle('Repro');
    const port = await freePort();
    const { app, result } = await startApp({ home, resources, port, version: '5.0.2' });
    expect(result).toEqual({ ok: true, mode: 'spawned' });
    const pid = await serverPid(port);
    leftovers.add(pid);

    await quitApp(app);
    await new Promise((r) => setTimeout(r, 500)); // 신호를 받은 서버가 끝날 시간
    expect(alive(pid)).toBe(true);
    expect(await health(port)).toBe(true);
  }, 30_000);

  it('앱을 다시 켜면 남아 있는 서버에 바로 붙는다(새로 띄우지 않는다)', async () => {
    const home = newHome();
    const resources = makeBundle('Reattach');
    const port = await freePort();
    const first = await startApp({ home, resources, port, version: '5.0.2' });
    const pid = await serverPid(port);
    leftovers.add(pid);
    await quitApp(first.app);

    const t0 = Date.now();
    const second = await startApp({ home, resources, port, version: '5.0.2' });
    expect(second.result).toEqual({ ok: true, mode: 'attached' });
    expect(Date.now() - t0).toBeLessThan(10_000); // 포트 충돌·30초 대기 없음
    expect(await serverPid(port)).toBe(pid);
    await quitApp(second.app);
    expect(await health(port)).toBe(true);
  }, 40_000);

  it('업데이트 — 옛 앱 번들(지워진 경로 포함)이 남긴 옛 버전 서버는 새 앱이 멈추고 새 번들 서버로 바꾼다', async () => {
    const home = newHome();
    const oldResources = makeBundle('Old');
    const newResources = makeBundle('New');
    const port = await freePort();
    const old = await startApp({ home, resources: oldResources, port, version: '5.0.1' });
    const oldPid = await serverPid(port);
    leftovers.add(oldPid);
    await quitApp(old.app);
    expect(await serverVersion(port)).toBe('5.0.1');
    // cask 교체처럼 옛 번들이 디스크에서 사라져도 도는 서버의 명령줄은 옛 번들 경로 그대로다.
    rmSync(path.join(DIR, 'Old.app'), { recursive: true, force: true });

    const next = await startApp({ home, resources: newResources, port, version: '5.0.2' });
    expect(next.result).toEqual({ ok: true, mode: 'spawned' });
    expect(await until(() => !alive(oldPid))).toBe(true);
    expect(await serverVersion(port)).toBe('5.0.2');
    const newPid = await serverPid(port);
    leftovers.add(newPid);
    await quitApp(next.app);
    expect(await health(port)).toBe(true);
  }, 60_000);

  // 5.1 C2 조건(msg_7a2d4a2220ee): 앱을 옮기면(다운로드 → 응용 프로그램) 옛 번들 경로를 지켜보던 서버는 120초 뒤 스스로 내려간다.
  //   옮긴 앱을 그 안에 다시 열면 옛 서버에 붙으면 안 된다(곧 내려가 기록이 끊김) — 번들 경로가 다르면 교체한다.
  it('앱을 옮겨 다시 열면 — 옛 번들 경로의 서버(같은 버전)를 멈추고 옮긴 번들 서버로 바꾼다', async () => {
    const home = newHome();
    const before = makeBundle('Downloads');
    const after = makeBundle('Applications');
    const port = await freePort();
    const first = await startApp({ home, resources: before, port, version: '5.1.0' });
    expect(first.result).toEqual({ ok: true, mode: 'spawned' });
    const oldPid = await serverPid(port);
    leftovers.add(oldPid);
    expect(JSON.parse(readFileSync(path.join(home, 'run', 'server.json'), 'utf8')).appBundle).toBe(path.join(realpathSync(DIR), 'Downloads.app')); // realpath(/var → /private/var)
    await quitApp(first.app);
    rmSync(path.join(DIR, 'Downloads.app'), { recursive: true, force: true }); // 옮김 = 옛 자리에서 사라짐

    const moved = await startApp({ home, resources: after, port, version: '5.1.0' });
    expect(moved.result).toEqual({ ok: true, mode: 'spawned' });
    expect(await until(() => !alive(oldPid))).toBe(true);
    const newPid = await serverPid(port);
    leftovers.add(newPid);
    expect(JSON.parse(readFileSync(path.join(home, 'run', 'server.json'), 'utf8')).appBundle).toBe(path.join(realpathSync(DIR), 'Applications.app'));
    await quitApp(moved.app);
    expect(await health(port)).toBe(true); // 기록이 이어진다
  }, 60_000);

  it('앱을 옮긴 뒤 옛 서버가 이미 내려갔으면 — 옮긴 앱이 새로 띄운다', async () => {
    const home = newHome();
    const before = makeBundle('Downloads2');
    const after = makeBundle('Applications2');
    const port = await freePort();
    const first = await startApp({ home, resources: before, port, version: '5.1.0' });
    const oldPid = await serverPid(port);
    leftovers.add(oldPid);
    await quitApp(first.app);
    process.kill(oldPid, 'SIGTERM'); // 번들이 사라진 채 120초 — 서버가 스스로 내려간 상태
    await until(async () => !(await health(port)));

    const moved = await startApp({ home, resources: after, port, version: '5.1.0' });
    expect(moved.result).toEqual({ ok: true, mode: 'spawned' });
    leftovers.add(await serverPid(port));
    await quitApp(moved.app);
    expect(await health(port)).toBe(true);
  }, 40_000);

  it('준비 전에 서버가 끝나면(포트 사용 중) 바로 실패하고 서버 출력 끝을 오류에 담는다', async () => {
    const blocker = createHttpServer((_q, res) => { res.statusCode = 404; res.end(); }).listen(0, '127.0.0.1');
    await new Promise((r) => blocker.once('listening', r));
    const port = blocker.address().port;
    try {
      const t0 = Date.now();
      const { app, result } = await startApp({ home: newHome(), resources: makeBundle('Blocked'), port, version: '5.0.2' });
      expect(result.ok).toBe(false);
      expect(Date.now() - t0).toBeLessThan(15_000);
      expect(result.error).toContain(`before it was ready on 127.0.0.1:${port}`);
      expect(result.error).toMatch(/server output[\s\S]*(EADDRINUSE|in use)/i);
      await quitApp(app);
    } finally {
      blocker.close();
    }
  }, 30_000);

  it('앱이 띄운 서버의 출력은 데이터 폴더의 한 파일에 남고, 다시 띄울 때 비우고 새로 쓴다', async () => {
    const home = newHome();
    const resources = makeBundle('Output');
    const port = await freePort();
    const { app } = await startApp({ home, resources, port, version: '5.0.2' });
    const pid = await serverPid(port);
    leftovers.add(pid);
    await quitApp(app);
    const file = path.join(home, 'run', 'app-server.log');
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('[Server] Running on');

    process.kill(pid, 'SIGTERM');
    await until(async () => !(await health(port)));
    writeFileSync(file, 'stale line from the previous server\n');
    const again = await startApp({ home, resources, port, version: '5.0.2' });
    leftovers.add(await serverPid(port));
    await quitApp(again.app);
    expect(readFileSync(file, 'utf8')).not.toContain('stale line');
  }, 40_000);
});
