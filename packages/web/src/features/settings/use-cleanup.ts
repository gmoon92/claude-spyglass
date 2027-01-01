/**
 * features/settings/use-cleanup.ts — 저장 공간과 오래된 기록 정리
 *
 * 도는 동안에는 작업 상태만 읽는다. 저장 공간은 폴더 크기를 재느라 느려 끝난 뒤에 한 번 다시 읽는다.
 * 호출 흐름: SettingsScreen → useCleanup() → CleanupDialog · settings-words.
 */
import { useState } from 'react';
import { useScreenEffect, useWhenHidden } from '../../lib/screen-visible';
import { viewKey } from '../../stores/view-store';
import { fetchCleanupJob, type CleanupJob } from './cleanup-api';
import { fetchStorageUsage } from './graph-api';
import type { StorageUsage } from './storage-logic';
import { useAsyncResource } from './use-settings-diag';

const POLL_MS = 1_500;
export const STORAGE_VIEW = viewKey('settings-storage');

export interface Cleanup {
  storage: StorageUsage | null;
  failed: boolean;
  job: CleanupJob | null;
  /** 방금 끝난 정리. */
  done: CleanupJob | null;
  open: boolean;
  show: () => void;
  close: () => void;
  started: (job: CleanupJob) => void;
  finished: (job: CleanupJob) => void;
  refetch: () => void;
}

export function useCleanup(): Cleanup {
  const { data: storage, status, refetch } = useAsyncResource(fetchStorageUsage, STORAGE_VIEW);
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<CleanupJob | null>(null);
  const [live, setLive] = useState<CleanupJob | null>(null);
  const stored = storage?.cleanup_job ?? null;
  const job = live && (!stored || live.id >= stored.id) ? live : stored;
  const running = job?.state === 'running';

  useScreenEffect(() => {
    if (!running) return undefined;
    let alive = true;
    const timer = window.setInterval(() => {
      fetchCleanupJob().then((next) => {
        if (!alive) return;
        setLive(next);
        if (next && next.state !== 'running') refetch();
      }, () => undefined);
    }, POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [running, refetch]);

  const close = (): void => setOpen(false);
  useWhenHidden(close);
  return {
    storage, failed: status === 'error', job, done, open, close, refetch,
    show: () => { setDone(null); setOpen(true); },
    started: setLive,
    finished: setDone,
  };
}
