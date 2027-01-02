/** small-shapes.test.ts — 한두 글자만 떨어지거나 둘이 붙어 보이던 자리의 모양이 남아 있는지 CSS 의 글로 본다. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const WEB = join(__dirname, '../../..');
const css = (file: string): string => readFileSync(join(WEB, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** 그 이름으로 적힌 모든 규칙의 값. */
const rule = (file: string, selector: string): string =>
  [...css(file).matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, name]) => name!.trim() === selector).map(([, , body]) => body).join(';');

it.each([
  ['src/menubar/menubar.css', '.menubar-ask > .sub'],
  ['src/menubar/menubar.css', '.menubar-day strong'],
  ['src/features/talks/talks.css', '.talks .talks-facts > *'],
  ['src/features/today/today.css', '.today-go small'],
])('두 줄이 고르게 나뉜다: %s %s', (file, selector) => expect(rule(file, selector)).toContain('text-wrap: balance'));

it('가장 좁은 창에서는 한도 둘이 두 줄로 선다', () => {
  const narrow = css('src/features/today/today.css').split('@media (max-width: 799px)')[1];
  expect(narrow).toMatch(/\.today \.today-limits \{ flex-direction: column;/);
});

it('긴 이름은 창이 얼마나 좁아도 한도 줄의 앞까지 다 쓰고 거기서 줄어든다', () => {
  const widths = rule('src/features/today/today.css', '.today-lead .today-who').match(/max-width: [^;]+/g);
  expect(widths).toHaveLength(1);
  expect(widths![0]).toMatch(/min\(100%, calc\(100vw - .*var\(--limits-w, 0px\)/);
});

it('메뉴 위의 빈자리는 창의 단추가 있는 앱 창에만 둔다', () => {
  expect(rule('src/app/window/frame.css', '.win-side')).toContain('padding: var(--space-2);');
  expect(rule('src/app/window/frame.css', 'html[data-desktop-app]:not([data-full-screen]) .win-side')).toContain('padding-top: var(--space-7)');
});

it.each(['InstallPreviewPanel', 'CleanupDialog'])('뜨는 창의 단추는 설정의 단추와 같은 꼴이다: %s', (name) => {
  const code = readFileSync(join(WEB, `src/features/settings/${name}.tsx`), 'utf8');
  const shapes = [...code.matchAll(/<div className="fix-actions">[\s\S]*?<\/div>/g)].flatMap(([acts]) => [...acts.matchAll(/<button[^>]*?className="([^"]+)"/g)].map((m) => m[1]!));
  expect(shapes.length).toBeGreaterThan(1);
  expect(new Set(shapes)).toEqual(new Set(['pane-quiet', 'pane-btn']));
  expect(css('assets/css/window.css')).toContain(':is(.pane, .fix-dialog) .pane-btn {');
});
