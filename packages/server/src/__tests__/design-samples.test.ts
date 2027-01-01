/**
 * design-samples.test.ts — 디자인 견본(docs/design/samples)이 지금 값과 같은지 본다.
 *
 * 왜: 색이나 기호를 바꾸고 견본을 다시 만들지 않으면 글이 말없이 옛것이 된다.
 * 떨어지면 `bun tools/design-samples/design-samples.mjs` 로 다시 만든다.
 */
import { expect, test } from 'bun:test';
import path from 'node:path';

const TOOL = path.resolve(import.meta.dir, '../../../../tools/design-samples/design-samples.mjs');

test('디자인 견본이 값 파일과 같다', async () => {
  const { check } = (await import(TOOL)) as { check: () => string[] };
  expect(check()).toEqual([]);
});
