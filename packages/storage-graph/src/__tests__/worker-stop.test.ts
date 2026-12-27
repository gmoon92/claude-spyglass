/**
 * worker-stop.test.ts — 서버를 멈출 때 디스크가 모자라면 그래프를 닫지 않는다.
 *
 * 왜: 가득 찬 디스크에서 닫으면 네이티브 소멸자가 WAL 을 쓰다 실패해 프로세스가 죽고(종료 코드 134),
 *   그 뒤의 종료 단계(화면에 알리기, SQLite 닫기)가 돌지 않았다.
 */
import { afterEach, beforeEach, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getLadybugClient, waitForPendingCloses } from '../client';
import { resetSyncCursor } from '../sync/cursor';
import { stopGraphSyncWorker } from '../sync/worker';

const saved = process.env.SPYGLASS_HOME;
let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'graph-stop-'));
  process.env.SPYGLASS_HOME = home;
  resetSyncCursor();
});
afterEach(async () => {
  delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
  stopGraphSyncWorker();
  resetSyncCursor();
  await waitForPendingCloses();
  if (saved === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved;
  rmSync(home, { recursive: true, force: true });
});

it('디스크가 모자라면 닫지 않고 까닭을 남기고, 여유가 있으면 닫는다', async () => {
  const client = await getLadybugClient();
  const warn = spyOn(console, 'warn').mockImplementation(() => {});
  try {
    process.env.SPYGLASS_DISK_MIN_FREE_MB = String(1e9); // 어떤 디스크보다 큰 여유를 요구한다
    stopGraphSyncWorker();
    expect(client.isReady()).toBe(true);
    expect(warn.mock.calls.map(([m]) => String(m))).toEqual([expect.stringContaining('low disk space')]);

    delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
    stopGraphSyncWorker();
    expect(client.isReady()).toBe(false);
  } finally {
    warn.mockRestore();
  }
}, 30_000);
