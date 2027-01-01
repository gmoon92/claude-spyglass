/**
 * 대화가 만들고 고친 파일(K24)에 지금의 형편을 붙인다.
 *
 * 데스크탑, 문서, 다운로드, iCloud 안은 들여다보면 맥이 허락을 묻는다. 묻게 하지 않으려고 이름과 때만 준다.
 * 호출 흐름: routes/talk-files.ts → 여기 → storage queries/talk-files.ts
 */
import type { Database } from 'bun:sqlite';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { getTalkFiles } from '@spyglass/storage';
import type { TalkFile, TalkFilesResponse } from '@spyglass/types';

const LINKS_MAX = 40;
const GIT_TIMEOUT_MS = 5_000;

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

export function filesOf(db: Database, sessionId: string): TalkFilesResponse {
  const { rows, temp } = getTalkFiles(db, sessionId);
  const names = new Map<string, number>();
  for (const { path } of rows) names.set(basename(path), (names.get(basename(path)) ?? 0) + 1);
  const files = rows
    .map((r) => ({ ...r, name: names.get(basename(r.path))! > 1 ? join(basename(dirname(r.path)), basename(r.path)) : basename(r.path), state: fileState(r.path) }))
    .sort((a, b) => Number(b.made) - Number(a.made) || Number(a.state === 'gone') - Number(b.state === 'gone') || b.at - a.at);
  return { rows: files, temp };
}

/** 그 파일이 든 저장소와 그 기록의 자리. 기록은 다른 폴더에 있기도 하다(워크트리). 저장소가 아니면 null. */
export function repoOf(path: string): { root: string; record: string } | null {
  for (let at = dirname(path); ; at = dirname(at)) {
    const git = join(at, '.git');
    const found = lstatSync(git, { throwIfNoEntry: false });
    if (found?.isDirectory()) return { root: at, record: git };
    if (found) {
      const to = /^gitdir: (.+)$/m.exec(readFileSync(git, 'utf8'))?.[1];
      return to ? { root: at, record: resolve(at, to) } : null;
    }
    if (at === dirname(at)) return null;
  }
}

async function run(command: string[]): Promise<string | null> {
  // 반만 받아 둔 저장소는 모자란 것을 바깥에서 받아 온다. 그러지 않게 한다.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))), GIT_NO_LAZY_FETCH: '1' };
  try {
    const p = Bun.spawn(command, { env, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: GIT_TIMEOUT_MS });
    const text = await new Response(p.stdout).text();
    return (await p.exited) === 0 ? text : null;
  } catch {
    return null;
  }
}

/** 맥의 /usr/bin/git 은 개발 도구가 없으면 설치 창을 띄우는 껍데기라 도구가 있는지부터 본다. */
async function gitProgram(): Promise<string | null> {
  const git = Bun.which('git');
  if (git !== '/usr/bin/git' || process.platform !== 'darwin') return git;
  return (await run(['/usr/bin/xcode-select', '-p'])) === null ? null : git;
}

/** 저장소를 바꾸지 않고 그 파일의 폴더에서 git 에 묻는다. 물을 수 없으면 null. */
export async function askGit(path: string, ...args: string[]): Promise<string | null> {
  if (fileState(path) !== 'here') return null;
  let record: string | undefined;
  try { record = repoOf(path)?.record; } catch { return null; }
  if (record === undefined || fileState(record) !== 'here') return null;
  const git = await gitProgram();
  if (git === null) return null;
  return run([git, '--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-C', dirname(path), ...args]);
}

/** 지금 그 파일이 커밋된 그대로인가. 알 수 없으면 null. */
export async function isCommitted(path: string): Promise<boolean | null> {
  const changed = await askGit(path, 'status', '--porcelain', '--ignored', '--untracked-files=all', '--ignore-submodules=all', '--', basename(path));
  // 일부러 담지 않기로 한 파일(!!)은 들어갈 일이 없다.
  return changed === null || changed.startsWith('!!') ? null : changed === '';
}
