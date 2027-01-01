/** window-face.test.js — 창의 바탕색을 적고 다시 읽기. 값은 지어낸 것이다 */
import { afterEach, expect, it } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWindowFace, PLAIN_FACE } from '../main/window-face.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-face-'));
const file = path.join(dir, 'window-face.json');
const SEA = { light: '#e0f0ff', dark: '#001020' };
const COLORS = { face: '#fff', ink: '#112233', sub: '#555', line: 'rgba(0, 0, 0, .1)', brand: '#06c', 'brand-ink': '#fff' };
const PAGE = { light: COLORS, dark: { ...COLORS, face: '#123' } };
afterEach(() => fs.rmSync(file, { force: true }));

it('화면이 알려 준 색을 밝기마다 쓰고, 다음에 켤 때도 쓴다', () => {
  const face = createWindowFace(fs, file);
  expect([face.color(false), face.color(true)]).toEqual([PLAIN_FACE.light, PLAIN_FACE.dark]);
  expect(face.keep(SEA)).toBe(true);
  expect(face.keep({ ...SEA })).toBe(false);
  const again = createWindowFace(fs, file);
  expect([again.color(false), again.color(true)]).toEqual([SEA.light, SEA.dark]);
});

it('한 장의 색도 적는다. 색의 꼴이 아니거나 하나라도 빠지면 바탕색만 쓴다', () => {
  const face = createWindowFace(fs, file);
  expect(face.page()).toBeNull();
  expect(face.keep({ ...SEA, page: PAGE, more: 1 })).toBe(true);
  expect(createWindowFace(fs, file).page()).toEqual(PAGE);
  for (const ink of ['red}</style>', 'url(x)', 'var(--x)', undefined]) {
    face.keep({ ...SEA, page: { ...PAGE, dark: { ...COLORS, ink } } });
    expect([face.color(true), face.page()]).toEqual([SEA.dark, null]);
  }
});

it('색이 아닌 것은 받지 않고, 깨진 파일이면 처음 색으로 연다', () => {
  const face = createWindowFace(fs, file);
  for (const bad of [null, {}, { light: '#fff', dark: '#000' }, { light: '', dark: '' }, { light: SEA.light }]) expect(face.keep(bad)).toBe(false);
  expect(fs.existsSync(file)).toBe(false);
  fs.writeFileSync(file, '{"light":');
  expect(createWindowFace(fs, file).color(false)).toBe(PLAIN_FACE.light);
});
