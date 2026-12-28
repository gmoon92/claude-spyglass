/**
 * server-child.test.js — 앱이 띄우는 서버 프로세스: 준비 전에 실패하면 바로 알고, 앱과 떨어진 프로세스로 뜬다.
 *
 * 배경(4.16.2 실측): 앱이 서버를 `start` 로 띄우면 `start` 가 `serve` 를 detached 로 다시 띄우고 0.1초 만에 끝나,
 *   포트가 막혀 `serve` 가 0.3초 만에 exit 1("Is port … in use?")로 끝나도 앱은 30초를 채운 뒤 "did not become ready" 만 보였다.
 *   그래서 앱은 `serve` 를 직접 띄워 준비 전 종료를 바로 안다.
 * 5.0.2: 앱은 보기 전용 — `serve` 를 앱과 다른 프로세스 그룹으로 띄우고 출력은 파일로 보낸다(앱 종료에 같이 꺼지지 않게).
 *   앱 단위의 종료·다시 붙기·업데이트 교체는 server-process.test.js 가 가짜 앱으로 확인한다.
 *
 * 가짜 서버(FAKE)는 daemon.ts serve 를 흉내 낸다: 그 자리에서 listen. 포트가 막히면 실제 서버처럼 Bun.serve 의 EADDRINUSE 로 exit 1.
 */
import { afterAll, describe, expect, it } from 'bun:test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SERVER_COMMAND, createOutputTail, fileOutputTail, spawnDetachedServer, stopChild, waitUntilReady } from '../main/server-child.js';

const DIR = mkdtempSync(path.join(tmpdir(), 'spyglass-server-child-'));
const FAKE = path.join(DIR, 'fake-server.js');
writeFileSync(FAKE, `
const [, port] = process.argv.slice(2);
console.log('[Server] booting');
console.log('cwd ' + process.cwd());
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

  it('serve 로 띄우면 준비를 기다리고, 준비 실패로 끌 때(stopChild)는 서버도 꺼진다', async () => {
    const port = await freePort();
    const { child, tail } = launch(SERVER_COMMAND, port);
    await ready(child, tail, port);
    expect(await probeOf(port)()).toBe(true);
    await stopChild(child, 2000);
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
    expect(await probeOf(port)()).toBe(false);
  });
});

describe('spawnDetachedServer — 앱과 떨어진 프로세스', () => {
  const pgid = (pid) => Number(execFileSync('/bin/ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).trim());

  it('자기 프로세스 그룹으로 뜨고, 출력은 앱 파이프가 아니라 파일로 간다(띄울 때마다 비운다)', async () => {
    const port = await freePort();
    const out = path.join(DIR, 'detached.log');
    writeFileSync(out, 'previous server output\n');
    const { child, tail } = spawnDetachedServer({ cmd: process.execPath, args: [FAKE, SERVER_COMMAND, String(port)], env: process.env, outputFile: out });
    leftovers.push(child.pid);
    try {
      await ready(child, tail, port);
      expect(child.stdout).toBeNull();
      expect(child.stderr).toBeNull();
      expect(pgid(child.pid)).toBe(child.pid);
      expect(pgid(child.pid)).not.toBe(pgid(process.pid));
      const text = readFileSync(out, 'utf8');
      expect(text).toContain(`[Server] Running on ${port}`);
      expect(text).not.toContain('previous server output');
      expect(text).toContain(`cwd ${realpathSync(DIR)}\n`); // 앱을 켠 폴더가 아니라 출력 파일의 폴더
      expect(tail.text()).toContain('[Server] booting');
    } finally {
      await stopChild(child, 2000);
    }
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

describe('fileOutputTail', () => {
  it('파일 끝 N 줄과 마지막 오류 줄 — 파일이 없으면 빈 출력', () => {
    const f = path.join(DIR, 'tail.log');
    writeFileSync(f, 'a\nerror: Failed to start server. Is port 45277 in use?\n    code: "EADDRINUSE"\nlast');
    const t = fileOutputTail(f, 2);
    expect(t.text()).toBe('    code: "EADDRINUSE"\nlast');
    expect(fileOutputTail(f).errorLine()).toBe('error: Failed to start server. Is port 45277 in use?');
    expect(fileOutputTail(path.join(DIR, 'missing.log')).text()).toBe('');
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
