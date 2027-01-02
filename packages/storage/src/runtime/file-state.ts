/**
 * runtime/file-state.ts — 허락을 묻게 하지 않고 파일이나 폴더가 있는지 본다.
 *
 * 데스크탑, 문서, 다운로드, iCloud, 연결한 디스크는 들여다보면 맥이 허락을 묻거나 답이 늦다. 그 안은 열지 않고 unseen 으로 답한다.
 * 호출자: compact-rules.ts, server domain/talk-files.ts
 */
import { lstatSync, readlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { TalkFile } from '@spyglass/types';

const LINKS_MAX = 40;

/** 연결한 디스크는 느리거나 허락을 묻는다. 맥의 폴더 이름은 대소문자를 가리지 않는다. */
function isGuarded(path: string, home: string): boolean {
  const at = `${path.toLowerCase()}/`;
  return [join(home, 'Desktop'), join(home, 'Documents'), join(home, 'Downloads'), join(home, 'Library/Mobile Documents'), join(home, 'Library/CloudStorage'), '/Volumes']
    .some((root) => at.startsWith(`${root.toLowerCase()}/`));
}

/** 링크가 가리키는 곳도 허락을 묻는 폴더일 수 있어 한 칸씩 따라간다. */
export function fileState(path: string, home = homedir()): TalkFile['state'] {
  let at = '/';
  let links = 0;
  const rest = resolve(path).split('/').filter(Boolean);
  while (rest.length > 0) {
    if (isGuarded(join(at, ...rest), home)) return 'unseen';
    const next = join(at, rest.shift()!);
    try {
      if (!lstatSync(next).isSymbolicLink()) { at = next; continue; }
      if (++links > LINKS_MAX) return 'unseen';
      rest.unshift(...resolve(at, readlinkSync(next)).split('/').filter(Boolean));
      at = '/';
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      return code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : 'unseen';
    }
  }
  return 'here';
}
