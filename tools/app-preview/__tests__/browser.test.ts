/** --browser 로 띄운 창이 브라우저와 같은지 진짜 창으로 본다: 앱의 다리가 없고, 서버가 받는 User-Agent 에 Electron 이 없다. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TOOL = path.join(import.meta.dir, '../app-preview');
const ELECTRON = path.join(import.meta.dir, '../../../packages/desktop/node_modules/electron/dist/Electron.app');
const NAMES = { app: `test-app-${process.pid}`, browser: `test-browser-${process.pid}` };
const run = (name: string, ...args: string[]) => spawnSync('node', [TOOL, ...args, '--name', name], { encoding: 'utf8' });

describe.skipIf(!fs.existsSync(ELECTRON))('브라우저로 연 것처럼', () => {
  let dir = '';
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-preview-'));
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><p>글</p>');
  });
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const name of Object.values(NAMES)) {
      run(name, '--stop');
      fs.rmSync(path.join(os.homedir(), 'Library/Caches/spyglass-app-preview', name), { recursive: true, force: true });
    }
  });
  const seen = (name: string): string => run(name, 'eval', "typeof window.electronAPI + ' ' + navigator.userAgent").stdout;

  test('다리와 Electron 이라는 이름이 없다', () => {
    expect(run(NAMES.browser, dir, '--browser').status).toBe(0);
    expect(seen(NAMES.browser)).toMatch(/^undefined Mozilla\/5\.0 .*Chrome\//);
    expect(seen(NAMES.browser)).not.toContain('Electron');
  }, 60_000);

  test('그냥 띄우면 앱과 같다. 떠 있는 창은 바꾸지 않고 알린다', () => {
    expect(run(NAMES.app, dir).status).toBe(0);
    expect(seen(NAMES.app)).toMatch(/^object .*Electron\//);
    const r = run(NAMES.app, dir, '--browser');
    expect([r.status, r.stderr.includes('앱으로 떠 있다')]).toEqual([1, true]);
  }, 60_000);
});
