/**
 * 시험·배포·로컬이 같은 Bun(.bun-version)을 쓴다.
 * 왜: 원격 시험 1.2, 배포 1.3.12, 로컬 1.4.4 로 갈려 배포 파일에서만 나는 결함 둘을 로컬 시험이 보지 못했다.
 */
import { expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../../../..');
const WANTED = readFileSync(join(ROOT, '.bun-version'), 'utf8').trim();

it(`지금 도는 Bun 이 .bun-version 과 같다`, () => {
  if (Bun.version !== WANTED) {
    throw new Error(`bun 을 ${WANTED} 로 맞추라 (지금 ${Bun.version}). 배포 파일이 ${WANTED} 로 만들어지므로 다른 버전의 시험 결과는 믿을 수 없다. 버전을 올리려면 .bun-version 을 고친다.`);
  }
});

it('워크플로는 Bun 버전을 따로 적지 않고 .bun-version 을 읽는다', () => {
  const dir = join(ROOT, '.github/workflows');
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f))) {
    const text = readFileSync(join(dir, file), 'utf8');
    const setups = text.match(/uses: oven-sh\/setup-bun@/g)?.length ?? 0;
    const fromFile = text.match(/bun-version-file: \.bun-version\b/g)?.length ?? 0;
    expect({ file, fromFile, fixed: /\bbun-version:/.test(text) }).toEqual({ file, fromFile: setups, fixed: false });
  }
});
