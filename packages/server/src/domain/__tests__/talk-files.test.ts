/** 파일의 지금 형편. 시험이 만든 폴더만 본다. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileState } from '@spyglass/storage';
import { isCommitted } from '../talk-files';

let home: string;
const at = (...names: string[]): string => join(home, ...names);
const git = (...args: string[]): void => {
  const done = Bun.spawnSync(['git', '-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-C', at('repo'), ...args]);
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
};

beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'talk-files-')));
  for (const dir of ['repo', 'Documents', 'plain']) mkdirSync(at(dir));
  for (const file of ['repo/in.md', 'repo/[a].md', 'repo/skip.log', 'Documents/a.md', 'plain/a.md']) writeFileSync(at(file), 'a');
  writeFileSync(at('repo/.gitignore'), '*.log\n');
  symlinkSync(at('Documents'), at('link'));
  symlinkSync(at('loop'), at('loop'));
});
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe('지금 있나', () => {
  it('있는 것과 없는 것을 가린다', () => {
    expect([fileState(at('plain/a.md'), home), fileState(at('plain/b.md'), home), fileState(at('plain/a.md/c'), home)]).toEqual(['here', 'gone', 'gone']);
  });
  it('허락을 묻는 폴더는 링크로 들어가도, 없는 파일이어도 보지 않는다', () => {
    for (const name of ['Documents/a.md', 'documents/none.md', 'link/a.md', 'Desktop', 'Library/Mobile Documents/x']) expect(fileState(at(name), home)).toBe('unseen');
    expect(fileState('/Volumes/disk/a.md', home)).toBe('unseen');
    expect(fileState(at('loop'), home)).toBe('unseen');
  });
});

it('커밋한 그대로면 true, 고쳤거나 새것이면 false, 알 수 없으면 null', async () => {
  git('init', '-q');
  git('add', 'in.md', '.gitignore');
  git('commit', '-qm', 'a');
  expect(await isCommitted(at('repo/in.md'))).toBe(true);
  writeFileSync(at('repo/in.md'), 'bb');
  expect(await isCommitted(at('repo/in.md'))).toBe(false);
  expect(await isCommitted(at('repo/[a].md'))).toBe(false);
  for (const name of ['repo/skip.log', 'repo/none.md', 'plain/a.md']) expect(await isCommitted(at(name))).toBeNull();
});
