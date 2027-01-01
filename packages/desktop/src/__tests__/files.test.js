/** files.js — 화면이 준 경로를 맥에서 쓰는 일. 파일은 모두 지어냈고 electron 은 부르지 않는다. */
import { beforeEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createFiles } from '../main/files.js';

const modes = { '/a/plan.md': 0o644, '/a/run': 0o755, '/a/go.sh': 0o755, '/a/Tool.command': 0o644 };
let did;
let asked;
let files;
beforeEach(() => {
  did = [];
  asked = [];
  files = createFiles({
    openPath: async (file) => { did.push(['open', file]); return ''; },
    home: '/home/me',
    showInFolder: (file) => did.push(['finder', file]),
    iconOf: async (name) => { asked.push(name); return { isEmpty: () => name.endsWith('.none'), toDataURL: () => `data:${name}` }; },
    stat: async (file) => { if (!(file in modes)) throw new Error('없음'); return { isFile: () => true, mode: modes[file] }; },
  });
});
const sender = { startDrag: ({ file }) => did.push(['drag', file]) };

describe('열기', () => {
  it('문서는 늘 쓰는 앱으로 열고, 누르면 실행되는 것은 Finder 에서 보인다', async () => {
    for (const file of Object.keys(modes)) expect(await files.open(file)).toBe(true);
    expect(did).toEqual([['open', '/a/plan.md'], ['finder', '/a/run'], ['finder', '/a/go.sh'], ['finder', '/a/Tool.command']]);
  });
  it('없는 파일과 온전하지 않은 경로는 열지 않는다', async () => {
    for (const bad of ['/a/gone.md', 'plan.md', 'https://x/y', '/a\0b', '', null, { a: 1 }]) expect(await files.open(bad)).toBe(false);
    expect(did).toEqual([]);
  });
});

describe('그림과 끌기', () => {
  it('그림은 종류마다 한 번만, 파일이 아니라 확장자로 찾는다', async () => {
    expect(await files.icon('/home/Desktop/a.MD')).toBe('data:/spyglass-icon.md');
    await files.icon('/b/c.md');
    expect(asked).toEqual(['/spyglass-icon.md']);
  });
  it('그림을 받아 둔 종류만 끌 수 있다. 빈 그림으로 끌면 앱이 죽는다', async () => {
    files.drag('/a/plan.md', sender);
    await files.icon('/a/plan.md');
    expect(await files.icon('/a/b.none')).toBeNull();
    files.drag('/a/plan.md', sender);
    files.drag('/a/b.none', sender);
    expect(did).toEqual([['drag', '/a/plan.md']]);
  });
});

it('허락을 묻는 폴더 안은 미리 보지 않고 Finder 에서 보인다', () => {
  const win = { previewFile: (file) => did.push(['look', file]) };
  files.look('/a/plan.md', win);
  files.look('/home/me/documents/plan.md', win);
  files.look('/home/me/Documents-old/plan.md', win);
  expect(did).toEqual([['look', '/a/plan.md'], ['finder', '/home/me/documents/plan.md'], ['look', '/home/me/Documents-old/plan.md']]);
});

it('네 일 모두 우리 화면이 보낸 것만 듣는다', () => {
  const main = readFileSync(path.join(import.meta.dir, '../main/main.js'), 'utf8');
  const preload = readFileSync(path.join(import.meta.dir, '../preload/preload.cjs'), 'utf8');
  for (const act of ['icon', 'open', 'look', 'drag']) {
    expect(preload).toContain(`'app:files:${act}'`);
    expect(main).toMatch(new RegExp(`'app:files:${act}', \\(event, file\\) => .*fromOurPage\\(event\\)`));
  }
});
