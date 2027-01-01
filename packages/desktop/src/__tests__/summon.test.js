/** 작은 창을 부르는 단축키 — 진짜 단축키는 등록하지 않는다. */
import { describe, expect, it } from 'bun:test';
import { createSummon, isShortcut } from '../main/summon.js';

function start({ saved = null, others = [] } = {}) {
  const held = new Map();
  const files = [];
  let pressed = 0;
  const summon = createSummon({
    keys: { register: (s, press) => !others.includes(s) && Boolean(held.set(s, press)), unregister: (s) => held.delete(s) },
    load: () => saved, save: (s) => files.push(s), press: () => { pressed++; },
  });
  summon.start();
  return { summon, held, files, pressed: () => pressed };
}

it('조합 키 둘 이상과 글쇠 하나만 받는다', () => {
  for (const ok of ['Alt+Command+S', 'Control+Alt+Shift+Command+F12', 'Shift+Command+Space']) expect(isShortcut(ok)).toBe(true);
  for (const no of ['Command+C', 'S', 'Command+Command+S', 'Alt+Command+', 'Alt+Command+S+D', null, 3]) expect(isShortcut(no)).toBe(false);
});

describe('단축키', () => {
  it('처음에는 꺼져 있다. 켜면 듣고, 바꾸면 옛것을 놓고, 끄면 아무것도 듣지 않는다', () => {
    const { summon, held, files, pressed } = start();
    expect([summon.state(), held.size]).toEqual([{ shortcut: null, taken: false }, 0]);
    summon.set('Alt+Command+S');
    held.get('Alt+Command+S')();
    expect(pressed()).toBe(1);
    expect(summon.set('Alt+Command+J')).toEqual({ shortcut: 'Alt+Command+J', taken: false });
    expect([...held.keys()]).toEqual(['Alt+Command+J']);
    summon.set(null);
    expect(held.size).toBe(0);
    expect(files).toEqual(['Alt+Command+S', 'Alt+Command+J', null]);
  });

  it('다른 앱이 쓰는 것을 고르면 쓰던 것을 그대로 듣는다', () => {
    const { summon, held, files } = start({ saved: 'Alt+Command+S', others: ['Alt+Command+J'] });
    expect(summon.set('Alt+Command+J')).toEqual({ shortcut: 'Alt+Command+S', taken: true });
    expect([...held.keys()]).toEqual(['Alt+Command+S']);
    expect(summon.state().taken).toBe(false);
    expect(files).toEqual([]);
  });

  it('켤 때 다른 앱이 쓰고 있으면 그렇다고 하고, 뒤에 다시 고르면 듣는다', () => {
    const others = ['Alt+Command+S'];
    const { summon, held } = start({ saved: 'Alt+Command+S', others });
    expect(summon.state()).toEqual({ shortcut: 'Alt+Command+S', taken: true });
    others.length = 0;
    expect(summon.set('Alt+Command+S')).toEqual({ shortcut: 'Alt+Command+S', taken: false });
    expect(held.size).toBe(1);
  });

  it('적어 둔 것이 망가졌으면 꺼진 것으로 본다', () => {
    expect(start({ saved: 'Command+C' }).summon.state().shortcut).toBeNull();
  });
});
