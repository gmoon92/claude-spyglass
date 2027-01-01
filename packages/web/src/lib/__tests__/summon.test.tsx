/** 작은 창을 부르는 단축키 — 앱은 흉내다. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { shortcutLabel, shortcutOf, useSummon, type Summon } from '../summon';

const held = { ctrlKey: false, altKey: false, shiftKey: false, metaKey: false };
const app = window as unknown as { electronAPI?: unknown };
afterEach(() => { delete app.electronAPI; });

async function draw(): Promise<() => Summon | null> {
  let last: Summon | null = null;
  const Probe = (): null => { last = useSummon(); return null; };
  await act(async () => createRoot(document.createElement('div')).render(<Probe />));
  return () => last;
}
const press = (init: KeyboardEventInit): Promise<void> => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true })); });

test('조합 키 둘 이상과 글쇠 하나를 눌러야 단축키다', () => {
  expect(shortcutOf({ ...held, altKey: true, metaKey: true, code: 'KeyS' })).toBe('Alt+Command+S');
  expect(shortcutOf({ ...held, ctrlKey: true, shiftKey: true, code: 'ArrowUp' })).toBe('Control+Shift+Up');
  expect(shortcutOf({ ...held, metaKey: true, code: 'KeyC' })).toBeNull();
  expect(shortcutOf({ ...held, altKey: true, metaKey: true, code: 'MetaLeft' })).toBeNull();
  expect(shortcutLabel('Alt+Command+S')).toBe('⌥⌘S');
});

test('누르는 중에만 듣는다. 다른 앱이 쓰면 그렇다고 하고 쓰던 것을 보인다', async () => {
  const set = vi.fn(async (shortcut: string | null) => (shortcut === 'Alt+Command+J' ? { shortcut: 'Alt+Command+S', taken: true } : { shortcut, taken: false }));
  app.electronAPI = { summon: { getState: async () => ({ shortcut: null, taken: false }), set } };
  const now = await draw();
  expect(now()).toMatchObject({ value: 'ui:summon.off', why: 'ui:summon.what', on: false });
  await press({ code: 'KeyS', altKey: true, metaKey: true });
  expect(set).not.toHaveBeenCalled();
  act(() => now()!.change.run());
  expect(now()!.why).toBe('ui:summon.press');
  await press({ code: 'KeyS', altKey: true, metaKey: true });
  expect(now()).toMatchObject({ value: '⌥⌘S', on: true });
  act(() => now()!.change.run());
  await press({ code: 'KeyJ', altKey: true, metaKey: true });
  expect(now()).toMatchObject({ value: '⌥⌘S', why: 'ui:summon.taken' });
  act(() => now()!.change.run());
  await press({ code: 'Escape' });
  expect(set).toHaveBeenCalledTimes(2);
  await act(async () => now()!.turnOff());
  expect(now()!.on).toBe(false);
});

test('앱 밖이면 없다', async () => {
  expect((await draw())()).toBeNull();
});
