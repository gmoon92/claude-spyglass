/**
 * 워크스페이스 의존성 버전 가드.
 *
 * 같은 패키지를 여러 워크스페이스가 선언하면 범위를 하나로 맞춘다.
 * 범위가 갈리면 bun.lock 에 버전이 둘 생기고(`@spyglass/web/i18next` 같은 중첩 항목),
 * CI(끌어올려 깔기)와 로컬(패키지별 깔기)이 서로 다른 타입을 보게 된다.
 * 같은 이름을 쓰는 범위만 비교하므로 새 패키지를 더해도 이 테스트는 그대로다.
 */

import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PACKAGES = resolve(import.meta.dir, '../../..');

/** 공유 여부를 확인할 패키지. 범위가 갈려 문제가 된 것만 올린다. */
const PINNED_TOGETHER = ['i18next'];

type Declaration = { workspace: string; range: string };

function declarations(dep: string): Declaration[] {
  const found: Declaration[] = [];
  for (const workspace of readdirSync(PACKAGES)) {
    let manifest: Record<string, Record<string, string> | undefined>;
    try {
      manifest = JSON.parse(readFileSync(join(PACKAGES, workspace, 'package.json'), 'utf8'));
    } catch {
      continue; // package.json 이 없는 폴더
    }
    for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const range = manifest[section]?.[dep];
      if (range) found.push({ workspace, range });
    }
  }
  return found;
}

describe('워크스페이스 의존성 범위', () => {
  for (const dep of PINNED_TOGETHER) {
    test(`${dep} 는 모든 워크스페이스가 같은 범위를 쓴다`, () => {
      const found = declarations(dep);
      expect(found.length).toBeGreaterThan(1);
      const ranges = new Set(found.map((d) => d.range));
      expect({ dep, ranges: [...ranges].sort(), found }).toEqual({
        dep,
        ranges: [found[0]!.range],
        found,
      });
    });
  }

  test('bun.lock 에 i18next 가 한 버전만 깔린다', () => {
    const lock = readFileSync(join(PACKAGES, '..', 'bun.lock'), 'utf8');
    const versions = new Set([...lock.matchAll(/"i18next@(\d+\.\d+\.\d+)"/g)].map((m) => m[1]));
    expect([...versions]).toHaveLength(1);
  });
});
