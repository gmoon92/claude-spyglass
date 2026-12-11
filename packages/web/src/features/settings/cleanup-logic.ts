/**
 * features/settings/cleanup-logic.ts — 오래된 기록 정리 창(5.1 B1)의 판정(순수 함수). 그리기는 CleanupDialog.tsx.
 *
 * 시안: 허브 .claude/docs/design/spyglass-layout/review-v4.js cleanupDialog() — 기획 검토 1회 반영본(12-11).
 *  - 처음 고른 기간: 지울 세션이 1개 이상인 선택지 가운데 가장 긴 것(덜 지우는 쪽). 모두 0개면 90일 + 단추 끔.
 *  - 창 화면은 작업 상태로 정한다: 도는 중 → 진행, 1·2단계 실패 → "지운 기록 없음", 3단계 실패 → "기록은 지움, 공간은 아직".
 *    끝나면 창을 닫는다(결과는 저장 공간 줄과 알림 한 줄).
 */
import type { CleanupJob, CleanupPeriodPreview, CleanupStep } from './cleanup-api';

export const CLEANUP_DAYS = [7, 30, 90] as const;

/** 처음 고를 기간 — 지울 것이 있는 가장 긴 선택지, 모두 0이면 90일. */
export function firstCleanupDays(periods: CleanupPeriodPreview[]): number {
  for (const d of [...CLEANUP_DAYS].reverse()) {
    if ((periods.find((p) => p.days === d)?.sessions ?? 0) > 0) return d;
  }
  return 90;
}

export type CleanupScreen = 'choose' | 'progress' | 'failed-remove' | 'failed-reclaim';

/**
 * 창이 보일 화면. watching = 이 창(또는 저장 공간 줄)이 지켜보는 작업 id — 지난 실패를 새 창에서 다시 보이지 않게
 * 이 창이 시작한(또는 열 때 이미 돌던) 작업만 실패 화면으로 간다.
 */
export function cleanupScreen(job: CleanupJob | null, watching: number | null): CleanupScreen {
  if (!job || job.id !== watching) return 'choose';
  if (job.state === 'running') return 'progress';
  if (job.state === 'failed') return job.failed_step === 3 ? 'failed-reclaim' : 'failed-remove';
  return 'choose';
}

export type StepState = 'done' | 'now' | 'wait' | 'skipped';

/** 진행 단계 셋의 상태. 백업을 건너뛴 작업은 1단계가 '건너뜀'. */
export function stepStates(job: CleanupJob): [StepState, StepState, StepState] {
  return ([1, 2, 3] as CleanupStep[]).map((s): StepState => {
    if (s === 1 && job.backup_skipped) return 'skipped';
    if (job.state === 'done') return 'done';
    if (s < job.step) return 'done';
    return s === job.step ? 'now' : 'wait';
  }) as [StepState, StepState, StepState];
}

/** [진단 복사] 본문 — 단계·이유. 경로·원문은 넣지 않는다. */
export function cleanupDiagText(job: CleanupJob): string {
  return [
    'spyglass cleanup failed',
    `step: ${job.failed_step ?? job.step}/3`,
    `days: ${job.days}`,
    `deleted_sessions: ${job.deleted_sessions ?? 0}`,
    `error: ${job.error ?? 'unknown'}`,
  ].join('\n');
}

/**
 * 고른 기간이 한도를 넘을 때 둘째 줄 — 한도 안에 드는 더 긴 선택지(지울 세션이 있는)가 있으면 그것부터 지우라고,
 * 없으면(90일도 넘음) 이 화면에서는 나눠 지울 수 없다고(기획 확정 문구 msg_d82853904326, 나눠 지우기는 5.2).
 */
export function tooLargeAdvice(periods: CleanupPeriodPreview[], days: number): 'longer' | 'no-split' {
  return periods.some((p) => p.days > days && !p.too_large && p.sessions > 0) ? 'longer' : 'no-split';
}
