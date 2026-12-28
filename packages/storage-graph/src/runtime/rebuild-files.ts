/**
 * rebuild-files.ts — 열 수 없게 된 그래프 파일을 옮겨 두기 (다시 만들기의 파일 쪽)
 *
 * 배경: CHECKPOINT 도중 죽으면 아주 드물게 본 파일에 끝나지 않은 행이 섞여 영영 열리지 않는다(checkpoint-files.ts isHalfMergedMainFile).
 *   그래프는 원본 DB 에서 다시 만들 수 있는 사본이라, 파일을 `unreadable-<시각>/` 로 옮기고 빈 그래프부터 다시 채운다. 지우지 않는다.
 *
 * 도중에 죽어도 이어진다: 옮기기 전에 `unreadable-<시각>.moving/` 을 만들고, 다 옮기고 위치 기록까지 0 으로 적은 뒤에 이름을 확정한다.
 *   `.moving` 이 남아 있으면 다음에 열 때 나머지를 옮긴다. 파일은 늘 두 폴더 중 한 곳에 있다(같은 디스크 안의 이름 바꾸기).
 *
 * 호출자: client.ts(open), sync/worker.ts(다 채운 뒤 더 오래된 폴더 지우기)
 */

import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getDiskFreeBytes, getDiskMinFreeBytes } from '@spyglass/storage';

const MOVING_SUFFIX = '.moving';
const MOVED_DIR = /^unreadable-\d+$/;
const MOVING_DIR = /^unreadable-\d+\.moving$/;

/** 옮겨 둔 것과 새로 만드는 것이 함께 있으므로 그래프 크기의 두 배가 남아야 한다. 재지 못하면 시작하지 않는다. */
export function hasRoomToRebuild(dbPath: string): boolean {
  const free = getDiskFreeBytes(dirname(dbPath));
  if (free === null) return false;
  const size = graphFiles(dbPath).reduce((sum, name) => sum + (statSync(join(dirname(dbPath), name), { throwIfNoEntry: false })?.size ?? 0), 0);
  return free >= getDiskMinFreeBytes() + size * 2;
}

/** 옮기기를 시작한다는 표시. 이 폴더가 생긴 뒤에는 도중에 죽어도 다음에 이어서 끝낸다. */
export function beginMoveAside(dbPath: string): void {
  const dir = dirname(dbPath);
  let at = Date.now();
  while (existsSync(join(dir, `unreadable-${at}`))) at++;
  mkdirSync(join(dir, `unreadable-${at}${MOVING_SUFFIX}`), { mode: 0o700 });
}

/** 옮기다 만 폴더가 있는지. */
export function hasUnfinishedMove(dbPath: string): boolean {
  return listDir(dirname(dbPath)).some((name) => MOVING_DIR.test(name));
}

/**
 * 그래프 파일과 위치 기록을 표시해 둔 폴더로 모두 옮기고 이름을 확정한다.
 * 위치 기록을 가장 먼저 옮긴다 — 도중에 멈춘 채 다른 버전이 열어도 위치가 0 이라 빠진 행이 생기지 않는다.
 * 이미 옮긴 이름이 또 있으면 그 뒤에 새로 생긴 파일이므로 덮지 않고 둔다.
 *
 * @param resetPosition 위치 기록을 0 으로 적는다. 적지 못했으면 false — 이름을 확정하지 않고 다음에 다시 한다.
 * @returns 옮겨 둔 폴더 이름. 위치를 적지 못했으면 null.
 */
export function finishMoveAside(dbPath: string, statePath: string, resetPosition: (movedTo: string) => boolean): string | null {
  const dir = dirname(dbPath);
  const moving = listDir(dir).filter((name) => MOVING_DIR.test(name)).sort().at(-1);
  if (!moving) return null;
  for (const name of [basename(statePath), ...graphFiles(dbPath).sort().reverse()]) {
    const to = join(dir, moving, name);
    if (existsSync(join(dir, name)) && !existsSync(to)) renameSync(join(dir, name), to);
  }
  const movedTo = moving.slice(0, -MOVING_SUFFIX.length);
  if (!resetPosition(movedTo)) return null;
  renameSync(join(dir, moving), join(dir, movedTo));
  return movedTo;
}

/** 새 그래프가 다 채워진 뒤에만 부른다 — 옮겨 둔 폴더는 가장 최근 하나만 남긴다. */
export function removeOlderMovedGraphs(dbPath: string): void {
  const dir = dirname(dbPath);
  const time = (name: string): number => Number(name.slice('unreadable-'.length));
  const moved = listDir(dir).filter((name) => MOVED_DIR.test(name)).sort((a, b) => time(a) - time(b));
  for (const name of moved.slice(0, -1)) rmSync(join(dir, name), { recursive: true, force: true });
}

/** 본 파일과 이름이 그 뒤로 이어지는 파일(.wal·.shadow·사본·전에 치워 둔 WAL). */
function graphFiles(dbPath: string): string[] {
  return listDir(dirname(dbPath)).filter((name) => name.startsWith(basename(dbPath)));
}

function listDir(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir) : [];
}
