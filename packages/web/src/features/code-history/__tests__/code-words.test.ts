/** code-words.test.ts — 찾을 줄 고르기, 30일의 길, 대화의 색, 복사할 글. 값은 모두 지어낸 것이다. */
import { expect, it } from 'vitest';
import type { CodeEdit, CodeHit } from '@spyglass/types';
import { codePath, dayCell, daysOf, diffText, firstLine, lineToFind, looksLikeCode, tintsOf } from '../code-words';

const NOW = new Date(2026, 11, 20, 12).getTime();
const DAY = 86_400_000;
const hit = (id: string, over: Partial<CodeHit> = {}): CodeHit => ({
  id, kind: 'edit', at: NOW, sessionId: `s-${id}`, turnId: 't', name: null, project: null, projectAliasNo: null, path: '/made/up/cart.ts', made: false, failed: false, did: null, ...over,
});
const edit = (id: string, at: number, sessionId: string, turnId: string | null): CodeEdit => ({ id, at, sessionId, turnId, name: null });

it('말과 코드를 가른다', () => {
  expect(['const total = sum(items);', '  return price', '# 제목', 'total[0]'].map(looksLikeCode)).toEqual([true, false, true, true]);
  expect(['장바구니 합계가 틀려', 'fix the cart total', 'cart.ts'].map(looksLikeCode)).toEqual([false, false, false]);
});

it('여러 줄을 붙여 넣으면 가장 긴 줄로 찾는다. 한 줄이거나 말뿐이면 그대로 둔다', () => {
  expect(lineToFind('{\n  const total = sum(items);\r\n  return total;\n}')).toBe('const total = sum(items);');
  expect([lineToFind('const total = sum(items);\n'), lineToFind('첫 줄은 이렇다\n둘째 줄은 저렇다')]).toEqual([null, null]);
});

it('줄의 글이 빈칸으로 시작해도 주소에 그대로 남는다', () => {
  const params = new URL(codePath('/a b/c.ts', { line: '  x && y', at: 3 }), 'http://x').searchParams;
  expect([params.get('file'), params.get('line'), params.get('at')]).toEqual(['/a b/c.ts', '  x && y', '3']);
});

it('처음 고를 줄은 말한 줄이고, 없으면 가장 새로 추가한 줄이다', () => {
  const file = { lines: [{ text: 'a', hit: null }, { text: '  b', hit: 0 }, { text: 'c', hit: 1 }, { text: 'd', hit: 2 }], hits: [hit('1', { at: 1 }), hit('2', { at: 2 }), hit('3', { at: 9, kind: 'command' })] };
  expect([firstLine(file, 'b', null), firstLine(file, 'b', 4), firstLine(file, null, 99), firstLine(file, '없음', null)]).toEqual([1, 3, 2, 2]);
  expect(firstLine({ lines: [{ text: 'a', hit: null }], hits: [] }, null, null)).toBe(0);
});

it('30일의 길은 오늘이 마지막 칸이고, 한 요청이 여러 번 고쳐도 하나다', () => {
  expect([dayCell(NOW, NOW), dayCell(NOW - 29 * DAY, NOW), dayCell(NOW - 30 * DAY, NOW)]).toEqual([29, 0, -1]);
  const days = daysOf([edit('1', NOW, 'a', 't1'), edit('2', NOW, 'a', 't1'), edit('3', NOW - DAY, 'b', 't1'), edit('4', NOW - 40 * DAY, 'c', 't1')], NOW);
  expect([days.hits.at(-1), days.hits.at(-2), days.talks, days.requests]).toEqual([1, 1, 2, 2]);
});

it('여섯째 대화부터는 색을 주지 않는다. 같은 색이 두 대화를 가리키지 않게', () => {
  const hits = Array.from({ length: 6 }, (_, i) => hit(String(i)));
  const tints = tintsOf([{ text: '', hit: null }, ...hits.map((_, i) => ({ text: 'x', hit: i }))], hits);
  expect([tints.size, tints.get('s-0'), tints.has('s-5')]).toEqual([5, 'var(--t1)', false]);
});

it('복사한 글에는 바뀐 줄의 표시가 붙고, 명령에는 붙지 않는다', () => {
  const line = (mark: '+' | '-' | ' ', text: string) => ({ mark, text, hit: false });
  expect(diffText({ diff: [line(' ', 'a'), line('-', 'b'), line('+', 'c')] })).toBe(' a\n-b\n+c');
  expect(diffText({ diff: [line(' ', 'echo a'), line(' ', 'echo b')] })).toBe('echo a\necho b');
});
