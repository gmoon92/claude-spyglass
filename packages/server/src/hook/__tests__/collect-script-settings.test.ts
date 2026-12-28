/**
 * spyglass-collect.sh — 포트 찾기 순서·옛 포트 재시도 회귀 가드.
 *
 *  - 훅의 기본값(host·port·옛 포트·타임아웃)은 서버 설정 SSoT(@spyglass/types SETTINGS)와 같다
 *  - 서버가 쓴 run/server.json 의 port 로 보낸다(환경변수보다 우선)
 *  - run 파일이 없으면 환경변수(새 이름 SPYGLASS_SERVER_PORT, 옛 이름 SPYGLASS_PORT)
 *  - run 파일의 포트가 연결 거부(서버가 죽고 파일만 남음)면 환경변수·기본 포트로 넘어간다
 *  - 옛 spyglass.properties 는 더 이상 읽지 않는다
 *  - 기본 포트 연결이 거부되면 SPYGLASS_LEGACY_PORTS 로 다시 보낸다(포트 전환 중 서버가 아직 옛 코드인 경우)
 *
 * 흔들림 방지(2026-12-11, check-all 에서 "run 파일이 없으면…" 이 5000ms 로 실패):
 *  - 가짜 서버는 스크립트가 보내는 주소(127.0.0.1)에 명시해 띄운다. Bun.serve 기본은 IPv6 와일드카드 `*:port` 인데,
 *    다른 프로세스가 같은 번호를 127.0.0.1 에 쥐고 있어도 와일드카드 bind 는 성공하고 IPv4 요청은 그 프로세스로 간다
 *    (실측: 127.0.0.1:P 서버가 있는 채로 [::]:P 를 띄우면 127.0.0.1:P 요청에 다른 서버가 답함). 병렬로 도는 다른 테스트들이
 *    127.0.0.1 에 port 0 서버를 띄우므로 번호가 겹치면 이 파일의 모든 전송이 사라지고 run() 이 4초씩 기다렸다.
 *  - 셸을 띄워 배달을 기다리는 테스트는 run() 하나가 최대 약 4.5초(배달 대기 4초 + 스크립트)라 기본 5초 제한을 넘을 수 있다
 *    (두 번 부르는 테스트, 보내지 않아야 해서 4초를 다 기다리는 테스트). SHELL_TEST_MS 로 제한을 명시한다.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SETTINGS } from '@spyglass/types';

const SCRIPT = resolve(import.meta.dir, '../../../../../hooks/spyglass-collect.sh');
/** 스크립트가 보내는 주소(훅 기본 SPYGLASS_HOST) — 가짜 서버도 여기에 띄운다(위 흔들림 방지). */
const HOST = '127.0.0.1';
/** 셸 테스트 제한 — run() 두 번(각 최대 ~4.5초) + 여유. */
const SHELL_TEST_MS = 15_000;

const received: string[] = [];
let server: ReturnType<typeof Bun.serve>;
let home: string;

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'spyglass-hook-settings-'));
  server = Bun.serve({ hostname: HOST, port: 0, async fetch(req) { received.push(new URL(req.url).pathname); await req.text(); return new Response('{}'); } });
});
afterAll(() => { server.stop(true); rmSync(home, { recursive: true, force: true }); });

/** 비어 있는(연결 거부되는) 포트 하나. */
function closedPort(): number {
  const s = Bun.serve({ hostname: HOST, port: 0, fetch: () => new Response('') });
  const p = s.port!; s.stop(true);
  return p;
}

/** 서버(runtime-info.ts)가 쓰는 것과 같은 모양의 run/server.json. null 이면 지운다. */
function runInfo(port: number | null): void {
  const dir = join(home, '.spyglass', 'run');
  if (port === null) { rmSync(join(dir, 'server.json'), { force: true }); return; }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'server.json'), `${JSON.stringify({ port, host: '127.0.0.1', pid: 1, version: 't', startedAt: 'x' })}\n`);
}

async function run(env: Record<string, string>): Promise<boolean> {
  const before = received.length;
  const proc = Bun.spawn(['bash', SCRIPT], {
    stdin: new TextEncoder().encode(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/tmp', prompt: 'x' })),
    stdout: 'pipe', stderr: 'pipe',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, SPYGLASS_TIMEOUT: '3', ...env },
  });
  await proc.exited;
  const deadline = Date.now() + 4000;
  while (received.length <= before && Date.now() < deadline) await Bun.sleep(50);
  return received.length > before;
}

