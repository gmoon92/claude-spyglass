/**
 * version-recheck.test.ts — 화면을 열 때 최신 버전을 다시 확인하는지
 *
 * 배경: 서버는 최신 태그를 주기(15분)로만 확인했다. 화면을 열어도 마지막 확인 값을 보여 줘, 새 릴리스가
 *   나와도 다음 주기까지 몰랐다. 이제 화면을 열 때 GET /api/version?recheck=1 로 재확인을 요청한다
 *   (서버가 최소 간격 5분을 지킨다). 응답이 checking=true(조회 중)면 잠시 뒤 한 번 더 받아 새 값을 그린다.
 *
 * 전략: fetchVersion·타이머를 가짜로 — 네트워크 없이 결정적 검증.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVersionCheckController, type VersionPayload } from '../version-check-controller';
import { versionUrl } from '../use-version-check';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('versionUrl', () => {
  it('재확인 요청이면 ?recheck=1', () => {
    expect(versionUrl(true)).toBe('/api/version?recheck=1');
    expect(versionUrl(false)).toBe('/api/version');
  });
});

describe('version-check-controller — 화면을 열 때 재확인', () => {
  it('start() 의 첫 조회만 recheck, 주기 조회는 recheck 없이', async () => {
    const asks: boolean[] = [];
    const ctrl = createVersionCheckController({
      fetchVersion: async (opts) => { asks.push(Boolean(opts?.recheck)); return { currentVersion: '1.0.0', checking: false }; },
      onState: () => {},
      intervalMs: 1000,
    });
    ctrl.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(asks).toEqual([true, false]);
    ctrl.stop();
  });

  it('checking=true 면 잠시 뒤 한 번 더 받아 새 값을 그린다', async () => {
    const replies: VersionPayload[] = [
      { currentVersion: '1.0.0', latestTag: '1.0.0', checkStatus: 'pending', checking: true },
      { currentVersion: '1.0.0', latestTag: '1.1.0', updateAvailable: true, checkStatus: 'ok', checking: false },
    ];
    const states: string[] = [];
    const ctrl = createVersionCheckController({
      fetchVersion: async () => replies.shift() ?? null,
      onState: (s) => states.push(s.badge),
      intervalMs: 60 * 60_000,
    });
    ctrl.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(states).toEqual(['loading', 'available']);
    ctrl.stop();
  });

  it('checking=false 면 다시 받지 않는다', async () => {
    let n = 0;
    const ctrl = createVersionCheckController({
      fetchVersion: async () => { n++; return { currentVersion: '1.0.0', checking: false }; },
      onState: () => {},
      intervalMs: 60 * 60_000,
    });
    ctrl.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(n).toBe(1);
    ctrl.stop();
  });

  it('다시 받은 응답이 또 checking 이어도 한 번만 더 받는다(무한 반복 금지)', async () => {
    let n = 0;
    const ctrl = createVersionCheckController({
      fetchVersion: async () => { n++; return { currentVersion: '1.0.0', checking: true }; },
      onState: () => {},
      intervalMs: 60 * 60_000,
    });
    ctrl.start();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(n).toBe(2);
    ctrl.stop();
  });
});

describe('recheckNow — 설정 화면 [다시 확인] (C1)', () => {
  it("versionUrl('now') 는 ?recheck=now", () => {
    expect(versionUrl('now')).toBe('/api/version?recheck=now');
  });

  it('recheck=now 로 요청하고 checking 이 풀릴 때까지 다시 받아 배지를 바꾼 뒤 끝난다', async () => {
    const replies: VersionPayload[] = [
      { currentVersion: '1.0.0', latestTag: '1.0.0', checkStatus: 'failed', checking: true },
      { currentVersion: '1.0.0', latestTag: '1.0.0', checkStatus: 'failed', checking: true },
      { currentVersion: '1.0.0', latestTag: '1.1.0', updateAvailable: true, checkStatus: 'ok', checking: false },
    ];
    const asks: Array<boolean | 'now' | undefined> = [];
    const states: string[] = [];
    const ctrl = createVersionCheckController({
      fetchVersion: async (opts) => { asks.push(opts?.recheck); return replies.shift() ?? null; },
      onState: (s) => states.push(s.badge),
      intervalMs: 60 * 60_000,
    });
    let done = false;
    void ctrl.recheckNow().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(true);
    expect(asks).toEqual(['now', undefined, undefined]);
    expect(states.at(-1)).toBe('available');
    // 화면을 열 때의 3초 뒤 한 번 더 받기는 걸지 않는다 — 더 받지 않는다.
    await vi.advanceTimersByTimeAsync(5000);
    expect(asks.length).toBe(3);
    ctrl.stop();
  });

  it('서버가 계속 조회 중이어도 약 10초 뒤에는 끝난다', async () => {
    let n = 0;
    const ctrl = createVersionCheckController({
      fetchVersion: async () => { n++; return { currentVersion: '1.0.0', checking: true }; },
      onState: () => {},
      intervalMs: 60 * 60_000,
    });
    let done = false;
    void ctrl.recheckNow().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(11_000);
    expect(done).toBe(true);
    expect(n).toBe(11);
    ctrl.stop();
  });
});
