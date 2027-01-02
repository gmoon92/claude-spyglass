/** plain-field.test.ts — 글을 넣는 칸은 모두 비밀번호 관리자를 막는 표시를 단다. 새 칸이 생겨도 여기서 걸린다 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PaneSearch } from '../../components/pane/PaneSearch';

const SRC = join(__dirname, '../..');
/** 글을 치지 않는 칸. */
const NOT_TEXT = /type="(checkbox|radio|date|range|file|color|number)"/;

/** 여는 태그 하나. 속성 안의 => 에서 끊기지 않게 중괄호를 센다. */
function tagAt(code: string, from: number): string {
  let depth = 0;
  for (let i = from; i < code.length; i += 1) {
    if (code[i] === '{') depth += 1;
    else if (code[i] === '}') depth -= 1;
    else if (code[i] === '>' && depth === 0) return code.slice(from, i + 1);
  }
  return code.slice(from);
}

const fields = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.tsx') && !f.includes('__tests__'))
  .flatMap((file) => {
    const code = readFileSync(join(SRC, file), 'utf8');
    return [...code.matchAll(/<(?:input|textarea)\b/g)].map((m) => ({ file, tag: tagAt(code, m.index) }));
  })
  .filter(({ tag }) => !NOT_TEXT.test(tag));

it('글을 넣는 칸은 모두 표시를 단다', () => {
  expect(fields.length).toBeGreaterThanOrEqual(5);
  expect(fields.filter(({ tag }) => !tag.includes('{...PLAIN_FIELD}')).map(({ file }) => file)).toEqual([]);
});

it('찾는 칸에 표시가 그대로 나간다', () => {
  const html = renderToStaticMarkup(createElement(PaneSearch, { value: '', placeholder: '찾기', onChange: () => undefined }));
  for (const mark of ['autoComplete="off"', 'data-1p-ignore="true"', 'data-lpignore="true"', 'data-bwignore="true"', 'data-form-type="other"', 'data-protonpass-ignore="true"']) expect(html).toContain(mark);
});
