/** brightness.test.js — 밝기를 고르고 다음에 켤 때도 쓰기 */
import { expect, it } from 'bun:test';
import { createBrightness } from '../main/brightness.js';

function setup(saved) {
  const theme = { themeSource: 'system' };
  const box = { saved };
  return { theme, box, brightness: createBrightness({ theme, load: () => box.saved, save: (mode) => { box.saved = mode; } }) };
}

it('고른 밝기가 바로 쓰이고 다음에 켤 때도 그대로다', () => {
  const { theme, box, brightness } = setup();
  brightness.start();
  expect(brightness.mode()).toBe('system');
  expect(brightness.set('dark')).toBe('dark');
  expect(theme.themeSource).toBe('dark');
  const again = setup(box.saved);
  again.brightness.start();
  expect(again.theme.themeSource).toBe('dark');
});

it('모르는 값은 받지 않고, 틀리게 적힌 파일이면 맥의 설정을 따른다', () => {
  const { box, brightness } = setup('blue');
  brightness.start();
  expect(brightness.mode()).toBe('system');
  for (const bad of ['', null, 1, 'toString']) expect(brightness.set(bad)).toBe('system');
  expect(box.saved).toBe('blue');
});
