/**
 * theme-names.test.ts — 어느 테마에서나 읽는 이름이 그 테마의 낮과 밤에 모두 있다.
 *
 * 없는 이름은 오류 없이 빈 값이 되고, 캔버스는 바로 앞에 쓴 색으로 칠한다. 밤에만 없으면 낮의 색이 나온다.
 * 새 테마는 다른 갈래에서 만들어져, 그동안 늘어난 이름이 빠지기 쉽다.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { folders } from '../folders';

const textOf = (...path: string[]): string => readFileSync(join(__dirname, '..', ...path), 'utf8');
const WHEN = ['낮', '밤'] as const;
type When = (typeof WHEN)[number];

const names = (css: string): string[] => [...css.matchAll(/--([\w-]+)\s*:/g)].map((m) => m[1]);
/** 그 테마의 낮이나 밤의 묶음에 적힌 이름. */
function named(theme: string, when: When): Set<string> {
  const blocks = [...textOf(theme, 'tokens.css').matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  return new Set(blocks.filter(([, where]) => where.includes('[data-mode=dark]') === (when === '밤')).flatMap(([, , body]) => names(body)));
}

const themes = Object.keys(folders.tokens).map((path) => path.split('/')[1]);
const each = themes.flatMap((theme) => WHEN.map((when) => [theme, when] as const));

describe('세 테마가 함께 쓰는 이름', () => {
  const shared = (when: When): string[] => {
    const [first, ...rest] = ['clock', 'landscape', 'stone'].map((theme) => named(theme, when));
    return [...first].filter((name) => rest.every((has) => has.has(name))).sort();
  };
  it.each(WHEN)('%s: 이름을 읽었다', (when) => {
    expect(shared(when)).toEqual(expect.arrayContaining(['bg', 'ink', 'brand', 't5', 'call', 'live', 'shadow']));
  });
  it.each(each)('%s의 %s에 모두 있다', (theme, when) => {
    const has = named(theme, when);
    expect(shared(when).filter((name) => !has.has(name))).toEqual([]);
  });
});

/** 「다듬기」의 그림은 캔버스에 이름으로 칠해 구조 검사(var 만 본다)에 걸리지 않는다. */
describe('「다듬기」가 읽는 색', () => {
  const ours = (name: string): string => textOf('..', 'features/docs/trim', name);
  /** 시계의 눈금과 돌의 자갈을 켜는 값. 다른 테마에는 없는 것이 맞다. */
  const switches = ['trim-hours', 'trim-pebbles'];
  const base = new Set(names(textOf('base.css').split("[data-theme='']")[0]));
  const drawn = ['draw-tree.ts', 'TrimTree.tsx'].flatMap((name) => ours(name).split('\n')).flatMap((line) => [
    ...[...line.matchAll(/color\([^)]*?'([a-z][\w-]*)'(?:\s*:\s*'([a-z][\w-]*)')?/g)].flatMap((m) => [m[1], m[2]]),
    ...(line.includes('color(`leaf-$') ? ['leaf-1', 'leaf-2', 'leaf-3'] : []),
  ]);
  // 대비값이 있는 것과 화면이 그 자리에서 주는 것(--trim-left 들)은 뺀다
  const styled = [...ours('trim.css').matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1]).filter((name) => !name.startsWith('trim-'));
  const read = [...new Set([...drawn, ...styled])].filter((name) => name && !base.has(name) && !switches.includes(name)).sort();

  it('이름을 읽었다', () => {
    expect(read).toEqual(expect.arrayContaining(['air-1', 'air-2', 'disc', 'soil', 'grass', 'tree-ring', 'leaf-1', 'leaf-3', 'sprout-line', 'cut', 'brand-mark', 'dim', 'ink']));
  });
  it.each(each)('%s의 %s에 모두 있다', (theme, when) => {
    const has = named(theme, when);
    expect(read.filter((name) => !has.has(name))).toEqual([]);
  });
});
