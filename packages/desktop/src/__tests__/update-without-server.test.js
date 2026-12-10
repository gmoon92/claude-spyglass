/**
 * update-without-server.test.js — 서버를 띄우지 못해도 앱 업데이트 확인이 돈다(4.16.2).
 *
 * 버그: main.js 가 서버 준비(ensureServer) 뒤에만 startAutoUpdate 를 불러, 서버가 안 뜨면(시작 실패 창) 업데이트
 *   확인 자체가 시작되지 않았다. 서버 문제를 새 버전이 고쳤어도 앱이 알 길이 없었다.
 * 단정(소스 계약 — main.js 는 electron 에 묶여 바로 부를 수 없다):
 *   - 시작 실패(catch) 경로도 startAutoUpdate 를 부른다(서버 주소 없음 → update-source 가 GitHub 에 직접 묻는다).
 *   - startAutoUpdate 는 두 번 불려도 주기·포커스 확인을 한 번만 건다(성공 뒤 실패 경로가 다시 불러도 겹치지 않게).
 */

import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const main = readFileSync(path.join(root, 'main', 'main.js'), 'utf8');
const updater = readFileSync(path.join(root, 'main', 'auto-updater.js'), 'utf8');

describe('서버 없이 업데이트 확인', () => {
  it('시작 실패 경로에서도 업데이트 확인을 시작한다', () => {
    const catchBlock = /\}\s*catch\s*\(err\)\s*\{([\s\S]*?)showStartupError\(/.exec(main)?.[1] ?? '';
    expect(catchBlock).toContain('startAutoUpdate(');
  });

  it('startAutoUpdate 는 한 번만 주기·포커스 확인을 건다', () => {
    const body = /export function startAutoUpdate\([^)]*\)\s*\{([\s\S]*?)\n\}/.exec(updater)?.[1] ?? '';
    expect(body).toMatch(/if \(started\)/);
  });
});
