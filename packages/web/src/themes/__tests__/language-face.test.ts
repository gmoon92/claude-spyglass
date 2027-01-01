/** language-face.test.ts — 일본어와 중국어의 글꼴과 줄바꿈. 새 화면(base.css, kit.css)이 창의 값(design-tokens.css, window.css)을 덮으므로 둘이 같아야 한다. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string): string => readFileSync(`${process.cwd()}/${path}`, 'utf8');
/** 그 선택자에 마지막으로 적힌 값. */
const last = (css: string, selector: string, name: string): string | undefined => {
  const blocks = css.split('\n').filter((line) => line.startsWith(`${selector} {`));
  return blocks.flatMap((line) => [...line.matchAll(new RegExp(`[{;\\s]${name}:\\s*([^;}]+)`, 'g'))].map((m) => m[1].trim())).at(-1);
};
/** 한자를 그리는 첫 글꼴. */
const firstHan = (font: string | undefined): string | undefined => font?.match(/'([^']+)'/)?.[1];

it.each([['ja', 'Hiragino Sans'], ['zh', 'PingFang SC']])('%s 의 한자는 그 언어의 글꼴로 그린다', (lang, face) => {
  expect(firstHan(last(read('src/themes/base.css'), `[data-theme]:lang(${lang})`, '--font'))).toBe(face);
  expect(firstHan(last(read('assets/css/design-tokens.css'), `:root:lang(${lang})`, '--win-font'))).toBe(face);
});

it('일본어는 구절에서 줄을 바꾼다. 다른 말의 규칙보다 뒤에 적혀야 이긴다', () => {
  for (const [path, at] of [['src/themes/base.css', '[data-theme]'], ['src/components/kit/kit.css', '.kit']]) {
    const css = read(path);
    expect(css, path).toContain(`\n${at}:lang(ja) { word-break: auto-phrase; }`);
    expect(last(css, `${at}:is(:lang(ja), :lang(zh))`, 'word-break'), path).toBe('normal');
    expect(css.lastIndexOf(`${at}:lang(ja) { word-break`), path).toBeGreaterThan(css.lastIndexOf(`${at}:is(:lang(ja), :lang(zh)) {`));
  }
});
