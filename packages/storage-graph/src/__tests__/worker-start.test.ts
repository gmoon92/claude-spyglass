/**
 * worker-start.test.ts — 켠 직후에는 그래프를 저절로 열지 않는다(sync/worker.ts startGraphSyncWorker 의 ready).
 *
 * 왜: 그래프 라이브러리를 불러오는 동안 메인 스레드가 멈춰, 그때 켜지던 첫 화면이 늦는다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeDatabase, createSession, getDatabase } from '@spyglass/storage';
import { closeLadybugClient, getLadybugClient, getLadybugClientStatus, waitForPendingCloses } from '../client';
import { resetCircuitBreaker } from '../runtime/circuit-breaker';
import { resetSyncCursor } from '../sync/cursor';
import { getSyncWorkerStatus, resetSyncWorkerStateForTests, restartGraphSyncWorker, startGraphSyncWorker, stopGraphSyncWorker } from '../sync/worker';

const saved = process.env.SPYGLASS_HOME;
let home: string;
let ready: PromiseWithResolvers<boolean>;
const until = async (ok: () => boolean) => { while (!ok()) await Bun.sleep(10); };
const synced = () => getSyncWorkerStatus().totalProcessed > 0;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'graph-start-'));
  process.env.SPYGLASS_HOME = home;
  resetSyncCursor();
  resetCircuitBreaker();
  resetSyncWorkerStateForTests();
  createSession(getDatabase({ dbPath: join(home, 'test.db') }).instance, { id: 's', project_name: 'p', started_at: 1 });
  ready = Promise.withResolvers<boolean>();
  startGraphSyncWorker(ready.promise);
});
afterEach(async () => {
  stopGraphSyncWorker();
  closeLadybugClient();
  await waitForPendingCloses();
  closeDatabase();
  resetSyncCursor();
  resetCircuitBreaker();
  resetSyncWorkerStateForTests();
  if (saved === undefined) delete process.env.SPYGLASS_HOME; else process.env.SPYGLASS_HOME = saved;
  rmSync(home, { recursive: true, force: true });
});

describe('켠 직후의 관계 그래프', () => {
  it('열어도 되는 때까지 열지 않고, 그동안의 기록은 남아 있다가 들어간다', async () => {
    await Bun.sleep(500);
    expect(getLadybugClientStatus().state).toBe('idle');
    expect(getSyncWorkerStatus()).toMatchObject({ running: true, totalProcessed: 0, lastError: null });
    ready.resolve(true);
    await until(synced);
  });

  it('그 전에 화면이 열었으면 기다리지 않고 넣는다', async () => {
    await getLadybugClient();
    await until(synced);
  });

  it('[다시 시작]을 누르면 기다리지 않는다', async () => {
    restartGraphSyncWorker();
    await until(synced);
  });
});
