/**
 * 운영 폴더 보호 — 테스트·작업용 워크트리·복사본의 코드가 실제 홈의 ~/.spyglass 를 쓰기로 열지 못한다.
 *
 * 진짜 홈을 건드리지 않게 「실제 홈」을 임시 폴더로 바꿔 끼운다: 판정은 인자로, 따로 띄운 프로세스는 --preload 플러그인으로.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveDataRefusal } from '../runtime/live-data-guard';
import { realUserHome } from '../runtime/real-home';

const REPO = join(import.meta.dir, '../../../..');
const CODE = 'packages/storage/src';

let dir: string;
/** 이 테스트에서 「실제 홈」 노릇을 하는 폴더. */
let home: string;
let live: string;
const code: Record<'main' | 'worktree' | 'copy', string> = { main: '', worktree: '', copy: '' };

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-live-guard-')));
  home = join(dir, 'home');
  live = join(home, '.spyglass');
  mkdirSync(live, { recursive: true });
  for (const kind of ['main', 'worktree', 'copy'] as const) {
    code[kind] = join(dir, kind, CODE);
    mkdirSync(code[kind], { recursive: true });
  }
  mkdirSync(join(dir, 'main/.git'));
  writeFileSync(join(dir, 'worktree/.git'), 'gitdir: /repo/.git/worktrees/x\n');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('liveDataRefusal', () => {
  const SERVER = '/repo/packages/server/src/index.ts';
  const refused = (path: string, codeDir: string, env: Record<string, string> = {}, main = '/x/script.ts', getHome: () => string | null = () => home): boolean =>
    liveDataRefusal(path, codeDir, { env, main, home: getHome }) !== null;

  it('운영 서버는 뜬다 — main 체크아웃과 컴파일한 앱은 홈을 알아보지도 않는다', () => {
    const noLookup = (): string => { throw new Error('실제 홈을 물었다'); };
    const db = join(live, 'spyglass.db');
    expect(refused(db, code.main, {}, SERVER, noLookup)).toBe(false);
    expect(refused(db, '/$bunfs/root', {}, '/$bunfs/root/spyglass', noLookup)).toBe(false);
    expect(refused(db, 'B:\\~BUN\\root', {}, 'B:\\~BUN\\root\\spyglass.exe', noLookup)).toBe(false);
    // 셸에 NODE_ENV=test 가 남아 있어도 서버를 직접 띄운 것은 테스트가 아니다
    expect(refused(db, code.main, { NODE_ENV: 'test' }, SERVER, noLookup)).toBe(false);
    expect(refused(db, '/$bunfs/root', { NODE_ENV: 'test' }, '/$bunfs/root/spyglass', noLookup)).toBe(false);
  });

  it('실제 홈을 알 수 없으면 막지 않는다(사용자 항목이 없는 컨테이너)', () => {
    expect(refused(join(live, 'spyglass.db'), code.copy, {}, SERVER, () => null)).toBe(false);
  });

  it('워크트리와 .git 이 없는 복사본은 운영 폴더를 쓰지 못한다', () => {
    for (const path of ['spyglass.db', 'graph', 'graph/sync_state.json', 'logs/server.log', '']) {
      expect(refused(join(live, path), code.worktree)).toBe(true);
      expect(refused(join(live, path), code.copy)).toBe(true);
    }
    expect(refused(join(live, 'spyglass.db'), code.worktree, {}, join(dir, 'worktree/packages/server/src/index.ts'))).toBe(true);
    // packages/ 밖으로 묶어 낸 코드
    expect(refused(join(live, 'spyglass.db'), join(dir, 'main/dist'))).toBe(true);
  });

  it('임시 홈·메모리 DB·이름이 비슷한 폴더는 그대로 쓴다', () => {
    for (const path of [join(dir, 'tmp-home/.spyglass/spyglass.db'), ':memory:', '', 'relative.db', join(home, '.spyglass-old/a.db'), join(home, 'a.db')]) {
      expect(refused(path, code.worktree, { NODE_ENV: 'test' })).toBe(false);
    }
  });

  it('링크나 .. 로 돌아서 가도 막는다', () => {
    const link = join(dir, 'link');
    symlinkSync(live, link);
    expect(refused(join(link, 'spyglass.db'), code.worktree)).toBe(true);
    expect(refused(`${dir}/other/../home/.spyglass/new/deep.db`, code.worktree)).toBe(true);
  });

  it('테스트는 main 체크아웃에서도 막고, SPYGLASS_TEST_REAL_HOME=1 이면 연다', () => {
    const db = join(live, 'spyglass.db');
    expect(refused(db, code.main, { NODE_ENV: 'test' })).toBe(true);
    expect(refused(db, code.main)).toBe(false);
    expect(refused(db, code.worktree, { NODE_ENV: 'test', SPYGLASS_TEST_REAL_HOME: '1' })).toBe(false);
    expect(refused(db, code.worktree, { SPYGLASS_TEST_REAL_HOME: '1' })).toBe(true);
  });

  it('무엇을 하면 되는지 알려 준다', () => {
    const message = liveDataRefusal(join(live, 'spyglass.db'), code.worktree, { env: {}, main: '', home: () => home });
    expect(message).toContain(join(live, 'spyglass.db'));
    expect(message).toContain('HOME');
    expect(message).toContain('temporary folder');
    expect(message).toContain('git clone');
    expect(message).toContain('install the app');
  });
});

