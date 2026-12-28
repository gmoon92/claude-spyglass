/**
 * checkpoint-files.ts — CHECKPOINT 가 디스크에서 쓰는 파일과 공간 판정
 *
 * 배경: Ladybug 0.16 은 CHECKPOINT 를 시작하며 `.wal` 을 `.wal.checkpoint` 로 바꾸고, 다 합치면 지운다. 디스크가 차서 도중에
 *   실패하면 이 파일이 남는데, 다음 CHECKPOINT 는 본 파일에 다 합치고도 이 파일을 지우지 않는다. 그대로 다시 열면 같은
 *   기록을 또 적용해 기본 키 중복으로 실패하고, 서버를 다시 띄워도 열리지 않는다.
 *   실패한 채로 다시 열면 이 파일로 되살아나지만, 라이브러리가 여는 순간 파일을 지워 합치기 전까지 기록이 메모리에만 있다.
 *   CHECKPOINT 도중 죽으면 `.shadow` 를 찾는 WAL 이 남아 그 WAL 이 있는 한 열리지 않을 때가 있다(5.2.1 도 같다). 합칠 것이 없는데
 *   부르거나 닫을 때 특히 잦다(실측).
 *
 * 호출자: client.ts(open·checkpoint·close), sync/worker.ts([다시 시작])
 */

import { constants, copyFileSync, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { getDiskFreeBytes, getDiskMinFreeBytes } from '@spyglass/storage';

/** 합치는 동안 더 쓰는 공간은 WAL 의 1.1~3.4배였다(실측). */
const SPACE_PER_WAL_BYTE = 4;

const failedCheckpointPath = (dbPath: string): string => `${dbPath}.wal.checkpoint`;

/** CHECKPOINT 를 끝낼 만큼 디스크가 남았는지. 재지 못하면 막지 않는다. */
export function hasRoomToCheckpoint(dbPath: string): boolean {
  const free = getDiskFreeBytes(dirname(dbPath));
  if (free === null) return true;
  return free >= getDiskMinFreeBytes() + pendingWalBytes(dbPath) * SPACE_PER_WAL_BYTE;
}

/**
 * 디스크가 모자라 그래프를 열거나 닫으면 안 되는 이유. 괜찮으면 null.
 * 가득 찬 디스크에 쓰면 WAL 끝이 잘리고, 그 상태로 닫으면 네이티브 소멸자가 WAL 을 쓰다 실패해 서버와 프록시가 함께 죽는다.
 */
export function lowDiskReason(dbPath: string): string | null {
  return hasRoomToCheckpoint(dbPath) ? null : 'low disk space — free up some space to use the relationship graph';
}

/**
 * WAL 을 끝까지 다시 적용하지 못해 열지 못했는지 — 디스크가 차서 쓰기가 끊기면 WAL 끝이 잘린다.
 * 이때만 읽을 수 있는 데까지 열어도 된다. 본 파일이 깨진 것과 가리려고 어느 파일의 오류인지까지 본다.
 * 잘린 자리에 따라 라이브러리가 기록의 종류나 값의 형을 읽다 실패해 문구가 달라진다(실측).
 */
export function isWalReplayFailure(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /corrupted wal file|WAL file is corrupted/i.test(message)
    || /Reading past the end of the file \S.*\.wal(\.checkpoint)? with size/.test(message)
    || /Assertion failed in file "[^"]*\/(storage\/wal|common\/types)\/[^"]*"/.test(message)
    || message.includes('Trying to a create a vector with ANY type');
}

/**
 * 끊긴 CHECKPOINT 의 일부가 본 파일에 섞여 다시 열 수 없는지.
 * 본 파일의 기본 키 색인에 아직 끝나지 않은 행이 들어 있다. WAL 을 치우면 열리지만 그 행은 다시 넣어도 들어가지 않는다(실측) — 옮겨 두고 새로 만든다(rebuild-files.ts).
 */
export function isHalfMergedMainFile(err: unknown, dbPath: string): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /Found duplicated primary key value/.test(message)
    || message.includes(`Cannot open file ${dbPath}.shadow: No such file`);
}

/** resumeInterruptedCheckpoint 가 건드리는 파일과 그 사본의 이름. */
const RESUME_FILES = ['', '.wal', '.shadow'];
const resumeCopyPath = (dbPath: string, ext: string): string => `${dbPath}${ext}.before-resume`;

/**
 * 합칠 기록 없이 부른 CHECKPOINT 가 끊긴 상태를, 라이브러리가 스스로 이어서 끝낼 수 있게 한다.
 *
 * `.wal.checkpoint` 없이 `.wal` 과 `.shadow` 만 남으면 라이브러리는 열면서 `.shadow` 를 쓸모없는 파일로 보고 먼저 지운 뒤, `.wal` 의
 *   기록대로 그 파일을 찾다가 실패한다. 한 번 열면 되살릴 수 없으므로 열기 전에 고쳐야 한다. `.wal` 을 `.wal.checkpoint` 로 바꾸면
 *   `.shadow` 를 지우지 않고 끝까지 적용한다(실측 29개 모두 빠진 행 없음).
 * 다른 프로세스가 열고 있지 않을 때만 부른다(file-lock.ts) — 합치는 중인 프로세스의 파일도 같은 모양이다.
 * 바꾸기 전에 세 파일의 사본을 남긴다. 사본은 열린 것을 본 뒤 removeResumeCopies 로 지운다.
 * @returns 이어서 끝내게 했는지. 사본을 만들지 못하면 던지고 원본은 그대로다.
 */
