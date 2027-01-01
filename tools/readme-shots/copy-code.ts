/**
 * tools/readme-shots/copy-code.ts — 서버와 기록을 만드는 코드를 임시 폴더로 베낀다
 *
 * 파일 하나를 여는 데 수십 ms 가 걸리고 가끔 거절되는(EPERM) 맥이 있다. 임시 폴더에서는 그렇지 않다.
 * 커밋하지 않은 고침도 함께 간다. 화면은 이미 묶어 둔 packages/web/dist 를 쓴다.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, symlinkSync } from 'node:fs';
import { constants, copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Glob } from 'bun';

/** 서버가 부르는 작업 공간. */
const PACKAGES = ['server', 'storage', 'storage-graph', 'metrics', 'meta-docs', 'types'];
const PARTS = ['package.json', 'hooks', 'docs/examples', 'tools/readme-shots', ...PACKAGES.map((p) => `packages/${p}`), 'packages/web/package.json', 'packages/web/locales'];
const AT_ONCE = 16, TRIES = 10, WAIT_MS = 50;

export async function copyCode(from: string, to: string): Promise<void> {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...PARTS], { cwd: from, encoding: 'utf8', maxBuffer: 16e6 });
  if (listed.status !== 0) throw new Error(`파일 목록을 얻지 못했다: ${listed.stderr}`);
  const files = [...listed.stdout.split('\0').filter((f) => f && !f.includes('__tests__/') && existsSync(join(from, f))), ...new Glob('packages/web/dist/**/*').scanSync({ cwd: from })];
  await Promise.all([...new Set(files.map((f) => dirname(join(to, f))))].map((dir) => mkdir(dir, { recursive: true })));
  const left = [...files];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let f = left.pop(); f; f = left.pop()) await copyOne(join(from, f), join(to, f)); }));
  // 꾸러미는 이어만 둔다. 작업 공간끼리의 상대 링크는 그대로 옮겨야 베낀 것을 가리킨다.
  symlinkSync(join(from, 'node_modules'), join(to, 'node_modules'));
  for (const p of PACKAGES) {
    const linked = join(from, 'packages', p, 'node_modules');
    if (existsSync(linked)) cpSync(linked, join(to, 'packages', p, 'node_modules'), { recursive: true, verbatimSymlinks: true });
  }
}

async function copyOne(from: string, to: string): Promise<void> {
  for (let n = 1; ; n++) {
    try { return await copyFile(from, to, constants.COPYFILE_FICLONE); } catch (e) {
      if (n >= TRIES || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      await Bun.sleep(WAIT_MS);
    }
  }
}
