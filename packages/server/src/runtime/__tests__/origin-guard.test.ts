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
 *   - localhost 계열 Origin(웹 화면·vite dev·데스크톱 창) → 통과.
 *   - GET·OPTIONS 는 검사하지 않는다(읽기·프리플라이트).
 *
 * 통과 여부는 존재하지 않는 경로(`/api/__no_such__`)로 확인한다 — 통과하면 404, 막히면 403.
 * 실제 설정 변경 라우트를 부르지 않으므로 테스트가 파일을 쓰지 않는다.
 */

import { describe, it, expect, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase } from '@spyglass/storage';
import { handleRequest } from '../dispatch';

const db = new SpyglassDatabase({ dbPath: join(tmpdir(), `spyglass-origin-guard-${Date.now()}.db`), autoInit: true });
afterAll(() => closeDatabase());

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

  it('localhost 계열 Origin(웹 화면·vite dev·데스크톱 창)의 POST 는 통과한다', async () => {
    for (const origin of ['http://127.0.0.1:45277', 'http://localhost:45277', 'http://localhost:5173', 'http://[::1]:45277']) {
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
