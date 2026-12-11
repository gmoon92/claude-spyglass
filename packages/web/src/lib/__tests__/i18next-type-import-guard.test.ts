/**
 * 화면 코드는 i18next 타입(TFunction 등)을 직접 가져오지 않는다 (5.1.1, CI web typecheck run 48816465273)
 *
 * web 은 i18next ^26.3.0, server·tui 는 ^26.2.0 이라 설치본이 두 벌이다. CI 의 bun 1.2.x 는 끌어올려 깔아
 * react-i18next 가 루트 i18next(26.2.0)를 보고, web 코드의 `import type { TFunction } from 'i18next'` 는
 * packages/web 의 26.3.0 을 본다. 그래서 useTranslation 의 t 를 넘기면 서로 다른 TFunction 이라 TS2345 가 난다.
 * 로컬 bun 1.3 은 패키지별로 따로 깔아 둘이 같은 벌을 봐서 통과한다. t 는 파일마다
 * `(key: string, vars?: Record<string, unknown>) => string` 꼴로 받는다. i18next 를 들이는 곳은 lib/i18n.ts 하나다.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '../..');
const ALLOWED = new Set(['lib/i18n.ts']);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' ? [] : sources(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe('i18next 타입 직접 가져오기 금지', () => {
  it("lib/i18n.ts 말고는 'i18next' 에서 가져오지 않는다", () => {
    const offenders = sources(SRC)
      .map((p) => relative(SRC, p))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => /from\s+['"]i18next['"]/.test(readFileSync(join(SRC, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
