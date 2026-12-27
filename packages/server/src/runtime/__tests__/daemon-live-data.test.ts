/**
 * 운영 폴더를 쓸 수 없는 코드의 `restart` 는 떠 있는 서버를 내리기 전에 그만둔다(storage runtime/live-data-guard).
 * 내린 뒤에 거부하면 운영 서버만 꺼지고 새 서버는 뜨지 않는다.
 *
 * 진짜 서버를 건드리지 않게: 포트는 이 테스트가 연 빈 포트, 「실제 홈」은 임시 폴더다. 띄운 프로세스의 process.kill 은 기록만 하고,
 * 포트가 시험용이 아니면 restart 를 부르지 않는다.
 */

import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const RUNTIME = join(import.meta.dir, '..');
let dir: string;
let running: ReturnType<typeof Bun.serve>;

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-daemon-guard-')));
  running = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('running') });
});
afterAll(() => {
  running.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

it('restart 는 거부되면 떠 있는 서버를 내리지 않고 파일도 남기지 않는다', async () => {
  const home = join(dir, 'home');
  const live = join(home, '.spyglass');
  mkdirSync(live, { recursive: true });
  writeFileSync(join(dir, 'fake-home.ts'), `Bun.plugin({ name: 'fake-home', setup(b) {
    b.onLoad({ filter: /runtime[\\\\/]real-home\\.ts$/ }, () => ({ loader: 'ts', contents: ${JSON.stringify(`export const realUserHome = () => ${JSON.stringify(home)};`)} }));
  } });\n`);
  writeFileSync(join(dir, 'restart.ts'), `
    process.kill = ((pid: number, signal: unknown) => {
      if (signal === 0) throw new Error('이미 끝난 것으로 본다');
      console.log('KILL ' + pid);
      return true;
    }) as typeof process.kill;
    const { PORT, LEGACY_PORTS } = await import(${JSON.stringify(join(RUNTIME, 'config.ts'))});
    if (PORT !== ${running.port} || LEGACY_PORTS.length > 0) throw new Error('시험용 포트가 아니다: ' + PORT);
    const { dispatchDaemonCommand } = await import(${JSON.stringify(join(RUNTIME, 'daemon.ts'))});
    console.log('RESTART');
    await dispatchDaemonCommand(['restart']);
  `);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^SPY?GLASS_/.test(k)));
  const child = Bun.spawn([process.execPath, '--preload', './fake-home.ts', './restart.ts'], {
    cwd: dir,
    env: { ...env, HOME: home, USERPROFILE: home, NODE_ENV: 'test', SPYGLASS_SERVER_PORT: String(running.port) },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);

  expect(stderr).toContain('temporary folder');
  expect(stdout).toBe('RESTART\n'); // KILL 이 없다
  expect(code).toBe(1);
  expect(readdirSync(live)).toEqual([]);
}, 60_000);
