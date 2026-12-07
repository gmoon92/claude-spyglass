/**
 * spyglass-collect.sh — 설정 파일(spyglass.properties) 읽기·우선순위·옛 포트 재시도 회귀 가드.
 *
 *  - 훅의 기본값(host·port·옛 포트·타임아웃)은 서버 설정 SSoT(@spyglass/types SETTINGS)와 같다
 *  - ~/.spyglass/config/spyglass.properties 의 SPYGLASS_PORT 로 보낸다
 *  - 환경변수가 설정 파일보다 우선한다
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

function properties(text: string): void {
  mkdirSync(join(home, '.spyglass', 'config'), { recursive: true });
  writeFileSync(join(home, '.spyglass', 'config', 'spyglass.properties'), text);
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
    expect(script).toContain(`SPYGLASS_PORT="\${SPYGLASS_PORT:-${SETTINGS.SPYGLASS_PORT.default}}"`);
    expect(script).toContain(`SPYGLASS_HOST="\${SPYGLASS_HOST:-${SETTINGS.SPYGLASS_HOST.default}}"`);
    expect(script).toContain(`SPYGLASS_LEGACY_PORTS="\${SPYGLASS_LEGACY_PORTS-${SETTINGS.SPYGLASS_LEGACY_PORTS.default}}"`);
    expect(script).toContain(`SPYGLASS_TIMEOUT="\${SPYGLASS_TIMEOUT:-${SETTINGS.SPYGLASS_TIMEOUT.default}}"`);
  });

  it('설정 파일의 포트로 보낸다', async () => {
    properties(`# 주석\nSPYGLASS_HOST=127.0.0.1\nSPYGLASS_PORT=${server.port}\nSPYGLASS_LEGACY_PORTS=\n`);
    expect(await run({})).toBe(true);
  });

  it('환경변수가 설정 파일보다 우선한다', async () => {
    properties(`SPYGLASS_HOST=127.0.0.1\nSPYGLASS_PORT=${server.port}\nSPYGLASS_LEGACY_PORTS=\n`);
    expect(await run({ SPYGLASS_PORT: String(closedPort()) })).toBe(false);
  });

  it('기본 포트가 연결 거부면 옛 포트로 다시 보낸다', async () => {
    properties('');
    expect(await run({ SPYGLASS_HOST: '127.0.0.1', SPYGLASS_PORT: String(closedPort()), SPYGLASS_LEGACY_PORTS: String(server.port) })).toBe(true);
  });
});