describe('realUserHome', () => {
  it('바꾼 HOME 을 따르지 않는다', () => {
    const run = (value: string): string => Bun.spawnSync(
      [process.execPath, '-e', `console.log((await import(${JSON.stringify(join(import.meta.dir, '../runtime/real-home.ts'))})).realUserHome())`],
      { env: { ...process.env, HOME: value, USERPROFILE: value } },
    ).stdout.toString().trim();
    expect(run(dir)).toBe(realUserHome()!);
    expect(realUserHome()).not.toBe(process.env.HOME!);
  });
});

describe('따로 띄운 프로세스 — 「실제 홈」만 바꿔 끼움', () => {
  const IS_MAIN_CHECKOUT = statSync(join(REPO, '.git'), { throwIfNoEntry: false })?.isDirectory() ?? false;
  const TIMEOUT_MS = 60_000;
  const from = (pkg: string): string => JSON.stringify(join(REPO, 'packages', pkg));
  const open = `import { getDatabase } from ${from('storage/src/connection.ts')};\n`;

  type Result = { out: string; live: string[] };
  /** 파일을 열 때마다 검사하는 기계에서는 프로세스 하나에 십여 초가 걸려 한꺼번에 띄운다. */
  const runs = {} as Record<'test' | 'script' | 'given' | 'rest', Promise<Result>>;

  /** cwd 는 bunfig 가 없는 폴더라 HOME 을 바꾸는 preload 가 걸리지 않는다. 「실제 홈」은 이 프로세스의 HOME 이다. */
  async function run(name: string, source: string, env: Record<string, string> = {}): Promise<Result> {
    const cwd = join(dir, name);
    const fake = join(cwd, 'home');
    mkdirSync(join(fake, '.spyglass'), { recursive: true });
    writeFileSync(join(cwd, 'fake-home.ts'), `Bun.plugin({ name: 'fake-home', setup(b) {
      b.onLoad({ filter: /runtime[\\\\/]real-home\\.ts$/ }, () => ({ loader: 'ts', contents: 'export const realUserHome = () => ' + JSON.stringify(process.env.HOME) }));
    } });\n`);
    writeFileSync(join(cwd, name), source);
    const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(SPYGLASS_|SPGLASS_|NODE_ENV$)/.test(k)));
    const child = Bun.spawn([process.execPath, ...(name.includes('.test.') ? ['test'] : []), '--preload', './fake-home.ts', `./${name}`], {
      cwd, env: { ...base, HOME: fake, USERPROFILE: fake, ...env }, stdout: 'pipe', stderr: 'pipe',
    });
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { out: out + err, live: readdirSync(join(fake, '.spyglass')).sort() };
  }

  beforeAll(() => {
    runs.test = run('copy.test.ts', `import { it } from 'bun:test';\n${open}it('x', () => { getDatabase(); console.log('OPENED'); });\n`);
    runs.script = run('script.ts', `${open}getDatabase();\nconsole.log('OPENED');\n`, { SPYGLASS_HOME: join(dir, 'elsewhere/.spyglass') });
    runs.given = run('given.ts', `import { getDefaultDbPath } from ${from('storage/src/connection.ts')};\nconsole.log('PATH=' + getDefaultDbPath());\n`, { SPYGLASS_DB_PATH: '/given/x.db' });
    runs.rest = run('rest.test.ts', `import { it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from ${from('storage/src/migrator.ts')};
import { getSyncStatePath, getGraphDbPath } from ${from('storage-graph/src/runtime/paths.ts')};
it('x', () => {
  for (const path of [getSyncStatePath, getGraphDbPath]) { try { path(); console.log('GOT PATH'); } catch (e) { console.log(String(e)); } }
  const db = new Database(':memory:'); db.close();
  try { runMigrations(db); } catch { console.log('MIGRATION FAILED'); }
});\n`);
  });

  it('bunfig 가 없는 폴더에서 돌린 테스트는 기본 DB 를 열지 못한다', async () => {
    const r = await runs.test;
    expect(r.out).toContain('temporary folder');
    expect(r.out).not.toContain('OPENED');
    expect(r.live).toEqual([]);
  }, TIMEOUT_MS);

  it('SPYGLASS_HOME 만 임시 폴더로 준 워크트리 스크립트는 기본 DB 를 열지 못한다(main 체크아웃에서는 연다)', async () => {
    const r = await runs.script;
    expect(r.out).toContain(IS_MAIN_CHECKOUT ? 'OPENED' : 'temporary folder');
    expect(r.out).not.toContain(IS_MAIN_CHECKOUT ? 'temporary folder' : 'OPENED');
    expect(r.live.includes('spyglass.db')).toBe(IS_MAIN_CHECKOUT);
  }, TIMEOUT_MS);

  it('기본 DB 는 서버처럼 SPYGLASS_DB_PATH 를 따른다', async () => {
    expect((await runs.given).out).toContain('PATH=/given/x.db');
  }, TIMEOUT_MS);

  it('그래프 폴더와 마이그레이션 실패 로그도 운영 폴더에 만들지 않는다', async () => {
    const r = await runs.rest;
    expect(r.out).toContain('temporary folder');
    expect(r.out).not.toContain('GOT PATH');
    expect(r.out).toContain('MIGRATION FAILED');
    expect(r.live).toEqual([]);
  }, TIMEOUT_MS);
});
