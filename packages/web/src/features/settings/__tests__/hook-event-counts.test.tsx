/**
 * hook-event-counts.test.tsx — 훅 등록 수와 설치 직후 판정이 실제 상태를 따르는지 (A8)
 *
 * 버그:
 *   - 상태줄 "수집 중 (10/10 이벤트)" 은 핵심 10개 기준인데 상세 목록은 27개 — 숫자가 서로 다르고,
 *     full 프로필 30개 중 3개가 빠진 것도 숨겼다.
 *   - 설치 로그 `✓ hook: N/N events registered` 는 적용 응답·재조회와 무관하게 expectedCount 를 두 번 찍었다.
 * 고친 뒤: 숫자는 서버 hook-detect 의 totalRegistered/profileEventCount, 설치 결과는 설치 직후 다시 조회한 값
 *   (화면 쪽 재조회 배선은 fix-actions.test.ts 가 지킨다).
 */
import { describe, expect, it } from 'vitest';
import { hookEventCounts, hookInstallCheck } from '../logic';
import type { HookData } from '../types';

function hooks(over: Partial<HookData> = {}): HookData {
  return {
    path: '/home/u/.claude/settings.json',
    exists: true,
    parsed: true,
    spyglassDir: '/x',
    events: [],
    registeredCount: 10,
    expectedCount: 10,
    fileSize: 100,
    totalRegistered: 27,
    profileEventCount: 30,
    missingProfileEvents: ['MessageDisplay', 'PostToolBatch', 'UserPromptExpansion'],
    ...over,
  };
}

describe('hookEventCounts — 상태줄 N/M', () => {
  it('프로필 전체 기준(27/30) — 핵심 셋(10/10)이 아니다', () => {
    expect(hookEventCounts(hooks())).toEqual({ n: 27, total: 30 });
  });

  it('옛 서버(새 필드 없음)는 핵심 셋 기준으로 폴백', () => {
    expect(
      hookEventCounts(hooks({ totalRegistered: undefined, profileEventCount: undefined, missingProfileEvents: undefined })),
    ).toEqual({ n: 10, total: 10 });
  });

  it('프로필을 못 읽은 서버(profileEventCount=null)는 등록 수/핵심 셋 수', () => {
    expect(hookEventCounts(hooks({ profileEventCount: null, missingProfileEvents: [] }))).toEqual({ n: 27, total: 10 });
  });
});

describe('hookInstallCheck — 설치 직후 판정', () => {
  it('핵심 다 있고 빠진 것 없으면 ok', () => {
    expect(hookInstallCheck(hooks({ totalRegistered: 30, missingProfileEvents: [] }))).toEqual({ ok: true, n: 30, total: 30 });
  });

  it('프로필 이벤트가 빠져 있으면 ok 아님', () => {
    expect(hookInstallCheck(hooks()).ok).toBe(false);
  });

  it('핵심 이벤트가 빠져 있으면 ok 아님', () => {
    expect(hookInstallCheck(hooks({ registeredCount: 9, missingProfileEvents: [] })).ok).toBe(false);
  });
});
