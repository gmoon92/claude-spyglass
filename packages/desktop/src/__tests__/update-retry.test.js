/**
 * update-retry.test.js — tap 이 늦은 새 버전을 다시 시도하는 규칙(데스크톱 자동 업데이트 재시도 버그).
 *
 * 증상(실측): 앱이 4.14.1 에 ~23시간 머묾. 릴리스가 tap 보다 먼저 생겨 첫 `brew upgrade` 가 아무것도 안 바꾸자
 *   그 버전을 "tap 준비 안 됨" 영구 목록에 넣고, 앱을 다시 켤 때까지 다시 시도하지 않았다.
 *
 * 단정:
 *   - 준비 안 됨으로 표시한 버전은 TAP_RETRY_MS 동안만 건너뛰고, 그 뒤 확인에서 다시 시도한다.
 *   - 재시작 루프 방지는 업그레이드 결과 판정(classifyUpgrade)이 맡는다 — 디스크의 앱 번들 버전이
 *     실행 중 버전보다 높을 때만 'installed'(재시작). 그대로면 'not-ready' 라 다시 시도해도 재시작하지 않는다.
 *   - 시나리오: 첫 시도 no-op → 다음 주기 건너뜀 → 30분 뒤 재시도 → tap 이 따라오면 설치·재시작.
 */

import { describe, expect, it } from 'bun:test';
import { createTapRetryGate, classifyUpgrade, compareSemver, TAP_RETRY_MS } from '../main/update-retry.js';
import { CHECK_INTERVAL_MS } from '../main/update-source.js';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => { t += ms; } };
}

describe('createTapRetryGate', () => {
  it('처음에는 건너뛰지 않는다', () => {
    const gate = createTapRetryGate({ now: clock().now });
    expect(gate.shouldSkip('4.15.0')).toBe(false);
  });

  it('준비 안 됨 표시 뒤에는 TAP_RETRY_MS 동안만 건너뛰고, 지나면 다시 시도한다', () => {
    const c = clock();
    const gate = createTapRetryGate({ now: c.now });
    gate.markNotReady('4.15.0');
    expect(gate.shouldSkip('4.15.0')).toBe(true);
    c.advance(TAP_RETRY_MS - 1);
    expect(gate.shouldSkip('4.15.0')).toBe(true);
    c.advance(1);
    expect(gate.shouldSkip('4.15.0')).toBe(false); // 영구 Set 이면 여기서도 true 였다(버그)
  });

  it('다른 버전은 따로 센다', () => {
    const gate = createTapRetryGate({ now: clock().now });
    gate.markNotReady('4.15.0');
    expect(gate.shouldSkip('4.16.0')).toBe(false);
  });

  it('재시도 간격은 주기 확인보다 길다(tap 을 기다리는 동안 brew 를 주기마다 돌리지 않는다)', () => {
    expect(TAP_RETRY_MS).toBeGreaterThan(CHECK_INTERVAL_MS);
  });
});

describe('classifyUpgrade — 재시작 루프 방지', () => {
  it('brew 성공 + 디스크 번들이 더 새 버전 → installed(재시작)', () => {
    expect(classifyUpgrade({ ok: true, runningVersion: '4.14.1', diskVersion: '4.15.0' })).toBe('installed');
  });

  it('brew 성공이지만 번들이 그대로(tap 이 아직 옛 버전) → not-ready(재시작하지 않음)', () => {
    expect(classifyUpgrade({ ok: true, runningVersion: '4.14.1', diskVersion: '4.14.1' })).toBe('not-ready');
  });

  it('디스크 버전을 못 읽으면 재시작하지 않는다(not-ready)', () => {
    expect(classifyUpgrade({ ok: true, runningVersion: '4.14.1', diskVersion: null })).toBe('not-ready');
  });

  it('brew 실패 → failed', () => {
    expect(classifyUpgrade({ ok: false, runningVersion: '4.14.1', diskVersion: '4.14.1' })).toBe('failed');
  });
});

describe('시나리오 — 릴리스가 tap 보다 먼저 생긴 경우', () => {
  it('no-op → 다음 주기 건너뜀 → 30분 뒤 재시도에서 설치', () => {
    const c = clock();
    const gate = createTapRetryGate({ now: c.now });
    let tapVersion = '4.14.1'; // tap 은 아직 옛 버전
    let brewRuns = 0;
    const tryUpgrade = () => {
      if (gate.shouldSkip('4.15.0')) return 'skipped';
      brewRuns++;
      const result = classifyUpgrade({ ok: true, runningVersion: '4.14.1', diskVersion: tapVersion });
      if (result === 'not-ready') gate.markNotReady('4.15.0');
      return result;
    };

    expect(tryUpgrade()).toBe('not-ready');
    c.advance(CHECK_INTERVAL_MS);
    expect(tryUpgrade()).toBe('skipped');
    tapVersion = '4.15.0'; // tap 갱신
    c.advance(TAP_RETRY_MS - CHECK_INTERVAL_MS);
    expect(tryUpgrade()).toBe('installed');
    expect(brewRuns).toBe(2);
  });
});

describe('compareSemver', () => {
  it('v 접두·접미사를 무시하고 비교한다', () => {
    expect(compareSemver('4.14.1', 'v4.15.0')).toBe(-1);
    expect(compareSemver('4.15.0', '4.15.0-rc.1')).toBe(0);
    expect(compareSemver('4.16.0', '4.15.9')).toBe(1);
    expect(compareSemver('4.15.0', '')).toBeNull();
  });
});
