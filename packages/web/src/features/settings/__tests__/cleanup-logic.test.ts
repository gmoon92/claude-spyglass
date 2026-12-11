/**
 * cleanup-logic.test.ts — 오래된 기록 정리 창(5.1 B1) 판정. 시안 review-v4.js cleanupDialog()(기획 검토 1회 반영본).
 */
import { describe, expect, it } from 'vitest';
import { cleanupScreen, firstCleanupDays, stepStates, tooLargeAdvice } from '../cleanup-logic';
import type { CleanupJob, CleanupPeriodPreview } from '../cleanup-api';

const period = (days: number, sessions: number): CleanupPeriodPreview => ({
  days, cutoff: 0, sessions, kept_sessions: 0, oldest_at: null, estimated_bytes: 0, after_bytes: null,
});
const job = (over: Partial<CleanupJob> = {}): CleanupJob => ({
  id: 5, days: 7, cutoff: 1, state: 'running', step: 1, failed_step: null, error: null, started_at: 1, finished_at: null,
  expected_sessions: null, deleted_sessions: null, backup: null, backup_skipped: false, freed_bytes: null, unreclaimed_bytes: null,
  reclaim: null, reclaim_only: false, ...over,
});

describe('firstCleanupDays — 처음 고를 기간', () => {
  it('지울 것이 있는 가장 긴 선택지(덜 지우는 쪽)', () => {
    expect(firstCleanupDays([period(7, 41), period(30, 3), period(90, 0)])).toBe(30);
    expect(firstCleanupDays([period(7, 41), period(30, 0), period(90, 0)])).toBe(7);
  });
  it('모두 0이면 90일', () => {
    expect(firstCleanupDays([period(7, 0), period(30, 0), period(90, 0)])).toBe(90);
  });
});

describe('cleanupScreen — 창 화면', () => {
  it('지켜보는 작업만 진행·실패 화면으로 간다(지난 작업은 고르기)', () => {
    expect(cleanupScreen(job(), 5)).toBe('progress');
    expect(cleanupScreen(job(), null)).toBe('choose');
    expect(cleanupScreen(null, 5)).toBe('choose');
  });
  it('1·2단계 실패 → 지운 기록 없음, 3단계 실패 → 공간 되찾기', () => {
    expect(cleanupScreen(job({ state: 'failed', failed_step: 1 }), 5)).toBe('failed-remove');
    expect(cleanupScreen(job({ state: 'failed', failed_step: 2 }), 5)).toBe('failed-remove');
    expect(cleanupScreen(job({ state: 'failed', failed_step: 3 }), 5)).toBe('failed-reclaim');
  });
});

describe('stepStates — 진행 단계 셋', () => {
  it('지금 단계 앞은 완료, 뒤는 대기', () => {
    expect(stepStates(job({ step: 2 }))).toEqual(['done', 'now', 'wait']);
    expect(stepStates(job({ state: 'done', step: 3 }))).toEqual(['done', 'done', 'done']);
  });
  it('백업을 건너뛴 작업은 1단계가 건너뜀', () => {
    expect(stepStates(job({ step: 2, backup_skipped: true }))).toEqual(['skipped', 'now', 'wait']);
  });
});

describe('tooLargeAdvice — 한도 넘을 때 둘째 줄', () => {
  it('한도 안에 드는 더 긴 선택지(지울 세션 있음)가 있으면 longer, 없으면 no-split', () => {
    const p = (days: number, sessions: number, too_large: boolean): CleanupPeriodPreview => ({ ...period(days, sessions), too_large });
    expect(tooLargeAdvice([p(7, 41, true), p(30, 3, false), p(90, 0, false)], 7)).toBe('longer');
    expect(tooLargeAdvice([p(7, 41, true), p(30, 3, true), p(90, 0, false)], 7)).toBe('no-split'); // 90일은 지울 것 없음
    expect(tooLargeAdvice([p(7, 41, true), p(30, 3, true), p(90, 2, true)], 90)).toBe('no-split');
  });
});
