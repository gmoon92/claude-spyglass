/**
 * 코드 변경 이력(K25) — 지금의 파일을 읽고, 작업 폴더가 달라도 같은 파일인지 가리고, 그 줄이 든 커밋을 찾는다.
 *
 * 허락을 묻는 폴더를 열지 않는 것과 git 을 부르는 법은 domain/talk-files.ts 와 같다.
 * 호출 흐름: routes/code-history.ts → 여기 → storage queries/code-history.ts
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, relative } from 'node:path';
import type { CodeFile } from '@spyglass/storage';
import { codeLine, type CodeCommitResponse, type CodeFileResponse } from '@spyglass/types';
import { askGit, fileState, repoOf } from './talk-files';

/** 이보다 큰 파일은 사람이 쓴 코드가 아니다. */
const BYTES_MAX = 400_000;

/** 저장소와 그 안의 경로. 워크트리들은 main 이 같다. */
function placeOf(path: string): { main: string; inside: string } | null {
  try {
    const repo = repoOf(path);
    if (!repo || fileState(repo.record) !== 'here') return null;
    return { main: realpathSync(repo.record.replace(/\/worktrees\/[^/]+$/, '')), inside: relative(repo.root, path) };
  } catch {
    return null;
  }
}

/** 지워진 작업 폴더는 저장소를 물을 수 없다. 저장소의 이름이 든 폴더 아래에서 경로가 같을 때만 같은 파일로 본다. */
export function codeFileOf(path: string): CodeFile {
  const mine = fileState(path) === 'here' ? placeOf(path) : null;
  const seen = new Map<string, boolean>();
  const ask = (other: string): boolean => {
    if (other === path) return true;
    if (!mine || !other.endsWith(`/${mine.inside}`)) return false;
    const state = fileState(other);
    if (state === 'unseen') return false;
    const theirs = placeOf(other);
    if (theirs) return theirs.main === mine.main && theirs.inside === mine.inside;
    const repo = basename(dirname(mine.main));
    return state === 'gone' && other.slice(0, -mine.inside.length).split('/').some((folder) => folder === repo || folder === `${repo}.worktrees`);
  };
  return {
    path,
    isSame: (other) => {
      if (!seen.has(other)) seen.set(other, ask(other));
      return seen.get(other)!;
    },
  };
}

/** 지금의 글. 읽을 수 없으면 까닭만. */
export function readCode(path: string): { state: CodeFileResponse['state']; text: string } {
  const state = fileState(path);
  if (state !== 'here') return { state, text: '' };
  try {
    const { size } = statSync(path);
    const text = size > BYTES_MAX ? '\0' : readFileSync(path, 'utf8');
    return text.includes('\0') ? { state: 'large', text: '' } : { state, text };
  } catch {
    return { state: 'gone', text: '' };
  }
}

/** 지금 그 줄이 들어 있는 커밋. 같은 줄이 둘이면 어느 것인지 몰라 말하지 않는다. */
export async function commitOf(path: string, q: string): Promise<CodeCommitResponse['commit']> {
  const at = readCode(path).text.split('\n').flatMap((l, i) => (codeLine(l) === codeLine(q) ? [i + 1] : []));
  if (at.length !== 1) return null;
  const said = await askGit(path, 'blame', '--porcelain', '--no-textconv', '-L', `${at[0]},${at[0]}`, '--', basename(path));
  const id = said && /^[0-9a-f]{40,64}/.exec(said)?.[0];
  const when = said && /^committer-time (\d+)$/m.exec(said)?.[1];
  // 0 뿐인 번호는 아직 커밋하지 않은 줄이다.
  if (!id || !when || /^0+$/.test(id)) return null;
  return { id, at: Number(when) * 1000, subject: /^summary (.*)$/m.exec(said)?.[1] ?? '' };
}
