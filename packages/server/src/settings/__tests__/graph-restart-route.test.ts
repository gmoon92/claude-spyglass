/**
 * graph-restart-route.test.ts — POST /api/settings/graph-db/restart (설정 한 장의 관계 그래프 [다시 시작]).
 *
 * 단정: 회로가 열려 있고 동기화 워커가 서 있어도, 이 요청 한 번이면 회로가 닫히고 워커가 다시 돈다.
 *   응답은 다시 시작한 뒤의 running·circuitState 다(화면이 결과 한 줄을 판정한다). POST 만 받는다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { getCircuitBreaker, getSyncWorkerStatus, resetCircuitBreaker, stopGraphSyncWorker } from '@spyglass/storage-graph';
import { settingsRouter } from '../../routes/settings';

const db = {} as Database; // 이 경로는 DB 를 쓰지 않는다.
const URL_RESTART = 'http://127.0.0.1/api/settings/graph-db/restart';

beforeEach(() => { resetCircuitBreaker(); stopGraphSyncWorker(); });
afterEach(() => { stopGraphSyncWorker(); resetCircuitBreaker(); });

describe('POST /api/settings/graph-db/restart', () => {
  it('열린 회로를 닫고 서 있던 워커를 다시 돌린다', async () => {
    const cb = getCircuitBreaker();
    for (let i = 0; i < 100 && cb.getState() !== 'OPEN'; i++) cb.recordFailure(new Error('down'));
    expect(cb.getState()).toBe('OPEN');
    expect(getSyncWorkerStatus().running).toBe(false);

    const res = await settingsRouter(new Request(URL_RESTART, { method: 'POST' }), db);
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { success: boolean; data: { running: boolean; circuitState: string } };
    expect(body).toMatchObject({ success: true, data: { running: true, circuitState: 'CLOSED' } });
    expect(getSyncWorkerStatus().running).toBe(true);
  });

  it('디스크가 모자라면 다시 시작하지 않고 이유를 돌려준다', async () => {
    process.env.SPYGLASS_DISK_MIN_FREE_MB = String(1e9);
    try {
      const res = await settingsRouter(new Request(URL_RESTART, { method: 'POST' }), db);
      expect(res?.status).toBe(507);
      expect(await res!.json()).toMatchObject({ success: false, error: expect.stringContaining('low disk space') });
      expect(getSyncWorkerStatus().running).toBe(false);
    } finally {
      delete process.env.SPYGLASS_DISK_MIN_FREE_MB;
    }
  });

  it('GET 으로는 다시 시작하지 않는다', async () => {
    const res = await settingsRouter(new Request(URL_RESTART), db);
    expect(res === null || res.status >= 400).toBe(true);
    expect(getSyncWorkerStatus().running).toBe(false);
  });
});
