/**
 * runtime/project-root.ts — 폴더가 속한 저장소의 뿌리. 작업 복사본(git worktree)이면 본래 저장소다. 파일은 읽기만 한다.
 * 호출자: compact-rules.ts, server again/docs.ts
 */
import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/**
 * 이 폴더가 속한 저장소의 뿌리. git 이 아니면 그 폴더다. 홈과 그 위는 프로젝트가 아니다.
 * @param mayOpen 본래 저장소를 열어도 되는지. 안 되면 작업 복사본을 뿌리로 준다.
 */
export function projectRoot(cwd: string, home: string, mayOpen: (path: string) => boolean = () => true): string | null {
  const start = resolve(cwd);
  for (let dir = start; dir !== home && dir !== dirname(dir); dir = dirname(dir)) {
    const git = statSync(join(dir, '.git'), { throwIfNoEntry: false });
    if (git) return git.isDirectory() ? dir : mainRepo(dir, mayOpen) ?? dir;
  }
  return start !== home && isFolder(start) ? start : null;
}

/** 작업 복사본의 .git 은 본래 저장소를 가리키는 파일이다. 하위 모듈이면 null. */
function mainRepo(dir: string, mayOpen: (path: string) => boolean): string | null {
  try {
    const gitDir = resolve(dir, readFileSync(join(dir, '.git'), 'utf8').replace(/^gitdir:\s*/, '').trim());
    if (!mayOpen(gitDir)) return null;
    const common = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim());
    return basename(common) === '.git' ? dirname(common) : null;
  } catch {
    return null;
  }
}
