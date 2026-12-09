/**
 * preload-contract.test.js — 화면(웹)이 쓰는 업데이트 IPC 계약.
 *
 * 단정:
 *   - preload 는 sandbox 에서 도는 일반 스크립트라 ESM import 를 쓸 수 없다 → require 를 쓰는 .cjs 여야 한다
 *     (패키지가 "type": "module" 이라 .js 는 ESM 으로 읽힌다). main.js 가 그 파일을 가리킨다.
 *   - 노출 채널(update:get-state·update:apply·update:state)을 main.js 가 같은 이름으로 처리한다.
 */

import { describe, expect, it } from 'bun:test';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const preloadPath = path.join(root, 'preload', 'preload.cjs');

describe('preload 업데이트 IPC 계약', () => {
  it('preload 는 require 를 쓰는 .cjs 이고 main.js 가 가리킨다', () => {
    expect(existsSync(preloadPath)).toBe(true);
    const src = readFileSync(preloadPath, 'utf8');
    expect(src).toMatch(/require\('electron'\)/);
    expect(src).not.toMatch(/^\s*import\s/m);
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    expect(main).toContain("'preload.cjs'");
  });

  it('노출한 채널을 main.js 가 같은 이름으로 처리한다', () => {
    const src = readFileSync(preloadPath, 'utf8');
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    for (const ch of ['update:get-state', 'update:apply']) {
      expect(src).toContain(`'${ch}'`);
      expect(main).toContain(`ipcMain.handle('${ch}'`);
    }
    expect(src).toContain("'update:state'");
    expect(main).toContain("'update:state'");
  });
});
