/**
 * Electron 메인 설정 검증. 임시 홈에 YAML을 쓰고 settings.js의 주소 선택 순서를 확인한다.
 */
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { configFilePath, resolveServerAddress } from '../main/settings.js';

test('공백이 있는 홈에서 YAML 포트를 읽고 환경변수를 우선한다', () => {
  const HOME = mkdtempSync(join(tmpdir(), 'desktop home '));
  try {
    const file = configFilePath({ HOME });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'spyglass: {server: {port: 41321}}');
    expect(resolveServerAddress({ HOME })).toMatchObject({ port: 41321, source: 'file' });
    expect(resolveServerAddress({ HOME, SPYGLASS_PORT: '41322', SPYGLASS_SERVER_PORT: '41323' }).port).toBe(41323);
    writeFileSync(file, 'spyglass.server.port: 41321\nbroken: [');
    expect(resolveServerAddress({ HOME }).source).toBe('default');
  } finally {
    rmSync(HOME, { recursive: true, force: true });
  }
});
