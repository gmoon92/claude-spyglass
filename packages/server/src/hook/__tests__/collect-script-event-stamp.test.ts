/**
 * hooks/spyglass-collect.sh — 발생 시각·식별자 헤더와 stdin 읽기.
 *
 * 실제 스크립트를 bash 로 실행하고 127.0.0.1 임시 서버가 받은 요청을 본다. HOME 은 임시 폴더.
 * 헤더의 뜻과 서버 쪽 규칙은 event-stamp.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readEventStamp } from '../event-stamp';

const SCRIPT = resolve(import.meta.dir, '../../../../../hooks/spyglass-collect.sh');
const BASH = Bun.which('bash')!;
const SHELL_TEST_MS = 20_000;
let base: string;

/** 주어진 명령만 있는 PATH 폴더. date 에 글을 주면 그것을 출력하는 가짜 date 를 둔다. */
function pathWith(name: string, date: 'real' | 'none' | string): string {
  const dir = join(base, name);
  mkdirSync(dir);
  for (const cmd of ['cat', 'curl']) symlinkSync(Bun.which(cmd)!, join(dir, cmd));
  if (date === 'real') symlinkSync(Bun.which('date')!, join(dir, 'date'));
  else if (date !== 'none') writeFileSync(join(dir, 'date'), `#!${BASH}\necho '${date}'\n`, { mode: 0o755 });
  return dir;
}
beforeAll(() => { base = mkdtempSync(join(tmpdir(), 'spyglass-hook-stamp-')); });
afterAll(() => rmSync(base, { recursive: true, force: true }));

async function send(stdin: string, path: string): Promise<{ headers: Headers; body: string }> {
  let done!: (v: { headers: Headers; body: string }) => void;
  const got = new Promise<{ headers: Headers; body: string }>((r) => { done = r; });
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) { done({ headers: req.headers, body: await req.text() }); return new Response('{}'); } });
  try {
    const proc = Bun.spawn([BASH, SCRIPT], {
      stdin: new TextEncoder().encode(stdin), stdout: 'ignore', stderr: 'ignore',
      env: { PATH: path, HOME: base, SPYGLASS_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '', SPYGLASS_TIMEOUT: '8' },
    });
    expect(await proc.exited).toBe(0);
    return await Promise.race([got, Bun.sleep(10_000).then(() => { throw new Error('hook 요청이 도착하지 않았다'); })]);
  } finally {
    server.stop(true);
  }
}

describe('발생 시각·식별자 헤더', () => {
  it('실행한 시각과 실행마다 다른 식별자를 보내고, 서버가 그대로 받아들인다', async () => {
    const path = pathWith('real', 'real');
    const before = Date.now();
    const [a, b] = await Promise.all([send('{}', path), send('{}', path)]);
    const after = Date.now();
    const stamps = [a, b].map((r) => readEventStamp(r.headers, after));
    for (const s of stamps) {
      expect(s.at).toBeGreaterThanOrEqual(before);
      expect(s.at).toBeLessThan(after); // 받은 시각(after)으로 바뀐 것이 아니다
      expect(s.eventId).not.toBeNull();
    }
    expect(stamps[0]!.eventId).not.toBe(stamps[1]!.eventId);
  }, SHELL_TEST_MS);

  // bash 5 는 date 를 쓰지 않아(EPOCHREALTIME) 이 경우가 없다.
  const major = Number(Bun.spawnSync([BASH, '-c', 'echo ${BASH_VERSINFO[0]}']).stdout.toString());
  it.skipIf(major >= 5)('ms 를 얻지 못하면 헤더 없이 보낸다 — date 가 없거나 %N 을 모른다', async () => {
    for (const [name, date] of [['none', 'none'], ['old', '1798000000N']] as const) {
      const got = await send('{"a":1}', pathWith(name, date));
      expect(got.body).toBe('{"a":1}');
      expect([got.headers.get('x-spyglass-event-time'), got.headers.get('x-spyglass-event-id')]).toEqual([null, null]);
    }
  }, SHELL_TEST_MS);
});

describe('stdin 읽기', () => {
  it('나눠 읽는 경계(4096바이트) 앞뒤에서 본문이 그대로이고 끝의 줄바꿈만 빠진다', async () => {
    const path = pathWith('edge', 'real');
    for (const size of [4095, 4096, 4097, 9000]) {
      const body = `x${'\n'.repeat(3)}${'가'.repeat(10)}`.padEnd(size - 22, 'y');
      expect(Buffer.byteLength(body)).toBe(size - 2);
      expect((await send(`${body}\n\n`, path)).body).toBe(body);
    }
    expect((await send(`${'z'.repeat(4096)}\n`, path)).body).toBe('z'.repeat(4096));
  }, SHELL_TEST_MS);
});
