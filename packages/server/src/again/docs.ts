/**
 * again/docs.ts — 「또」 하나의 금을 그을 수 있는 문서: 그것이 나온 프로젝트의 것과 전역(~/.claude)의 것. 파일은 읽기만 한다.
 *
 * 작업 복사본(git worktree)에서 돈 대화는 본래 저장소의 문서를 본다. 차례는 CLAUDE.md, 규칙, 스킬과 명령, 에이전트다.
 * 호출자: again/door.ts
 */
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';

const MAX_BYTES = 1_000_000;
/** 점 폴더 아래의 것은 작업 복사본이나 임시 파일이다. .claude 만 규칙의 자리다. */
const IN_DOT_FOLDER = /(^|\/)\.(?!claude\/)[^/]+\//;

export interface DocFile { path: string; /** 내용의 지문. */ print: string; text: string; changed: number }

const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** 이 폴더가 속한 저장소의 뿌리. git 이 아니면 그 폴더다. 홈과 그 위는 프로젝트가 아니다. */
export function projectRoot(cwd: string, home: string): string | null {
  const start = resolve(cwd);
  for (let dir = start; dir !== home && dir !== dirname(dir); dir = dirname(dir)) {
    const git = statSync(join(dir, '.git'), { throwIfNoEntry: false });
    if (git) return git.isDirectory() ? dir : mainRepo(dir) ?? dir;
  }
  return start !== home && isFolder(start) ? start : null;
}

/** 작업 복사본의 .git 은 본래 저장소를 가리키는 파일이다. 하위 모듈이면 null. */
function mainRepo(dir: string): string | null {
  try {
    const gitDir = resolve(dir, readFileSync(join(dir, '.git'), 'utf8').replace(/^gitdir:\s*/, '').trim());
    const common = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim());
    return basename(common) === '.git' ? dirname(common) : null;
  } catch {
    return null;
  }
}

function rulesIn(folder: string): string[] {
  try {
    return readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((p) => p.endsWith('.md')).map((p) => join(folder, p));
  } catch {
    return [];
  }
}

const rankOf = (path: string): number => (/^CLAUDE(\.local)?\.md$/.test(basename(path)) ? 0 : path.includes(`${sep}rules${sep}`) ? 1 : path.includes(`${sep}agents${sep}`) ? 3 : 2);

/** 물을 차례대로. 있는지는 읽을 때 안다. */
export function docPaths(db: Database, cwds: string[], home = homedir()): string[] {
  const roots = [...new Set(cwds.map((c) => projectRoot(c, home)).filter((r) => r !== null))];
  const known = db.query(`SELECT file_path FROM meta_documents WHERE deleted_at IS NULL AND file_path IS NOT NULL
    UNION SELECT file_path FROM doc_loads WHERE source = 'instructions'`).values().map(([p]) => p as string).filter((p) => p.endsWith('.md'));
  const inside = (folder: string): string[] => known.filter((p) => p.startsWith(`${folder}/`) && !IN_DOT_FOLDER.test(p.slice(folder.length + 1)));
  const global = join(home, '.claude');
  const paths = [
    ...roots.flatMap((root) => [join(root, 'CLAUDE.md'), join(root, 'CLAUDE.local.md'), join(root, '.claude', 'CLAUDE.md'), ...rulesIn(join(root, '.claude', 'rules')), ...inside(root)]),
    join(global, 'CLAUDE.md'), ...rulesIn(join(global, 'rules')), ...inside(global),
  ];
  return [...new Set(paths)].map((path) => ({ path, rank: rankOf(path) })).sort((a, b) => a.rank - b.rank).map((d) => d.path);
}

/** 바뀌지 않은 파일은 다시 읽지 않는다. */
const seen = new Map<string, DocFile & { stamp: string }>();
export const forgetDocs = (): void => seen.clear();

/** 없거나 읽지 못하는 파일은 빠진다. */
export async function readDocs(paths: string[]): Promise<DocFile[]> {
  const files = await Promise.all(paths.map(async (path) => {
    try {
      const s = await stat(path);
      if (!s.isFile() || s.size > MAX_BYTES) return null;
      const stamp = `${s.mtimeMs}.${s.size}`;
      const before = seen.get(path);
      if (before?.stamp === stamp) return before;
      const text = await readFile(path, 'utf8');
      const file = { path, text, stamp, changed: Math.floor(s.mtimeMs), print: createHash('sha256').update(text).digest('base64url').slice(0, 16) };
      seen.set(path, file);
      return file;
    } catch {
      return null;
    }
  }));
  return files.filter((f) => f !== null);
}
