/**
 * legacy-port — 옛 포트(9999)에서 브라우저 화면 이동만 새 포트로 301, 세션·훅·API 요청은 그대로 처리.
 */
import { describe, expect, test } from 'bun:test';
import { isBrowserNavigation, legacyPortFetch } from '../legacy-port';

const ok = () => new Response('handled');
const fetch9999 = legacyPortFetch(45277, ok);

describe('legacyPortFetch', () => {
  test('브라우저 주소창 이동은 새 포트의 같은 경로·쿼리로 301', async () => {
    const res = await fetch9999(new Request('http://localhost:9999/sessions/abc?tab=turns', {
      headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' },
    }));
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('http://localhost:45277/sessions/abc?tab=turns');
  });

  test('Sec-Fetch 헤더 없는 브라우저도 HTML 요청이면 이동', () => {
    expect(isBrowserNavigation(new Request('http://localhost:9999/', { headers: { accept: 'text/html,*/*' } }))).toBe(true);
  });

  test('Claude 세션 API 프록시·훅 수집·화면의 fetch 는 그대로 처리', async () => {
    const cases = [
      new Request('http://localhost:9999/v1/messages', { method: 'POST', body: '{}', headers: { accept: 'application/json' } }),
      new Request('http://localhost:9999/collect', { method: 'POST', body: '{}' }),
      new Request('http://localhost:9999/health'),
      new Request('http://localhost:9999/api/sessions', { headers: { 'sec-fetch-mode': 'cors', accept: 'text/html' } }),
    ];
    for (const req of cases) expect(await (await fetch9999(req)).text()).toBe('handled');
  });
});