export function resumeInterruptedCheckpoint(dbPath: string): boolean {
  if (fileBytes(dbPath) === 0 || hasFailedCheckpoint(dbPath) || fileBytes(`${dbPath}.wal`) === 0 || fileBytes(`${dbPath}.shadow`) === 0) return false;
  // APFS 는 공간을 쓰지 않고 복제한다. 못 하는 디스크에서는 그대로 복사한다.
  for (const ext of RESUME_FILES) copyFileSync(dbPath + ext, resumeCopyPath(dbPath, ext), constants.COPYFILE_FICLONE);
  renameSync(`${dbPath}.wal`, failedCheckpointPath(dbPath));
  return true;
}

export function removeResumeCopies(dbPath: string): void {
  for (const ext of RESUME_FILES) rmSync(resumeCopyPath(dbPath, ext), { force: true });
}

/**
 * 본 파일에 다 합친 직후 끊긴 CHECKPOINT 의 WAL 때문에 열지 못했는지 — 이 그래프의 `.shadow` 는 이미 비웠는데 WAL 이 남았다.
 * 권한 거부·잠금·디스크 부족·모듈 로드 실패와 섞이지 않게 라이브러리의 문구와 파일 경로가 모두 맞고, 정말 파일이 없거나 비었을 때만 참이다.
 * 「.shadow: No such file」 은 넣지 않는다(isHalfMergedMainFile).
 */
export function isInterruptedCheckpoint(err: unknown, dbPath: string): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.includes(`Database ID for temporary file '${dbPath}.shadow' does not match`)
    && fileBytes(`${dbPath}.shadow`) === 0
    && walFiles(dbPath).length > 0;
}

/** 열기를 막는 WAL 의 이름을 바꿔 치운다. 지우지 않고, 전에 치운 것도 덮지 않는다. @returns 바꾼 이름 */
export function setAsideWal(dbPath: string): string[] {
  const at = Date.now();
  return walFiles(dbPath).map((path) => {
    let to = `${path}.unreadable-${at}`;
    for (let n = 1; existsSync(to); n++) to = `${path}.unreadable-${at}-${n}`;
    renameSync(path, to);
    return to;
  });
}

const walFiles = (dbPath: string): string[] => [`${dbPath}.wal`, failedCheckpointPath(dbPath)].filter((path) => existsSync(path));

/** 본 파일에 합칠 기록이 파일에 있는지. 없을 때 CHECKPOINT 를 부르면 얻는 것 없이 위의 못 여는 상태만 만들 수 있다. */
export function hasWalToMerge(dbPath: string): boolean {
  return fileBytes(`${dbPath}.wal`) > 0 || hasFailedCheckpoint(dbPath);
}

/** 도중에 실패한 CHECKPOINT 가 남긴 파일이 있는지. 다시 합치기 전까지는 이 파일에만 있는 기록이 있다. */
export function hasFailedCheckpoint(dbPath: string): boolean {
  return existsSync(failedCheckpointPath(dbPath));
}

/** WAL 에 있는 바이트 수. CHECKPOINT 가 이름을 바꿔 놓은 것도 센다 — 본 파일이 그대로인 동안은 줄지 않는다. */
export function pendingWalBytes(dbPath: string): number {
  return fileBytes(`${dbPath}.wal`) + fileBytes(failedCheckpointPath(dbPath));
}

/** 본 파일이 같은 파일인지 가리는 값. CHECKPOINT 는 파일을 제자리에서 고쳐 이 값이 그대로다. 파일이 없으면 null. */
export function mainFileId(dbPath: string): number | null {
  return statSync(dbPath, { throwIfNoEntry: false })?.ino ?? null;
}

/** 본 파일이 그 CHECKPOINT 뒤 그대로인지 가리는 값. 본 파일은 합칠 때만 바뀐다. 파일이 없으면 null. */
export function mainFileStamp(dbPath: string): string | null {
  return fileStamp(dbPath);
}

/** 도중에 실패한 CHECKPOINT 가 남긴 파일이 전에 본 그 파일인지 가리는 값. 파일이 없으면 null. */
export function failedCheckpointStamp(dbPath: string): string | null {
  return fileStamp(failedCheckpointPath(dbPath));
}

/** CHECKPOINT 가 성공한 직후에만 부른다 — 그때는 이 파일의 기록이 모두 본 파일에 있다. */
export function removeMergedCheckpoint(dbPath: string): void {
  rmSync(failedCheckpointPath(dbPath), { force: true });
}

function fileStamp(path: string): string | null {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat ? `${stat.size}-${stat.mtimeMs}` : null;
}

function fileBytes(path: string): number {
  return statSync(path, { throwIfNoEntry: false })?.size ?? 0;
}
