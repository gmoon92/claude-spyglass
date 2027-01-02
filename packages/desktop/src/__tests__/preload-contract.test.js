/**
 * preload-contract.test.js — 화면(웹)이 쓰는 업데이트 IPC 계약.
 *
 * 단정:
 *   - preload 는 sandbox 에서 도는 일반 스크립트라 ESM import 를 쓸 수 없다 → require 를 쓰는 .cjs 여야 한다
 *     (패키지가 "type": "module" 이라 .js 는 ESM 으로 읽힌다). main.js 가 그 파일을 가리킨다.
 *   - 노출 채널(update:get-state·update:apply·update:state)을 main.js 가 같은 이름으로 처리한다.
 *   - 창 안 확인 창(4.17.0): onOpenDialog 를 등록하면 update:dialog-ready 를 알리고, update:open-dialog 를 받으면
 *     cb 뒤 update:open-dialog-ack 로 답한다(답이 없으면 앱이 macOS 확인 창으로 대신한다). main.js 가 같은 이름을 쓴다.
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

  it('저전력 모드 — 묻는 것과 알리는 채널을 main.js 와 같은 이름으로 쓴다', () => {
    const src = readFileSync(preloadPath, 'utf8');
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    expect(src).toContain("ipcRenderer.invoke('app:low-power:get')");
    expect(main).toContain("ipcMain.handle('app:low-power:get'");
    expect(src).toContain("ipcRenderer.on('app:low-power'");
    expect(main).toContain("send('app:low-power'");
  });

  it('화면의 첫 스크립트보다 먼저 앱의 언어를 묻는다', () => {
    const src = readFileSync(preloadPath, 'utf8');
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    expect(src).toContain("ipcRenderer.sendSync('app:language:get')");
    expect(main).toMatch(/ipcMain\.on\('app:language:get', \(event\) => \{ event\.returnValue = /);
  });

  it('뒤로·앞으로와 전체 화면과 언어 — main.js 가 보내는 이름을 preload 가 듣는다', () => {
    const src = readFileSync(preloadPath, 'utf8');
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    for (const ch of ['app:travel', 'app:full-screen', 'app:pick-language']) {
      expect(src).toContain(`ipcRenderer.on('${ch}'`);
      expect(main).toContain(`send('${ch}'`);
    }
  });

  it('창 안 확인 창 — 등록·열기·답 채널을 main.js 와 같은 이름으로 쓴다', () => {
    const src = readFileSync(preloadPath, 'utf8');
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    expect(src).toMatch(/onOpenDialog:/);
    for (const ch of ['update:dialog-ready', 'update:open-dialog-ack']) {
      expect(src).toContain(`ipcRenderer.send('${ch}'`);
      expect(main).toContain(`ipcMain.on('${ch}'`);
    }
    expect(src).toContain("ipcRenderer.on('update:open-dialog'");
    expect(main).toContain("openInWindow(dialogPages, 'update:open-dialog')");
  });

  it('「업데이트 확인…」의 결과 — 등록·받기·답 채널을 main.js 와 같은 이름으로 쓴다', () => {
    const src = readFileSync(preloadPath, 'utf8');
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    expect(src).toMatch(/onFound:/);
    expect(src).toContain("ipcRenderer.send('update:found-ready'");
    expect(main).toContain("ipcMain.on('update:found-ready'");
    expect(src).toContain("ipcRenderer.on('update:found'");
    expect(main).toContain("openInWindow(foundPages, 'update:found', found)");
  });

  it('창 안 확인 창을 쓰는 화면의 [지금 업데이트] 만 다시 묻지 않는다 — 옛 화면은 확인 창을 거친다', () => {
    const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
    const handler = /ipcMain\.handle\('update:apply'[\s\S]*?\n\}\);/.exec(main)?.[0] ?? '';
    expect(handler).toMatch(/dialogPages\.has\(event\.sender\.id\) \? applyUpdate\(\) : openUpdateDialog\(\)/);
  });
});
