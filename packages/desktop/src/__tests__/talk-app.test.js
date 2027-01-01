/** talk-app.test.js — 대화가 도는 앱 찾기. 모두 지어낸 프로세스다. */
import { describe, expect, it } from 'bun:test';
import { findTalkApp } from '../main/talk-app.js';

const HOME = '/Users/me';
const HELPER = `${HOME}/Library/Application Support/term/Term Helper.app`;

/** processes: [번호, 부모, 프로그램, 작업 폴더] */
function mac(processes, ids = {}, pids = {}) {
  const asked = [];
  const run = async (program, args) => {
    asked.push([program, ...args]);
    if (program.endsWith('ps')) return processes.map(([pid, parent, name]) => `  ${pid}   ${parent} ${name}`).join('\n');
    if (program.endsWith('lsof')) {
      const pids = args[args.indexOf('-p') + 1].split(',').map(Number);
      return processes.filter(([pid]) => pids.includes(pid)).map(([pid, , , folder]) => `p${pid}\nfcwd\nn${folder}`).join('\n');
    }
    return `${ids[args.at(-1).replace('/Contents/Info.plist', '')] ?? ''}\n`;
  };
  const look = (talk) => findTalkApp(talk, { run, pidOf: async (id) => pids[id] ?? null, home: HOME });
  return { asked, look, find: (folder) => look({ folder }) };
}

const TERMINAL = [10, 1, '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal', '/'];
const OTHER = [15, 1, '/Applications/Other.app/Contents/MacOS/Other', '/'];

describe('findTalkApp', () => {
  it('부모를 따라 올라가 앱을 찾는다', async () => {
    const { find } = mac([TERMINAL, [11, 10, 'login', '/'], [12, 11, '-zsh', '/w/shop'], [13, 12, 'claude', '/w/shop']]);
    expect(await find('shop')).toEqual({ name: 'Terminal', path: '/System/Applications/Utilities/Terminal.app' });
  });

  it('같은 폴더에서 둘이 돌아도 모두 같은 앱이면 그 앱이다', async () => {
    const { find } = mac([TERMINAL, OTHER, [13, 10, 'claude', '/w/shop'], [14, 10, 'claude', '/old/shop'], [16, 15, 'claude', '/w/blog']]);
    expect((await find('shop'))?.name).toBe('Terminal');
  });

  it('대화의 프로세스 번호를 알면 같은 폴더의 다른 앱과 섞이지 않는다', async () => {
    const { look, asked } = mac([TERMINAL, OTHER, [13, 10, 'claude', '/w/shop'], [14, 15, 'claude', '/w/shop']], {}, { a: 14 });
    expect((await look({ id: 'a', folder: 'shop' }))?.name).toBe('Other');
    expect((await look({ id: 'a', folder: null }))?.name).toBe('Other');
    expect(asked.some(([program]) => program.endsWith('lsof'))).toBe(false);
    // 번호를 모르면 폴더로 찾고, 폴더의 앱이 갈리면 모른다고 한다.
    expect(await look({ id: 'b', folder: 'shop' })).toBeNull();
    expect(await look({ id: 'b', folder: null })).toBeNull();
  });

  it('앱 안의 앱이면 바깥 앱이다', async () => {
    const code = '/Applications/Visual Studio Code.app';
    const { find } = mac([[20, 1, `${code}/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper`, '/'], [21, 20, '/opt/bin/claude', '/w/shop']]);
    expect(await find('shop')).toEqual({ name: 'Visual Studio Code', path: code });
  });

  it('따로 도는 도우미면 식별자가 같은 본 앱을 준다', async () => {
    const processes = [
      TERMINAL, [30, 1, `${HELPER}/Contents/MacOS/host`, '/'], [31, 30, 'claude', '/w/shop'], [32, 1, '/Applications/Term.app/Contents/MacOS/Term', '/'],
    ];
    expect(await mac(processes, { [HELPER]: 'com.term', '/Applications/Term.app': 'com.term' }).find('shop'))
      .toEqual({ name: 'Term', path: '/Applications/Term.app' });
    expect(await mac(processes, { [HELPER]: 'com.term.helper', '/Applications/Term.app': 'com.term' }).find('shop')).toBeNull();
    expect(await mac(processes).find('shop')).toBeNull();
  });

  it.each([
    ['같은 폴더 둘의 앱이 갈린다', [TERMINAL, OTHER, [13, 10, 'claude', '/w/shop'], [14, 15, 'claude', '/w/shop']]],
    ['같은 폴더 둘 가운데 하나를 모른다', [TERMINAL, [13, 10, 'claude', '/w/shop'], [14, 1, 'claude', '/w/shop']]],
    ['부모가 끊겼다(tmux)', [TERMINAL, [40, 1, 'tmux', '/'], [41, 40, 'claude', '/w/shop']]],
    ['다른 폴더에서만 돈다', [TERMINAL, [13, 10, 'claude', '/w/shop-admin']]],
    ['claude 가 없다', [TERMINAL, [13, 10, 'node', '/w/shop']]],
  ])('%s → 모른다', async (_, processes) => {
    expect(await mac(processes).find('shop')).toBeNull();
  });

  it('폴더 이름이 아니면 찾지 않는다', async () => {
    const { find, asked } = mac([TERMINAL]);
    for (const bad of [null, undefined, '', '/w/shop', 3]) expect(await find(bad)).toBeNull();
    expect(asked).toEqual([]);
  });

  it('환경 변수와 인자를 묻지 않는다', async () => {
    const { find, asked } = mac([TERMINAL, [13, 10, 'claude', '/w/shop']]);
    await find('shop');
    expect(asked).toEqual([['/bin/ps', '-axo', 'pid=,ppid=,comm='], ['/usr/sbin/lsof', '-a', '-d', 'cwd', '-p', '13', '-Fpn']]);
  });
});