describe('spyglass-collect.sh 설정', () => {
  it('가짜 서버는 스크립트가 보내는 주소(127.0.0.1)에 묶는다 — 와일드카드면 다른 프로세스가 IPv4 요청을 가로챌 수 있다', () => {
    expect(server.hostname).toBe(HOST);
  });

  it('기본값이 서버 설정 SSoT 와 같다', () => {
    const script = readFileSync(SCRIPT, 'utf8');
    expect(script).toContain(`SPYGLASS_PORT="\${SPYGLASS_SERVER_PORT:-\${SPYGLASS_PORT:-${SETTINGS.SPYGLASS_PORT.default}}}"`);
    expect(script).toContain(`SPYGLASS_HOST="\${SPYGLASS_SERVER_HOST:-\${SPYGLASS_HOST:-${SETTINGS.SPYGLASS_HOST.default}}}"`);
    expect(script).toContain(`SPYGLASS_LEGACY_PORTS="\${SPYGLASS_SERVER_LEGACY_PORTS-\${SPYGLASS_LEGACY_PORTS-${SETTINGS.SPYGLASS_LEGACY_PORTS.default ?? ''}}}"`);
    expect(script).toContain(`SPYGLASS_TIMEOUT="\${SPYGLASS_HOOK_TIMEOUT:-\${SPYGLASS_TIMEOUT:-${SETTINGS.SPYGLASS_TIMEOUT.default}}}"`);
  });

  it('옛 포트 기본값은 없다 — 9999 는 4.16.0 에서 뺐다(ux-clarity 결정 4)', () => {
    expect(SETTINGS.SPYGLASS_LEGACY_PORTS.default ?? '').toBe('');
    expect(readFileSync(SCRIPT, 'utf8')).not.toContain('9999');
  });

  it('run/server.json 의 포트로 보낸다 — 환경변수보다 우선', async () => {
    runInfo(server.port!);
    expect(await run({ SPYGLASS_SERVER_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: '' })).toBe(true);
  }, SHELL_TEST_MS);

  it('run 파일이 없으면 환경변수 포트(새 이름·옛 이름)', async () => {
    runInfo(null);
    expect(await run({ SPYGLASS_SERVER_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '' })).toBe(true);
    expect(await run({ SPYGLASS_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '' })).toBe(true);
    expect(await run({ SPYGLASS_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: '' })).toBe(false);
  }, SHELL_TEST_MS);

  it('run 파일의 포트가 연결 거부면 환경변수 포트로 넘어간다', async () => {
    runInfo(closedPort());
    expect(await run({ SPYGLASS_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '' })).toBe(true);
    runInfo(null);
  }, SHELL_TEST_MS);

  it('옛 spyglass.properties 는 읽지 않는다', async () => {
    mkdirSync(join(home, '.spyglass', 'config'), { recursive: true });
    writeFileSync(join(home, '.spyglass', 'config', 'spyglass.properties'), `SPYGLASS_PORT=${server.port}\n`);
    expect(await run({ SPYGLASS_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: '' })).toBe(false);
    rmSync(join(home, '.spyglass', 'config', 'spyglass.properties'));
  }, SHELL_TEST_MS);

  it('기본 포트가 연결 거부면 옛 포트로 다시 보낸다', async () => {
    runInfo(null);
    expect(await run({ SPYGLASS_HOST: '127.0.0.1', SPYGLASS_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: String(server.port) })).toBe(true);
  }, SHELL_TEST_MS);

  it('서버가 답하지 않아도 훅은 아무것도 출력하지 않고 먼저 끝난다', async () => {
    runInfo(null);
    let answer!: () => void; const held = new Promise<void>((r) => { answer = r; });
    let arrive!: () => void; const arrived = new Promise<void>((r) => { arrive = r; });
    let answered = false;
    const slow = Bun.serve({ hostname: HOST, port: 0, async fetch(req) { await req.text(); arrive(); await held; return new Response('{}'); } });
    try {
      const proc = Bun.spawn(['bash', SCRIPT], {
        stdin: new TextEncoder().encode(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/tmp', prompt: 'x' })),
        stdout: 'pipe', stderr: 'pipe',
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, SPYGLASS_PORT: String(slow.port), SPYGLASS_LEGACY_PORTS: '', SPYGLASS_TIMEOUT: '10' },
      });
      const closed = Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]).then(([out]) => ({ out, answered }));
      await arrived;
      const first = await Promise.race([closed, Bun.sleep(5000).then(() => null)]);
      expect(first).toEqual({ out: '', answered: false });
    } finally { answered = true; answer(); slow.stop(true); }
  }, SHELL_TEST_MS);
});
