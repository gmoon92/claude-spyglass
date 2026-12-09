/**
 * spyglass-collect.sh — 포트 찾기 순서·옛 포트 재시도 회귀 가드.
 *
 *  - 훅의 기본값(host·port·옛 포트·타임아웃)은 서버 설정 SSoT(@spyglass/types SETTINGS)와 같다
 *  - 서버가 쓴 run/server.json 의 port 로 보낸다(환경변수보다 우선)
 *  - run 파일이 없으면 환경변수(새 이름 SPYGLASS_SERVER_PORT, 옛 이름 SPYGLASS_PORT)
 *  - run 파일의 포트가 연결 거부(서버가 죽고 파일만 남음)면 환경변수·기본 포트로 넘어간다
 *  - 옛 spyglass.properties 는 더 이상 읽지 않는다
 *  - 기본 포트 연결이 거부되면 SPYGLASS_LEGACY_PORTS 로 다시 보낸다(포트 전환 중 서버가 아직 옛 코드인 경우)
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SETTINGS } from '@spyglass/types';

const SCRIPT = resolve(import.meta.dir, '../../../../../hooks/spyglass-collect.sh');

const received: string[] = [];
let server: ReturnType<typeof Bun.serve>;
let home: string;

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'spyglass-hook-settings-'));
  server = Bun.serve({ port: 0, async fetch(req) { received.push(new URL(req.url).pathname); await req.text(); return new Response('{}'); } });
});
afterAll(() => { server.stop(true); rmSync(home, { recursive: true, force: true }); });

/** 비어 있는(연결 거부되는) 포트 하나. */
function closedPort(): number {
  const s = Bun.serve({ port: 0, fetch: () => new Response('') });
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
  });

  it('run 파일이 없으면 환경변수 포트(새 이름·옛 이름)', async () => {
    runInfo(null);
    expect(await run({ SPYGLASS_SERVER_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '' })).toBe(true);
    expect(await run({ SPYGLASS_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '' })).toBe(true);
    expect(await run({ SPYGLASS_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: '' })).toBe(false);
  });

  it('run 파일의 포트가 연결 거부면 환경변수 포트로 넘어간다', async () => {
    runInfo(closedPort());
    expect(await run({ SPYGLASS_PORT: String(server.port), SPYGLASS_LEGACY_PORTS: '' })).toBe(true);
    runInfo(null);
  });

  it('옛 spyglass.properties 는 읽지 않는다', async () => {
    mkdirSync(join(home, '.spyglass', 'config'), { recursive: true });
    writeFileSync(join(home, '.spyglass', 'config', 'spyglass.properties'), `SPYGLASS_PORT=${server.port}\n`);
    expect(await run({ SPYGLASS_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: '' })).toBe(false);
    rmSync(join(home, '.spyglass', 'config', 'spyglass.properties'));
  });

  it('기본 포트가 연결 거부면 옛 포트로 다시 보낸다', async () => {
    runInfo(null);
    expect(await run({ SPYGLASS_HOST: '127.0.0.1', SPYGLASS_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: String(server.port) })).toBe(true);
  });
});
