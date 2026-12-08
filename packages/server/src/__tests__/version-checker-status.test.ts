/**
 * VersionChecker — 확인 상태·실행 중 버전 구분 회귀 가드 (A1).
 *
 *  - 최신 태그 조회가 실패하면 checkStatus='failed' — 화면이 "최신" 이라고 단정하지 못하게.
 *  - 조회 성공 시 checkStatus='ok' + lastCheckedAt(성공 시각). 실패가 이어져도 lastCheckedAt 은 마지막 성공 시각 유지.
 *  - 아직 한 번도 조회하지 않았으면 checkStatus='pending'.
 *  - 실행 중 버전(runningVersion)과 디스크 설치 버전(currentVersion)이 다르면 restartRequired.
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  check,
  getVersionCache,
  isRestartRequired,
  resetVersionCheckerForTests,
} from '../version-checker';

const realFetch = globalThis.fetch;
let warn: ReturnType<typeof spyOn>;

function refuse(): void {
  globalThis.fetch = (async () => {
    throw Object.assign(new Error('offline'), { code: 'ConnectionRefused' });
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

describe('VersionChecker 확인 상태', () => {
  it('조회 전에는 pending', () => {
    expect(getVersionCache()).toMatchObject({ checkStatus: 'pending', lastCheckedAt: null });
  });

  it('조회가 실패하면 failed — 최신이라고 단정하지 않는다', async () => {
    refuse();
    await check();
    expect(getVersionCache()).toMatchObject({ checkStatus: 'failed', lastCheckedAt: null, latestTag: null });
  });

  it('조회 성공 시 ok + 성공 시각', async () => {
    const before = Date.now();
    release('v0.0.1');
    await check();
    const c = getVersionCache();
    expect(c.checkStatus).toBe('ok');
    expect(c.lastCheckedAt).not.toBeNull();
    expect(c.lastCheckedAt!).toBeGreaterThanOrEqual(before);
  });

  it('성공 뒤 실패하면 failed 이지만 마지막 성공 시각은 유지한다', async () => {
    release('v0.0.1');
    await check();
    const okAt = getVersionCache().lastCheckedAt;
    refuse();
    await check();
    expect(getVersionCache()).toMatchObject({ checkStatus: 'failed', lastCheckedAt: okAt });
  });

  it('HTTP 오류도 failed', async () => {
    globalThis.fetch = (async () => new Response('rate limited', { status: 403 })) as unknown as typeof fetch;
    await check();
    expect(getVersionCache().checkStatus).toBe('failed');
  });

  it('응답은 왔지만 semver 태그가 없으면 ok(확인은 성공) — 최신 태그만 비어 있다', async () => {
    release('nightly');
    await check();
    expect(getVersionCache()).toMatchObject({ checkStatus: 'ok', latestTag: null });
  });
});

describe('VersionChecker 실행 중 버전', () => {
  it('같은 프로세스에서 디스크 버전이 그대로면 runningVersion = currentVersion, 재시작 불필요', async () => {
    release('v0.0.1');
    await check();
    const c = getVersionCache();
    expect(c.runningVersion).toBe(c.currentVersion);
    expect(c.restartRequired).toBe(false);
  });

  it('isRestartRequired — 표기(v 접두)만 다르면 false, 숫자가 다르면 true', () => {
    expect(isRestartRequired('4.12.0', 'v4.12.0')).toBe(false);
    expect(isRestartRequired('4.12.0', '4.12.2')).toBe(true);
    expect(isRestartRequired('4.12.2', '4.12.0')).toBe(true);
  });
});

describe('GET /api/version 응답', () => {
  it('실행 중 버전·재시작 필요·확인 상태·마지막 확인 시각을 함께 돌려준다', async () => {
    const { Database } = await import('bun:sqlite');
    const { versionRouter } = await import('../routes/version');
    refuse();
    await check();
    const db = new Database(':memory:');
    const res = versionRouter(new Request('http://x/api/version'), db, new URL('http://x/api/version'), '/api/version', 'GET');
    const body = (await res!.json()) as { data: Record<string, unknown> };
    expect(body.data).toMatchObject({ checkStatus: 'failed', lastCheckedAt: null, restartRequired: false });
    expect(body.data.runningVersion).toBe(body.data.currentVersion);
    db.close();
  });
});

describe('VersionChecker 버전 출처', () => {
  const saved = process.env.SPYGLASS_APP_VERSION;
  afterEach(() => {
    if (saved === undefined) delete process.env.SPYGLASS_APP_VERSION;
    else process.env.SPYGLASS_APP_VERSION = saved;
  });

  it('release.app-version(SPYGLASS_APP_VERSION)이 있으면 package.json 보다 앞선다 — 데스크톱 번들 버전', async () => {
    process.env.SPYGLASS_APP_VERSION = '9.8.7';
    release('v9.8.7');
    await check();
    expect(getVersionCache()).toMatchObject({
      currentVersion: '9.8.7',
      runningVersion: '9.8.7',
      restartRequired: false,
      updateAvailable: false,
    });
  });

  it('app-version 이 없으면 package.json 버전', async () => {
    delete process.env.SPYGLASS_APP_VERSION;
    release('v0.0.1');
    await check();
    expect(getVersionCache().currentVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(getVersionCache().currentVersion).not.toBe('9.8.7');
  });
});
