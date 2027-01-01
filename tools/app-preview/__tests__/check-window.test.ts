/** 진짜 창으로 센다. 그려진 값과 캔버스는 창이 있어야 알 수 있다. */
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ELECTRON = path.join(import.meta.dir, '../../../packages/desktop/node_modules/electron/dist/Electron.app');
describe.skipIf(!fs.existsSync(ELECTRON))('진짜 창으로 세기', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-check-'));
  const name = `check-${process.pid}`;
  const run = (...args: string[]) => spawnSync('node', [path.join(import.meta.dir, '../app-preview'), ...args, '--name', name], { encoding: 'utf8' });
  const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), text); };
  put('values.css', ':root { --color-ink: #112233; --color-paper: #f0f0f0; --radius-a: 8px; --space-a: 10px; --text-a: 14px }\n[data-x=light] { --color-ink: #445566 }\n/* check-allow space 0 */');
  const html = (body: string) => `<!doctype html><link rel=stylesheet href="../values.css"><link rel=stylesheet href="a.css">${body}`;
  afterAll(() => { run('--stop'); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(path.join(os.homedir(), 'Library/Caches/spyglass-app-preview', name), { recursive: true, force: true }); });

  test('기준대로면 0 이고 통과한다', () => {
    put('good/index.html', html('<p>글</p>'));
    put('good/a.css', 'body { margin: 0; background: var(--color-paper) } p { margin: 0 auto; width: 50%; padding: 0.625rem; color: rgb(17, 34, 51); font-size: var(--text-a); border-radius: var(--radius-a); box-shadow: inset 0 0 1px var(--color-ink); background-image: radial-gradient(circle at 50% 50%, var(--color-ink), var(--color-paper)) }');
    const r = run('check', path.join(dir, 'good'), '--values', path.join(dir, 'values.css'));
    expect(r.stdout).toContain('틀 0, 그림 0');
    expect(r.stdout).toContain('기준에 없는 값 0');
    expect(r.status).toBe(0);
  }, 60_000);

  test('적힌 것, 셈으로 나온 것, 캔버스에 칠한 것을 잡고 실패로 끝난다', () => {
    put('bad/index.html', html('<p>글</p><b>글</b><canvas></canvas><script src="a.js"></script>'));
    put('bad/a.css', 'body { margin: 0; color: var(--color-ink); font-size: var(--text-a) }\np { margin: 0; padding: calc(var(--space-a) * 1.3) }\nb { border-radius: 9px }');
    put('bad/a.js', "const c = document.querySelector('canvas').getContext('2d');\nc.fillStyle = '#112234'; c.fillRect(0, 0, 9, 9);\nc.fillStyle = 'rgb(' + [9, 9, 9] + ')';");
    const r = run('check', path.join(dir, 'bad'), '--values', path.join(dir, 'values.css'));
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/13px.*--space-a 10px/);
    expect(r.stdout).toContain('bad/a.css:2');
    expect(r.stdout).toMatch(/9px.*--radius-a 8px/);
    expect(r.stdout).toContain('bad/a.css:3');
    expect(r.stdout).toMatch(/#112234.*--color-ink #112233/);
    expect(r.stdout).toContain('bad/a.js:2');
    expect(r.stdout).toMatch(/섞.*1가지/);
    expect(r.stdout).toContain('bad/a.js:3');
  }, 60_000);

  test('그림의 색은 갈라 세고, 그 테마의 목록에 있으면 넘긴다', () => {
    const shared = ':root { --color-ink: #112233 }';
    put('art/base.css', shared + ' .a { color: #987654 }');
    put('art/one/tokens.css', '[data-x=one] { --color-ink: #112233 }\n/* check-pictures #abcdef */');
    put('art/one/pictures.js', "const a = ['#abcdef', '#fedcba'];");
    put('art/two/tokens.css', '[data-x=two] { --color-ink: #112233 }');
    put('art/two/pictures.js', "const a = ['#abcdef'];");
    const values = ['base.css', 'one/tokens.css', 'two/tokens.css'].flatMap((f) => ['--values', path.join(dir, 'art', f)]);
    const r = run('check', path.join(dir, 'art'), ...values);
    expect(r.stdout.split('\n')[0]).toContain('틀 1, 그림 2');
    expect(r.stdout).toContain('two/pictures.js:1');
    expect(r.stdout).not.toMatch(/#abcdef[\s\S]{0,80}one\/pictures/);
  }, 60_000);

  test('테마의 색을 섞은 변수는 테마마다 풀어 견준다', () => {
    put('mix/values.css', ':root { --shade: color-mix(in oklab, var(--ink) 50%, transparent) } [data-theme=a] { --ink: #102030 } [data-theme=a][data-mode=dark] { --ink: #d0e0f0 } [data-theme=b] { --ink: #405060 }');
    put('mix/page/index.html', '<!doctype html><link rel=stylesheet href="../values.css"><body style="margin: 0"><b>글</b><script>const d = document.documentElement.dataset; d.theme = new URLSearchParams(location.search).get("t"); if (matchMedia("(prefers-color-scheme: dark)").matches) d.mode = "dark"</script>');
    put('mix/page/a.css', '');
    put('mix/page/index.html', fs.readFileSync(path.join(dir, 'mix/page/index.html'), 'utf8').replace('<b>글</b>', '<b>글</b><style>b { color: var(--ink); background: var(--shade); font-size: 16px }</style>'));
    const r = run('check', path.join(dir, 'mix/page'), '?t=a', '?t=b', '--values', path.join(dir, 'mix/values.css'));
    expect(r.stdout).toContain('색 0, 모서리 0');
  }, 60_000);

  test('누른 뒤의 화면도 센다', () => {
    put('press/index.html', html('<button onclick="document.querySelector(\'p\').hidden = false">펼침</button><p hidden>글</p>'));
    put('press/a.css', 'body { margin: 0; color: var(--color-ink) } button { all: unset; font-size: var(--text-a) } p { margin: 0; font-size: calc(var(--text-a) * 1.5) }');
    const at = ['check', path.join(dir, 'press'), '--values', path.join(dir, 'values.css')];
    expect(run(...at).stdout).toContain('기준에 없는 값 0');
    const r = run(...at, '--click', '펼침');
    expect(r.stdout).toMatch(/21px[\s\S]*누름 펼침/);
    expect(run(...at, '--click', '없는 것').stderr).toContain('없는 것');
  }, 60_000);

  test('html 이 없는 폴더는 적힌 것만 센다', () => {
    put('css/only.css', '.a { gap: 11px }');
    const r = run('check', path.join(dir, 'css'), '--values', path.join(dir, 'values.css'));
    expect(r.stdout).toContain('css/only.css:1');
    expect(r.status).toBe(1);
  }, 60_000);
});
