/**
 * scripts/structure/structure.test.ts — 구조 시험. 다른 시험보다 먼저 돌고, 설치 없이 몇 초 안에 끝난다(`bun run structure`).
 */
import { describe, expect, test } from 'bun:test';
import { findBroken, lowered, readKnown, readSources, sayBroken } from './check';
import { RULES, THEMES } from './rules';
import { missingPictures, missingTokens, pictureKinds, readThemes, usedTokens } from './themes';

const [sources, known, themes, kinds] = await Promise.all([readSources(), readKnown(), readThemes(), pictureKinds()]);

describe('규칙이 제대로 본다', () => {
  for (const rule of RULES) {
    test(`${rule.name} 은 어긴 예를 잡고 맞는 예를 지나친다`, () => {
      for (const source of rule.breaks) expect(rule.find(source), `놓쳤다: ${source.text}`).not.toEqual([]);
      for (const source of rule.fine) expect(rule.find(source), `잘못 잡았다: ${source.text}`).toEqual([]);
    });
  }

  test('늘면 알리고, 줄면 지나치고, 목록은 내려가기만 한다', () => {
    const rule = RULES.find((r) => r.name === 'text-cut')!;
    const source = { path: 'packages/server/src/a.ts', text: 'a.slice(0, 80);\nb.slice(0, 80);' };
    const more = (n: number): number => findBroken(rule, [source], { 'text-cut': { [source.path]: n } }).more.length;
    expect([more(1), more(2), more(3)]).toEqual([1, 0, 0]);
    expect(sayBroken(findBroken(rule, [source], {}).more[0])).toContain('packages/server/src/a.ts:2');
    expect(lowered({ r: { a: 3, b: 1, gone: 2 } }, { r: { a: 2, b: 5, fresh: 1 } })).toEqual({ r: { a: 2, b: 1 } });
  });

  test('그림이나 색 이름이 빠진 테마를 알아본다', () => {
    const a = { name: 'a', source: '(window.SpyTheme ??= {}).a = { day() {} };', tokens: '--x: 1; --y: 2;' };
    expect(missingPictures(a, ['day', 'talk'])).toEqual(['talk']);
    expect(missingTokens([a, { ...a, name: 'b', tokens: '--x: 1;' }], new Set(['x', 'y', 'z']))).toEqual(['b: --y']);
  });
});

describe('코드가 구조를 지킨다', () => {
  test('코드를 읽었다', () => expect(sources.length).toBeGreaterThan(500));
  for (const rule of RULES) {
    test(rule.name, () => {
      const { more } = findBroken(rule, sources, known);
      if (more.length) throw new Error(`\n${more.map(sayBroken).join('\n')}`);
    });
  }
});

describe('테마가 같은 계약을 채운다', () => {
  test('테마와 계약을 읽었다', () => {
    expect(themes.map(({ name }) => name), '테마 폴더가 달라졌다. rules.ts 의 THEMES 를 맞춘다').toEqual(THEMES);
    expect(kinds, 'themes/types.ts 의 ThemeValues 를 못 읽었다').not.toEqual([]);
  });
  test('계약의 그림을 모두 그린다', () => {
    const missing = themes.flatMap((theme) => missingPictures(theme, kinds).map((kind) => `${theme.name}: ${kind}`));
    expect(missing, '계약(themes/types.ts 의 ThemeValues)의 그림을 안 그리는 테마가 있다. 그 테마의 pictures.js 에 더한다').toEqual([]);
  });
  test('화면이 쓰는 색 이름을 모두 정한다', async () => {
    expect(missingTokens(themes, await usedTokens()), '화면이 쓰는 색 이름이 어느 테마에는 없다. 그 테마의 tokens.css 에 더한다').toEqual([]);
  });
});
