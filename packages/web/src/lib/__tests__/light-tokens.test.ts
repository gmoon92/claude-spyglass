/** light-tokens.test.ts — 밝은 바탕의 값. 글자와 상태 색이 놓이는 면에서 읽히는지 잰다 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../../../assets/css/design-tokens.css'), 'utf8');
const [, light] = css.split('@media (prefers-color-scheme: light) {');
const hex = Object.fromEntries([...light.matchAll(/--([\w-]+): #([0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));

const luminance = (h: string): number => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('밝은 바탕', () => {
  const words = Object.keys(hex).filter((k) => /^(text-\d|error|warn|success|info|neutral|accent|pink|danger-red|brand|data-\w+)$|-(color|text)$|^tool-/.test(k));
  it.each(words)('%s 는 모든 면에서 4.5:1 을 넘는다', (name) => {
    for (const face of ['bg', 'surface', 'surface-alt', 'raised', 'floating']) expect(contrast(hex[name], hex[face]), face).toBeGreaterThanOrEqual(4.5);
  });
  it.each(['win-text-1', 'win-text-2', 'win-text-3'])('%s 는 창의 모든 면에서 4.5:1 을 넘는다', (name) => {
    for (const face of ['win-bg', 'win-raised', 'win-hover']) expect(contrast(hex[name], hex[face]), face).toBeGreaterThanOrEqual(4.5);
  });
  it('채운 단추의 글자가 읽힌다', () => {
    expect(contrast(hex['on-accent'], hex.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(hex['on-brand'], hex.brand)).toBeGreaterThanOrEqual(4.5);
  });
  it('어두운 값에 없는 이름을 새로 만들지 않는다', () => {
    const [dark] = css.split('@media (prefers-color-scheme: light) {');
    for (const [, name] of light.matchAll(/(--[\w-]+):/g)) expect(dark).toContain(`${name}:`);
  });
});
