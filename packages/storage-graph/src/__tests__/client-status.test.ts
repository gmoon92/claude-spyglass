/**
 * client-status.test.ts — 그래프 DB 클라이언트를 열지 못한 상태를 밖에서 알 수 있다(P2, ADR-005 4).
 *
 * 버그: 클라이언트가 첫 초기화에 실패하면 state='failed' 로 굳는데, 이를 알려 주는 곳이 없었다.
 *   /api/graph/status 는 회로 CLOSED·동기화 running 이라 정상처럼 보였고, 첫 실패 사유는 로그에도 없었다
 *   (이후 호출의 "previously failed" 만 남음).
 *
 * 단정:
 *   - 아직 열지 않았으면 idle, 실패하면 failed + 사유.
 *   - 첫 실패 사유를 경고 로그로 한 번 남긴다(다시 부를 때는 남기지 않는다).
 *   - 닫으면(다시 시작) idle 로 돌아가 다음 호출이 새로 연다.
 * 실패 재현: 데이터 폴더(.spyglass)를 일반 파일로 두어 graph 폴더를 만들 수 없게 한다.
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeLadybugClient, getLadybugClient, getLadybugClientStatus, LadybugUnavailableError } from '../client';
import { resetCircuitBreaker } from '../runtime/circuit-breaker';

const saved = process.env.SPYGLASS_HOME;
let dir = '';

beforeEach(() => {
  closeLadybugClient();
  dir = mkdtempSync(join(tmpdir(), 'graph-client-status-'));
  const blocker = join(dir, '.spyglass');
  writeFileSync(blocker, 'not a directory');
  process.env.SPYGLASS_HOME = blocker;
});
afterEach(() => {
  closeLadybugClient();
  resetCircuitBreaker();
  if (saved === undefined) delete process.env.SPYGLASS_HOME;
  else process.env.SPYGLASS_HOME = saved;
  rmSync(dir, { recursive: true, force: true });
});

describe('그래프 클라이언트 상태', () => {
  it('열기 전에는 idle', () => {
    expect(getLadybugClientStatus()).toMatchObject({ state: 'idle', error: null });
  });

  it('열지 못하면 failed + 사유, 첫 사유는 경고 로그로 한 번만', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(getLadybugClient()).rejects.toBeInstanceOf(LadybugUnavailableError);
      await expect(getLadybugClient()).rejects.toBeInstanceOf(LadybugUnavailableError);
      const s = getLadybugClientStatus();
      expect(s.state).toBe('failed');
      expect(s.error).toMatch(/ENOTDIR|not a directory/i);
      const initLogs = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('[graph-client] initialization failed'));
      expect(initLogs).toHaveLength(1);
      expect(initLogs[0]).toMatch(/ENOTDIR|not a directory/i);
    } finally {
      warn.mockRestore();
    }
  });

  it('닫으면(다시 시작) idle — 다음 호출이 새로 연다', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await getLadybugClient().catch(() => {});
      expect(getLadybugClientStatus().state).toBe('failed');
      closeLadybugClient();
      expect(getLadybugClientStatus()).toMatchObject({ state: 'idle', error: null });
    } finally {
      warn.mockRestore();
    }
  });
});
