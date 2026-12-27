/**
 * 테스트 격리 가드 — bun test 중에는 HOME·기본 DB 경로가 실제 사용자 폴더를 가리키면 안 된다.
 * 실패하면: 패키지 bunfig.toml 의 `[test] preload = ["../../scripts/test-isolate-home.ts"]` 가 빠졌는지 본다.
 */

import { describe, expect, test } from 'bun:test';
import { homedir, tmpdir } from 'node:os';
import { realpathSync } from 'node:fs';
import { getDefaultDbPath } from '@spyglass/storage';

describe('test isolation', () => {
  test('HOME 과 기본 DB 경로가 임시 폴더 아래다', () => {
    const tmp = realpathSync(tmpdir());
    const home = realpathSync(process.env.HOME ?? '');
    expect(home.startsWith(tmp)).toBe(true);
    expect(homedir()).toBe(process.env.HOME ?? '');
    expect(getDefaultDbPath().startsWith(process.env.HOME ?? '\0')).toBe(true);
    expect(process.env.SPYGLASS_TEST_ORIGINAL_HOME && getDefaultDbPath().startsWith(process.env.SPYGLASS_TEST_ORIGINAL_HOME)).toBeFalsy();
  });

  test('Worker 안의 os.homedir() 도 임시 폴더다 — 정리·용량 집계는 Worker 에서 돈다', async () => {
    const url = URL.createObjectURL(new Blob([`postMessage(require('node:os').homedir())`], { type: 'text/javascript' }));
    const worker = new Worker(url);
    try {
      const home = await new Promise((resolve, reject) => {
        worker.onmessage = (event) => resolve(event.data);
        worker.onerror = (event) => reject(new Error(event.message));
      });
      expect(home).toBe(process.env.HOME ?? '');
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  });
});
