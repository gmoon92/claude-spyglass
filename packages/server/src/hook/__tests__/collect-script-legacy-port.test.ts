/**
 * hooks/spyglass-collect.sh — 옛 포트(SPYGLASS_LEGACY_PORTS)로 다시 보내기 전 spyglass 확인.
 *
 * 배경:
 *   기본 포트가 연결 거부면 훅은 옛 포트(기본 9999)로 payload 를 다시 보낸다. 그 포트에 spyglass 가 아닌
 *   다른 로컬 프로그램이 떠 있으면 프롬프트 원문이 담긴 payload 가 그 프로그램으로 갔다.
 *
 * 단정:
 *   - 옛 포트의 /health 가 spyglass 가 아니면(404·다른 JSON) payload 를 보내지 않는다.
 *   - 새 spyglass(/health 에 "service":"spyglass") 면 보낸다.
 *   - 옛 코드 spyglass(/health = {"status":"ok","timestamp":…,"version":"0.1.0"}) 도 보낸다 —
 *     옛 포트는 원래 "아직 옛 코드로 도는 서버" 를 위한 것이다.
 *
 * 격리: HOME 을 임시 디렉토리로, 기본 포트는 닫힌 포트, 옛 포트는 테스트용 가짜 서버.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve(import.meta.dir, '../../../../../hooks/spyglass-collect.sh');

type HealthMode = 'not-spyglass' | 'spyglass' | 'legacy-spyglass';

let mode: HealthMode = 'not-spyglass';
const posts: string[] = [];
let legacy: ReturnType<typeof Bun.serve>;
let closedPort = 0;
let fakeHome: string;

beforeAll(() => {
  fakeHome = mkdtempSync(join(tmpdir(), 'spyglass-hook-legacy-'));
  // 닫힌 포트 하나 — 잠깐 열었다 닫아 연결 거부(curl rc=7)를 만든다.
  //   가짜 서버는 스크립트가 보내는 127.0.0.1 에 명시해 띄운다 — 기본(IPv6 와일드카드)이면 같은 번호를 127.0.0.1 에 쥔
  //   다른 프로세스가 IPv4 요청을 가로챌 수 있다(collect-script-settings.test.ts 머리 주석).
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
  closedPort = probe.port ?? 0;
  probe.stop(true);

  legacy = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (req.method === 'GET' && path === '/health') {
        if (mode === 'spyglass') return Response.json({ status: 'ok', service: 'spyglass', version: '9.9.9' });
        if (mode === 'legacy-spyglass') return Response.json({ status: 'ok', timestamp: 1, version: '0.1.0' });
        return Response.json({ status: 'ok', app: 'other-dev-server' });
      }
      if (req.method === 'POST') posts.push(path);
      return new Response('{}', { status: 200 });
    },
  });
});
afterAll(() => {
  legacy.stop(true);
  rmSync(fakeHome, { recursive: true, force: true });
});

/** 훅 실행 후 옛 포트 서버가 POST 를 받을 때까지(최대 waitMs) 기다린다. 받은 POST 경로 목록을 돌려준다. */
async function runHook(waitMs: number): Promise<string[]> {
  const before = posts.length;
  const proc = Bun.spawn(['bash', SCRIPT], {
    stdin: new TextEncoder().encode(JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'secret prompt' })),
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: fakeHome,
      SPYGLASS_HOST: '127.0.0.1',
      SPYGLASS_PORT: String(closedPort),
      SPYGLASS_LEGACY_PORTS: String(legacy.port),
      SPYGLASS_TIMEOUT: '3',
    },
  });
  await proc.exited;
  const deadline = Date.now() + waitMs;
  while (posts.length <= before && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 50));
  }
  return posts.slice(before);
}

describe('spyglass-collect.sh — 옛 포트 재전송 전 spyglass 확인', () => {
  it('옛 포트가 spyglass 가 아니면 payload 를 보내지 않는다', async () => {
    mode = 'not-spyglass';
    expect(await runHook(2000)).toEqual([]);
  });

  it('옛 포트가 spyglass 면 보낸다', async () => {
    mode = 'spyglass';
    expect(await runHook(5000)).toEqual(['/collect']);
  });

  it('옛 포트가 옛 코드 spyglass(/health version 0.1.0)여도 보낸다', async () => {
    mode = 'legacy-spyglass';
    expect(await runHook(5000)).toEqual(['/collect']);
  });
});
