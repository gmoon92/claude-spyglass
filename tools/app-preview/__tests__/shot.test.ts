/** 진짜 창으로 이어서 찍는다. 신호등을 붙이는 쪽이 그리기 전에 찍혀, 그림이 비었는데도 「찍었다」고 말한 적이 있다. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TOOL = path.join(import.meta.dir, '../app-preview');
const ELECTRON = path.join(import.meta.dir, '../../../packages/desktop/node_modules/electron/dist/Electron.app');
const NAME = `test-${process.pid}`;
const run = (...args: string[]) => spawnSync('node', [TOOL, ...args, '--name', NAME], { encoding: 'utf8' });

describe.skipIf(!fs.existsSync(ELECTRON))('이어서 찍기', () => {
  let dir = '';
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-preview-'));
    // 그림이 커야 늦게 그려지는 것이 드러난다.
    const noise = `<canvas width=2400 height=1400 style="width:100%"></canvas><script>const c=document.querySelector('canvas').getContext('2d');for(let i=0;i<60000;i++){c.fillStyle='hsl('+i%360+' 80% 50%)';c.fillRect(i*7919%2400,i*104729%1400,9,9)}</script>`;
    for (const [name, body] of [['full', noise], ['empty', '']]) {
      fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, name, 'index.html'), `<!doctype html><body style="margin:0;background:#008080">${body}`);
    }
  });
  afterAll(() => {
    run('--stop');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(path.join(os.homedir(), 'Library/Caches/spyglass-app-preview', NAME), { recursive: true, force: true });
  });

  test('여섯 장을 이어 찍어도 모두 그려져 있다', () => {
    expect(run(path.join(dir, 'full'), '--size', '1200x762').status).toBe(0);
    for (let i = 0; i < 6; i++) {
      const file = path.join(dir, `${i}.png`);
      expect(run('--shot', file, '--wait', '0', i % 2 ? '--light' : '--dark').status).toBe(0);
      // 빈 창은 75KB, 그려진 것은 250KB 쯤이다.
      expect(fs.statSync(file).size).toBeGreaterThan(150_000);
    }
  }, 60_000);

  test('한 색뿐이면 찍었다고 하지 않고 파일도 남기지 않는다', () => {
    const file = path.join(dir, 'empty.png');
    const r = run(path.join(dir, 'empty'), '--shot', file);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('한 색');
    expect(fs.existsSync(file)).toBe(false);
  }, 60_000);
});
