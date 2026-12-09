/**
 * stop-guard.test.ts — `spyglass stop` 전에 프록시를 쓰는 활성 세션을 확인하는 규칙(B4).
 *
 * 배경: 서버를 끄면 그 서버를 ANTHROPIC_BASE_URL 로 쓰는 Claude 세션의 API 호출이 실패한다.
 *   데스크톱 종료·웹 업데이트는 확인을 받는데 CLI stop 은 그냥 껐다.
 *
 * 단정:
 *   - 활성 세션이 없거나 수를 모르면(서버 무응답) 묻지 않고 끈다 — 고장 난 서버를 끄는 길을 막지 않는다.
 *   - --force 면 묻지 않고 끈다.
 *   - 터미널(TTY)이면 묻고, 'y'·'yes' 만 끈다.
 *   - 터미널이 아니면(스크립트) 묻지 못하므로 끄지 않고 --force 를 안내한다.
 *   - 세션 수는 서버 GET /api/proxy/active-sessions 로 읽는다(1초 제한).
 */
import { describe, it, expect } from 'bun:test';
import { decideStop, fetchActiveProxySessionCount } from '../stop-guard';

describe('decideStop', () => {
  const never = async () => { throw new Error('묻지 않아야 한다'); };

  it('활성 세션 0개·모름이면 묻지 않고 끈다', async () => {
    expect(await decideStop({ count: 0, force: false, isTTY: true, ask: never })).toBe('stop');
    expect(await decideStop({ count: null, force: false, isTTY: false, ask: never })).toBe('stop');
  });

  it('--force 면 묻지 않고 끈다', async () => {
    expect(await decideStop({ count: 3, force: true, isTTY: false, ask: never })).toBe('stop');
  });

  it('터미널이면 묻고 y·yes 만 끈다', async () => {
    for (const a of ['y', 'Y', 'yes', ' yes ']) {
      expect(await decideStop({ count: 2, force: false, isTTY: true, ask: async () => a })).toBe('stop');
    }
    for (const a of ['', 'n', 'no', 'x']) {
      expect(await decideStop({ count: 2, force: false, isTTY: true, ask: async () => a })).toBe('cancel');
    }
  });

  it('터미널이 아니면 끄지 않는다(--force 안내)', async () => {
    expect(await decideStop({ count: 2, force: false, isTTY: false, ask: never })).toBe('refuse');
  });
});

describe('fetchActiveProxySessionCount', () => {
  it('서버 응답의 count 를 읽는다', async () => {
    let url = '';
    const n = await fetchActiveProxySessionCount('http://127.0.0.1:45277', (async (u: string | URL | Request) => {
      url = String(u);
      return new Response(JSON.stringify({ success: true, data: { count: 4 } }));
    }) as typeof fetch);
    expect(n).toBe(4);
    expect(url).toBe('http://127.0.0.1:45277/api/proxy/active-sessions');
  });

  it('응답 실패·형식 오류·네트워크 오류면 null(모름)', async () => {
    expect(await fetchActiveProxySessionCount('http://x', (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch)).toBeNull();
    expect(await fetchActiveProxySessionCount('http://x', (async () => new Response('{"data":{}}')) as unknown as typeof fetch)).toBeNull();
    expect(await fetchActiveProxySessionCount('http://x', (async () => { throw new Error('refused'); }) as unknown as typeof fetch)).toBeNull();
  });
});
