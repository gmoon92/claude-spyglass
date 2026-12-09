/**
 * origin-guard.test.ts — 상태를 바꾸는 요청(POST 등)의 출처 검사(CSRF 차단) 계약
 *
 * 배경:
 *   CORS 는 브라우저가 *응답을 읽는 것* 만 막는다. 요청 자체는 서버에 도달하므로, 사용자가 연
 *   아무 웹페이지가 `text/plain` 단순 요청으로 훅 설치·프록시 제거·업데이트(POST)를 실행시킬 수 있었다.
 *
 * 단정:
 *   - 허용 목록 밖 Origin(다른 사이트·`null`)의 POST → 403, 라우트까지 가지 않는다.
 *   - Origin 이 없는 요청(훅 curl·Claude Code 프록시·TUI) → 그대로 통과.
 *   - 이 서버가 내준 화면의 Origin(루프백 + 이 서버 포트) → 통과. 같은 PC 의 다른 포트(다른 개발 서버) → 403.
 *   - GET·OPTIONS 는 출처를 검사하지 않는다(읽기·프리플라이트).
 *   - Host 검사(DNS rebinding): 모든 요청에서 Host 가 이 서버 주소가 아니면 403. Host 가 없으면 통과(비브라우저).
 *
 * 통과 여부는 존재하지 않는 경로(`/api/__no_such__`)로 확인한다 — 통과하면 404, 막히면 403.
 * 실제 설정 변경 라우트를 부르지 않으므로 테스트가 파일을 쓰지 않는다.
 */

import { describe, it, expect, afterAll, beforeAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase } from '@spyglass/storage';
import { registerServedEndpoints, resetServedEndpoints } from '@spyglass/types';
import { handleRequest } from '../dispatch';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-origin-guard-'));
const db = new SpyglassDatabase({ dbPath: join(TEST_DIR, 'test.db'), autoInit: true });
// 이 서버가 듣는 포트를 고정한다 — 개발자 설정 파일·환경변수와 무관하게.
beforeAll(() => registerServedEndpoints({ ports: [45277, 9999] }));
afterAll(() => {
  resetServedEndpoints();
  closeDatabase();
});

const PROBE = 'http://127.0.0.1:45277/api/__no_such__';

function send(method: string, headers: Record<string, string> = {}): Promise<Response> {
  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') init.body = '{"profile":"full"}';
  return handleRequest(new Request(PROBE, init), db);
}

describe('상태 변경 요청 출처 검사 (CSRF)', () => {
  it('다른 사이트 Origin 의 POST 는 403 으로 막힌다', async () => {
    const res = await send('POST', { origin: 'https://evil.example', 'content-type': 'text/plain' });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it('Origin: null(샌드박스 iframe·file://) 의 POST 도 막힌다', async () => {
    const res = await send('POST', { origin: 'null' });
    expect(res.status).toBe(403);
  });

  it('Origin 없이 Sec-Fetch-Site: cross-site 인 POST 는 막힌다', async () => {
    const res = await send('POST', { 'sec-fetch-site': 'cross-site' });
    expect(res.status).toBe(403);
  });

  it('막힌 응답에는 CORS 허용 헤더가 없다', async () => {
    const res = await send('POST', { origin: 'https://evil.example' });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('Origin 없는 POST(훅 curl·프록시·TUI)는 통과한다', async () => {
    const res = await send('POST', { 'content-type': 'application/json' });
    expect(res.status).toBe(404);
  });

  it('같은 PC 의 다른 포트 Origin(다른 개발 서버)의 POST 는 막힌다', async () => {
    for (const origin of ['http://localhost:3000', 'http://127.0.0.1:5173']) {
      const res = await send('POST', { origin, 'content-type': 'text/plain' });
      expect(res.status).toBe(403);
    }
  });

  it('이 서버가 내준 화면 Origin(웹 화면·데스크톱 창·옛 포트)의 POST 는 통과한다', async () => {
    for (const origin of ['http://127.0.0.1:45277', 'http://localhost:45277', 'http://[::1]:45277', 'http://127.0.0.1:9999']) {
      const res = await send('POST', { origin, 'sec-fetch-site': 'same-origin' });
      expect(res.status).toBe(404);
    }
  });

  it('GET 은 다른 사이트 Origin 이어도 검사하지 않는다(응답은 CORS 가 가린다)', async () => {
    const res = await send('GET', { origin: 'https://evil.example', accept: 'application/json' });
    expect(res.status).toBe(404);
  });

  it('OPTIONS 프리플라이트는 기존대로 204', async () => {
    const res = await send('OPTIONS', { origin: 'https://evil.example' });
    expect(res.status).toBe(204);
  });
});

describe('Host 검사 (DNS rebinding)', () => {
  function withHost(host: string, method = 'GET', extra: Record<string, string> = {}): Promise<Response> {
    return send(method, { host, accept: 'application/json', ...extra });
  }

  it('공격 도메인을 127.0.0.1 로 돌려 보낸 GET 은 403 — 대화 기록을 읽지 못한다', async () => {
    const res = await withHost('evil.example:45277');
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('루프백을 흉내 낸 도메인도 403', async () => {
    for (const host of ['localhost.evil.com:45277', '127.0.0.1.nip.io:45277']) {
      expect((await withHost(host)).status).toBe(403);
    }
  });

  it('이 서버 주소의 Host(루프백 3가지 + 이 서버 포트·옛 포트)는 통과', async () => {
    for (const host of ['127.0.0.1:45277', 'localhost:45277', '[::1]:45277', '127.0.0.1:9999']) {
      expect((await withHost(host)).status).toBe(404);
    }
  });

  it('루프백이어도 이 서버가 듣지 않는 포트면 403', async () => {
    expect((await withHost('127.0.0.1:3000')).status).toBe(403);
  });

  it('POST·OPTIONS 도 같은 Host 검사를 받는다', async () => {
    expect((await withHost('evil.example:45277', 'POST')).status).toBe(403);
    expect((await withHost('evil.example:45277', 'OPTIONS')).status).toBe(403);
  });

  it('Host 가 없는 요청(비브라우저 클라이언트)은 통과', async () => {
    const res = await send('GET', { accept: 'application/json' });
    expect(res.status).toBe(404);
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
