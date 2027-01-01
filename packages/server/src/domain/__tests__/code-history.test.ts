/** 같은 파일인지 가리기와 그 줄이 든 커밋. 시험이 만든 저장소만 본다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codeFileOf, commitOf, readCode } from '../code-history';

let home: string;
const at = (...names: string[]): string => join(home, ...names);
const git = (repo: string, ...args: string[]): string => {
  const done = Bun.spawnSync(['git', '-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-C', at(repo), ...args]);
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

beforeAll(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'code-history-')));
  for (const repo of ['shop', 'other']) {
    mkdirSync(at(repo, 'src'), { recursive: true });
    writeFileSync(at(repo, 'src/cart.js'), 'const total = sum(items)\n}\n}\n');
    git(repo, 'init', '-q');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', '합계를 센다');
  }
  git('shop', 'worktree', 'add', '-q', at('shop.worktrees/fix'));
}, 60_000);
afterAll(() => rmSync(home, { recursive: true, force: true }));

it('작업 폴더가 달라도 저장소와 그 안의 경로가 같으면 같은 파일이다. 이름만 같은 것은 아니다', () => {
  const { isSame } = codeFileOf(at('shop/src/cart.js'));
  const same = ['shop/src/cart.js', 'shop.worktrees/fix/src/cart.js', 'shop.worktrees/gone/src/cart.js'];
  const not = ['other/src/cart.js', 'shop/cart.js', 'gone/src/cart.js', 'shop/lib/src/cart.js'];
  expect([...same, ...not].map((p) => isSame(at(p)))).toEqual([true, true, true, false, false, false, false]);
  expect(codeFileOf(at('shop.worktrees/fix/src/cart.js')).isSame(at('shop/src/cart.js'))).toBe(true);
});

it('지금 그 줄이 든 커밋을 말한다. 같은 줄이 둘이거나 아직 커밋하지 않은 줄이면 말하지 않는다', async () => {
  const file = at('shop/src/cart.js');
  expect(await commitOf(file, '  const total = sum(items)')).toEqual({ id: git('shop', 'rev-parse', 'HEAD'), at: expect.any(Number), subject: '합계를 센다' });
  expect([await commitOf(file, '}'), await commitOf(file, 'const none = 0')]).toEqual([null, null]);
  writeFileSync(at('shop.worktrees/fix/src/cart.js'), 'const fresh = sum(items)\n');
  expect(await commitOf(at('shop.worktrees/fix/src/cart.js'), 'const fresh = sum(items)')).toBeNull();
});

it('글이 아닌 파일과 없는 파일은 까닭만 준다', () => {
  writeFileSync(at('image.js'), 'a\0b');
  expect([readCode(at('image.js')), readCode(at('none.js'))]).toEqual([{ state: 'large', text: '' }, { state: 'gone', text: '' }]);
});
