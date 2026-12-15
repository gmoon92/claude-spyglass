/**
 * server-attach-busy.test.js — 서버가 떠 있는데 /health 가 잠깐 느리면 앱이 서버를 새로 띄우다 포트 충돌로 꺼지던 문제(5.1.2).
 *
 * 재현한 문제(2026-12-16, 설치 앱 5.1.2, 기계 부하 load 8~12):
 *   운영 서버가 45277 에서 정상인데(GET /health 0.5~7ms) 앱 시작 때 ensureServer 의 probeHealth 가 1초 시간 초과 한 번으로
 *   "서버 없음" 이라 판단해 `serve` 를 띄웠다. 자식은 EADDRINUSE 로 바로 끝나고 waitUntilReady 가 throw → 시작 실패 창, 앱 꺼짐.
 *
 * 방법: server-process.test.js 와 같은 가짜 앱(electron 은 Bun 플러그인으로 대체)이 ensureServer 를 부른다.
 *   "떠 있는 서버" 는 이 테스트가 연 HTTP 서버 — /health 를 일부러 늦게(또는 앱이 서버를 띄울 때까지) 답한다.
 *   가짜 서버 바이너리는 그 포트에 listen 하다 EADDRINUSE 로 끝난다(진짜 서버와 같은 실패).
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

const DIR = mkdtempSync(path.join(tmpdir(), 'spyglass-attach-busy-'));
const SERVER_PROCESS = path.join(import.meta.dir, '..', 'main', 'server-process.js');
const STUB_PLUGIN = path.join(DIR, 'electron-stub-plugin.js');
const FAKE_APP = path.join(DIR, 'fake-app.js');
const VERSION = '5.1.2';

writeFileSync(STUB_PLUGIN, `
import { plugin } from 'bun';
plugin({
  name: 'electron-stub',
  setup(build) {
    build.onLoad({ filter: /[\\/]electron[\\/]index\\.js$/ }, () => ({
      contents: ${JSON.stringify(`export const app = { isPackaged: true, getVersion: () => '${VERSION}' }; export default { app };`)},
      loader: 'js',
    }));
  },
});
`);
writeFileSync(FAKE_APP, `
process.resourcesPath = process.env.FAKE_RESOURCES;
const { ensureServer } = await import(${JSON.stringify(SERVER_PROCESS)});
try {
  const r = await ensureServer({ port: Number(process.env.FAKE_PORT), host: '127.0.0.1' });
  console.log(JSON.stringify({ ok: true, mode: r.mode }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
}
process.exit(0);
`);

// 가짜 서버 바이너리 — 포트가 이미 쓰이고 있으므로 Bun.serve 가 EADDRINUSE 로 던지고 끝난다.
const RESOURCES = path.join(DIR, 'Spyglass.app', 'Contents', 'Resources');
mkdirSync(path.join(RESOURCES, 'bin'), { recursive: true });
const BIN = path.join(RESOURCES, 'bin', 'spyglass-server');
writeFileSync(BIN, `#!${process.execPath}
Bun.serve({ port: Number(process.env.SPYGLASS_SERVER_PORT), hostname: process.env.SPYGLASS_SERVER_HOST, fetch: () => new Response('spawned') });
`);
chmodSync(BIN, 0o755);

const servers = [];
afterAll(() => {
  for (const s of servers) s.closeAllConnections?.(), s.close();
  rmSync(DIR, { recursive: true, force: true });
});

/**
 * 떠 있는 spyglass 서버 흉내. healthDelay(req) 가 돌려준 ms 만큼 /health 답을 미룬다(null 이면 답하지 않고 붙잡는다).
 * @returns {Promise<number>} 포트
 */
async function runningServer(healthDelay) {
  const server = createServer((req, res) => {
    if (req.url === '/api/version') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: { currentVersion: VERSION, updateChannel: 'packaged' } }));
      return;
    }
    if (req.url === '/health') {
      const wait = healthDelay();
      if (wait === null) return; // 이벤트 루프가 막힌 서버 — 답이 오지 않는다
      setTimeout(() => res.end('ok'), wait);
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server.address().port;
}

async function startApp({ home, port }) {
  const app = spawn(process.execPath, ['--preload', STUB_PLUGIN, FAKE_APP], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, SPYGLASS_HOME: home, FAKE_RESOURCES: RESOURCES, FAKE_PORT: String(port) },
  });
  let out = '';
  let err = '';
  app.stderr.on('data', (c) => { err += c; });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { app.kill('SIGKILL'); reject(new Error(`fake app gave no result\nstdout:${out}\nstderr:${err}`)); }, 25_000);
    app.stdout.on('data', (c) => {
      out += c;
      const line = out.split('\n').find((l) => l.startsWith('{'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
    });
    app.once('exit', (code) => { clearTimeout(timer); reject(new Error(`fake app exited ${code}\nstdout:${out}\nstderr:${err}`)); });
  });
}

describe('떠 있는 서버가 잠깐 느려도 앱은 붙는다(새로 띄우다 포트 충돌로 꺼지지 않는다)', () => {
  it('재현 — /health 가 1초를 넘겨 답하는 서버에 붙는다', async () => {
    const port = await runningServer(() => 1500);
    const result = await startApp({ home: mkdtempSync(path.join(DIR, 'home-')), port });
    expect(result).toEqual({ ok: true, mode: 'attached' });
  }, 30_000);

  it('처음 물을 때 답이 없어 서버를 띄웠는데 EADDRINUSE 로 끝나면 — 다시 물어 살아 있으면 붙는다', async () => {
    const home = mkdtempSync(path.join(DIR, 'home-'));
    // 앱이 서버를 띄우기 전까지는(app-server.log 가 생기기 전) /health 에 답하지 않는다 — 처음 묻기를 모두 놓치게 한다.
    //   띄운 뒤에도 1.5초씩 늦게 답한다 — 자식이 EADDRINUSE 로 먼저 끝난다(사고 때와 같은 순서).
    const port = await runningServer(() => (existsSync(path.join(home, 'run', 'app-server.log')) ? 1500 : null));
    const result = await startApp({ home, port });
    expect(result).toEqual({ ok: true, mode: 'attached' });
  }, 30_000);
});
