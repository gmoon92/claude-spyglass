/**
 * server-child.test.js — 앱이 띄운 서버의 수명(4.16.2): 앱 종료 때 꺼지고, 준비 전에 실패하면 바로 안다.
 *
 * 재현한 문제(샌드박스 실측):
 *   - 앱이 서버를 `start` 로 띄우면 `start` 가 `serve` 를 detached 로 다시 띄우고 0.1초 만에 끝난다.
 *     앱이 쥔 자식은 사라지고 실제 서버는 PPID 1 로 남아, 앱을 종료해도 서버가 계속 돌았다.
 *   - 포트가 막혀 `serve` 가 0.3초 만에 exit 1("Is port … in use?")로 끝나도, 앱은 30초를 채운 뒤
 *     "did not become ready" 만 보였다.
 *
 * 가짜 서버(FAKE)는 daemon.ts 의 두 명령을 흉내 낸다: serve = 그 자리에서 listen, start = serve 를 detached 로 띄우고 종료.
 * 포트가 막히면 serve 는 실제 서버처럼 Bun.serve 의 EADDRINUSE 로 exit 1 한다.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SERVER_COMMAND, createOutputTail, stopChild, waitUntilReady } from '../main/server-child.js';

const DIR = mkdtempSync(path.join(tmpdir(), 'spyglass-server-child-'));
const FAKE = path.join(DIR, 'fake-server.js');
writeFileSync(FAKE, `
import { spawn } from 'node:child_process';
const [cmd, port] = process.argv.slice(2);
if (cmd === 'start') {
  spawn(process.execPath, [import.meta.path, 'serve', port], { detached: true, stdio: 'ignore' }).unref();
  console.log('[Server] Started — manual mode');
  process.exit(0);
}
console.log('[Server] booting');
Bun.serve({ port: Number(port), hostname: '127.0.0.1', fetch: () => new Response(String(process.pid)) });
console.log('[Server] Running on ' + port);
process.on('SIGTERM', () => process.exit(0));
`);
const leftovers = [];
afterAll(() => {
  for (const pid of leftovers) { try { process.kill(pid, 'SIGKILL'); } catch { /* 이미 종료 */ } }
  rmSync(DIR, { recursive: true, force: true });
});

function freePort() {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
const probeOf = (port) => async () => {
  try { return (await fetch(`http://127.0.0.1:${port}/`)).ok; } catch { return false; }
};
function launch(cmd, port) {
  const child = spawn(process.execPath, [FAKE, cmd, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  const tail = createOutputTail();
  child.stdout.on('data', (c) => tail.push(c));
  child.stderr.on('data', (c) => tail.push(c));
  return { child, tail };
}
const ready = (child, tail, port, timeoutMs = 5000) =>
  waitUntilReady({ probe: probeOf(port), child, tail, timeoutMs, intervalMs: 50, label: `127.0.0.1:${port}` });

describe('서버 명령', () => {
  it('앱은 serve 로 띄운다(start 는 데몬화 후 끝나 자식을 쥘 수 없다)', () => {
    expect(SERVER_COMMAND).toBe('serve');
    const src = readFileSync(path.join(import.meta.dir, '..', 'main', 'server-process.js'), 'utf8');
    expect(src).not.toMatch(/args:\s*\[[^\]]*'start'/);
    expect(src).toContain('SERVER_COMMAND');
  });

  it('재현 — start 로 띄우면 자식을 꺼도 서버가 남는다', async () => {
    const port = await freePort();
    const { child, tail } = launch('start', port);
    await ready(child, tail, port).catch(() => {}); // start 는 곧 끝나므로 준비 전 종료로 실패할 수 있다
    for (let i = 0; i < 40 && !(await probeOf(port)()); i++) await new Promise((r) => setTimeout(r, 50));
    await stopChild(child, 1000);
    const pid = Number(await (await fetch(`http://127.0.0.1:${port}/`)).text());
    leftovers.push(pid);
    expect(await probeOf(port)()).toBe(true); // 이것이 고친 문제 — serve 로 바꾼 이유
  });

  it('serve 로 띄우면 준비를 기다리고, 자식을 끄면 서버도 꺼진다', async () => {
    const port = await freePort();
    const { child, tail } = launch(SERVER_COMMAND, port);
    await ready(child, tail, port);
    expect(await probeOf(port)()).toBe(true);
    await stopChild(child, 2000);
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    expect(await probeOf(port)()).toBe(false);
  });
});

describe('준비 전 실패', () => {
  it('포트가 막혀 서버가 바로 끝나면 기다리지 않고 실패하며, 출력 끝(포트 사용 중)을 오류에 담는다', async () => {
    // 다른 프로그램이 포트를 쓰는 경우 — HTTP 로 답하지만 spyglass 가 아니다(실측 때 python http.server 처럼 404).
    const blocker = createHttpServer((_q, res) => { res.statusCode = 404; res.end(); }).listen(0, '127.0.0.1');
    await new Promise((r) => blocker.once('listening', r));
    const port = blocker.address().port;
    try {
      const { child, tail } = launch(SERVER_COMMAND, port);
      const t0 = Date.now();
      const err = await ready(child, tail, port, 30_000).then(() => null, (e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(Date.now() - t0).toBeLessThan(5000); // 30초를 채우지 않는다
      expect(err.message).toContain(`exited (code 1) before it was ready on 127.0.0.1:${port}`);
      expect(err.message).toMatch(/server output[\s\S]*(EADDRINUSE|in use)/i);
      // 원인 줄은 둘째 줄에 — 출력 끝(코드 인용 등)보다 먼저 보인다.
      expect(err.message.split('\n')[1]).toMatch(/^(error|\w*Error):.*(EADDRINUSE|in use)/i);
    } finally {
      blocker.close();
    }
  }, 15_000);

  it('끝나지도 준비되지도 않으면 시간 초과로 실패한다', async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 10000)'], { stdio: 'ignore' });
    try {
      const err = await waitUntilReady({ probe: async () => false, child, timeoutMs: 300, intervalMs: 50, label: 'h:1' }).then(() => null, (e) => e);
      expect(err.message).toBe('spyglass server did not become ready on h:1 within 300ms');
    } finally {
      await stopChild(child, 1000);
    }
  });
});

describe('createOutputTail', () => {
  it('끝 N 줄만 남기고, 줄 중간에서 잘려 들어온 조각을 이어 붙인다', () => {
    const t = createOutputTail(3);
    t.push('a\nb\nc\n');
    t.push('d\ne\n');
    t.push('f');
    expect(t.text()).toBe('d\ne\nf');
    const u = createOutputTail(5);
    u.push('error: Failed to start ser');
    u.push('ver. Is port 45277 in use?\n');
    expect(u.text()).toBe('error: Failed to start server. Is port 45277 in use?');
    u.push('    code: "EADDRINUSE"\n\nBun v1.3.12 (macOS arm64)\n');
    expect(u.errorLine()).toBe('error: Failed to start server. Is port 45277 in use?');
    expect(createOutputTail().errorLine()).toBeNull();
  });
});
