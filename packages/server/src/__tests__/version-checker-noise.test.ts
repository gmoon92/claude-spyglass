/**
 * VersionChecker — 네트워크 장애 시 콘솔 잡음·배지 유지 회귀 가드.
 *
 *  - 장애가 이어지는 동안 console.warn 은 시작 시 1번만(스택 없는 한 줄)
 *  - 복구 후 다시 장애가 나면 새 장애로 보고 1번 더
 *  - 조회 실패 중에도 마지막으로 알던 최신 태그 유지
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { check, getVersionCache, resetVersionCheckerForTests } from '../version-checker';

const realFetch = globalThis.fetch;
let warn: ReturnType<typeof spyOn>;

function refuse(): void {
  globalThis.fetch = (async () => {
    throw Object.assign(new Error('Unable to connect. Is the computer able to access the url?'), { code: 'ConnectionRefused' });
  }) as unknown as typeof fetch;
}
/** 최신 릴리스가 tag 인 GitHub — HEAD releases/latest 는 태그 없는 200(→ 폴백), REST releases/latest 는 tag_name. */
function release(tag: string): void {
  globalThis.fetch = (async () => new Response(JSON.stringify({ tag_name: tag }), { status: 200 })) as unknown as typeof fetch;
}

beforeEach(() => {
  resetVersionCheckerForTests();
  warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = realFetch;
  warn.mockRestore();
});

describe('VersionChecker 장애 보고', () => {
  it('연속 실패는 첫 번만 한 줄로 경고한다', async () => {
    refuse();
    await check(); await check(); await check();
    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0][0]);
    expect(line).toContain('ConnectionRefused');
    expect(warn.mock.calls[0]).toHaveLength(1); // 오류 객체(스택)를 넘기지 않는다
  });

  it('복구 뒤 다시 실패하면 새 장애로 한 번 더 경고한다', async () => {
    refuse(); await check();
    release('v99.0.0'); await check();
    refuse(); await check(); await check();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('HTTP 오류도 같은 규칙(첫 번만)', async () => {
    globalThis.fetch = (async () => new Response('rate limited', { status: 403 })) as unknown as typeof fetch;
    await check(); await check();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('HTTP 403');
  });

  it('실패 중에도 마지막으로 알던 최신 태그를 유지한다', async () => {
    release('v99.0.0'); await check();
    expect(getVersionCache()).toMatchObject({ latestTag: 'v99.0.0', updateAvailable: true });
    refuse(); await check();
    expect(getVersionCache()).toMatchObject({ latestTag: 'v99.0.0', updateAvailable: true });
  });
});
