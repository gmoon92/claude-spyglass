/**
 * runtime/cleanup-backup.ts — 오래된 기록 정리가 지우기 전에 만드는 백업의 자리와, 끝나지 않은 정리의 표시.
 *
 * 백업은 DB 옆 backups/before-cleanup.db 하나다(다음 정리의 백업이 바꾼다). 지우기는 나눠서 하므로 도중에 멈추면 일부만
 * 지워진 DB 가 남는다. 그때 백업을 새로 만들어 덮으면 먼저 지운 기록을 되돌릴 길이 없다.
 *  - 지우기 직전에 표시 파일을 두고, 끝까지 지운 뒤에 없앤다. 파일이라 서버가 꺼졌다 켜져도 남는다.
 *  - 표시가 있으면 새 백업은 다른 이름으로 만든다. 이어서 한 정리도 멈추면 다음 정리가 둘째 백업만 바꾼다(언제나 둘까지).
 *  - 이어서 끝까지 지워도 둘을 모두 남긴다. 첫 백업에는 먼저 지운 기록이, 둘째에는 그 뒤에 쌓인 기록이 있어 하나로는 다
 *    되돌릴 수 없다. 다음 정리가 새 백업을 온전히 만든 뒤에 둘을 그것으로 바꾼다.
 *
 * 호출: runtime/manual-cleanup.ts, runtime/storage-usage.ts(keptBackups)
 */
import { closeSync, existsSync, fsyncSync, openSync, rmSync, statSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';

const at = (dbPath: string, name: string): string => join(dirname(dbPath), 'backups', name);
const first = (dbPath: string): string => at(dbPath, 'before-cleanup.db');
const next = (dbPath: string): string => at(dbPath, 'before-cleanup-next.db');
const mark = (dbPath: string): string => at(dbPath, 'before-cleanup.unfinished');

/** 앞의 정리가 일부만 지우고 멈췄고, 그때의 백업이 남아 있나. */
export function hasUnfinishedBackup(dbPath: string): boolean {
  return existsSync(mark(dbPath)) && existsSync(first(dbPath));
}

/** 새 백업을 쓸 자리. */
export function backupTarget(dbPath: string): string {
  return hasUnfinishedBackup(dbPath) ? next(dbPath) : first(dbPath);
}

/** 지우기 직전에 부른다 — 표시를 디스크에 쓴 뒤에 돌아온다. 쓰지 못하면 던진다(지우지 않게). */
export function markUnfinished(dbPath: string): void {
  const fd = openSync(mark(dbPath), 'w', 0o600);
  try {
    writeSync(fd, new Date().toISOString());
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** 끝까지 지웠거나 하나도 지우지 않았을 때 부른다. */
export function clearUnfinished(dbPath: string): void {
  rmSync(mark(dbPath), { force: true });
}

/** 새 백업을 온전히 만든 뒤에 부른다 — 끝난 정리가 남긴 둘째 백업을 지운다. 멈춘 정리를 잇는 중이면 그대로 둔다. */
export function dropFinishedBackup(dbPath: string): void {
  if (!hasUnfinishedBackup(dbPath)) rmSync(next(dbPath), { force: true });
}

export interface KeptBackups { count: number; bytes: number }

/** 이어서 끝낸 정리가 남긴 백업 둘의 수와 크기. 하나거나 없거나, 아직 멈춘 채면 null. */
export function keptBackups(dbPath: string): KeptBackups | null {
  if (existsSync(mark(dbPath))) return null;
  try {
    return { count: 2, bytes: statSync(first(dbPath)).size + statSync(next(dbPath)).size };
  } catch {
    return null;
  }
}
