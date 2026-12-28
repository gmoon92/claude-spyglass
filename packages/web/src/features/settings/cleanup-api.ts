/**
 * features/settings/cleanup-api.ts — 오래된 기록 정리(5.1 B1) API. 응답 모양은 server runtime/manual-cleanup.ts 와 1:1.
 *
 *  - GET  /api/settings/storage/cleanup          미리보기(7·30·90일 한 번에)·백업 가능 여부·자동 정리 값·작업 상태
 *  - POST /api/settings/storage/cleanup          시작 { days, cutoff, confirm_no_backup } → 202 { job }
 *  - POST /api/settings/storage/cleanup/reclaim  3단계(공간 되찾기)만 다시 → 202 { job }
 *  - GET  /api/settings/storage/cleanup/job      작업 상태만 { job } — 도는 동안 1.5초마다 읽는다(크기·압축 통계를 재지 않는 가벼운 길).
 * 처음 상태는 GET /api/settings/storage 의 cleanup_job 으로 안다(창을 닫아도 저장 공간 줄이 단계를 보인다).
 */

export type CleanupStep = 1 | 2 | 3;

export interface CleanupJob {
  id: number;
  days: number;
  cutoff: number;
  state: 'running' | 'done' | 'failed';
  step: CleanupStep;
  failed_step: CleanupStep | null;
  error: string | null;
  started_at: number;
  finished_at: number | null;
  expected_sessions: number | null;
  deleted_sessions: number | null;
  /** 2단계가 도중에 실패했을 때 그 전에 지운 행 수. 세지 못했으면 null. 옛 서버는 없다(모두 되돌렸다). */
  removed_rows?: number | null;
  backup: { path: string; bytes: number } | null;
  backup_skipped: boolean;
  /** 멈췄다 이어서 끝낸 정리라 백업이 둘 남았으면 그 수와 크기. 옛 서버는 없다. */
  kept_backups?: { count: number; bytes: number } | null;
  freed_bytes: number | null;
  unreclaimed_bytes: number | null;
  reclaim: 'incremental' | 'deferred' | null;
  reclaim_only: boolean;
}

export interface CleanupPeriodPreview {
  days: number;
  cutoff: number;
  sessions: number;
  kept_sessions: number;
  oldest_at: number | null;
  estimated_bytes: number;
  after_bytes: number | null;
  /** 한 번에 지우기에는 행이 너무 많다(서버 한도). 옛 서버는 없다. */
  too_large?: boolean;
  /** 함께 지워질 보관 파일 수 — 그 안의 원본 요청은 백업에 없다. 옛 서버는 없다. */
  archive_files?: number;
}

export interface CleanupPreview {
  generated_at: number;
  total_bytes: number | null;
  periods: CleanupPeriodPreview[];
  /** 한도를 넘는 선택지가 하나라도 있나. 옛 서버는 없다. */
  too_large?: boolean;
  /** unfinished = 앞의 정리가 일부만 지우고 멈춰 그 백업을 지켜야 한다. unfinished·required_bytes 는 옛 서버에 없다. */
  backup: { possible: boolean; needed_bytes: number; required_bytes?: number; unfinished?: boolean; free_bytes: number | null; path: string };
  auto: { retention_days: number; last_cleanup: unknown; next_after: number };
  job: CleanupJob | null;
}

/** 시작 거절 이유(server StartError). */
export type CleanupStartError = 'bad_days' | 'busy' | 'stale_preview' | 'backup_unavailable' | 'backup_no_room' | 'too_large';

export type CleanupStartResult = { ok: true; job: CleanupJob } | { ok: false; error: CleanupStartError | 'network' };

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export async function fetchCleanupPreview(signal?: AbortSignal): Promise<CleanupPreview> {
  const res = await fetch('/api/settings/storage/cleanup', signal ? { signal } : undefined);
  const json = (await res.json()) as Envelope<CleanupPreview>;
  if (!json.success || !json.data) throw new Error(json.error || 'cleanup preview failed');
  return json.data;
}

export async function fetchCleanupJob(signal?: AbortSignal): Promise<CleanupJob | null> {
  const res = await fetch('/api/settings/storage/cleanup/job', signal ? { signal } : undefined);
  const json = (await res.json()) as Envelope<{ job: CleanupJob | null }>;
  if (!json.success || !json.data) throw new Error(json.error || 'cleanup job failed');
  return json.data.job;
}

async function post(path: string, body?: unknown): Promise<CleanupStartResult> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json()) as Envelope<{ job: CleanupJob }>;
    if (json.success && json.data) return { ok: true, job: json.data.job };
    return { ok: false, error: (json.error as CleanupStartError | undefined) ?? 'network' };
  } catch {
    return { ok: false, error: 'network' };
  }
}

export function startCleanup(input: { days: number; cutoff: number; confirmNoBackup: boolean }): Promise<CleanupStartResult> {
  return post('/api/settings/storage/cleanup', { days: input.days, cutoff: input.cutoff, confirm_no_backup: input.confirmNoBackup });
}

export function startReclaim(): Promise<CleanupStartResult> {
  return post('/api/settings/storage/cleanup/reclaim');
}
