/**
 * graph-restart.test.ts — 관계 그래프 [다시 시작](설정 한 장)의 서버 쪽 동작.
 *
 * 배경: 회로 차단기가 열리면 1시간(OPEN_COOLDOWN_MS) 동안 그래프 반영이 멈추고, 동기화 워커가 서 있으면
 *   서버를 다시 띄우기 전까지 멈춘 채다. 화면은 "멈췄습니다" 만 보이고 사용자가 할 수 있는 일이 없었다.
 *
 * 단정:
 *   - 열린 회로를 닫는다(연속 실패 0, 바로 호출 허용) — 쿨다운을 기다리지 않는다.
 *   - 워커가 서 있었으면 다시 돈다. 돌고 있었으면 멈췄다 다시 돈다(Ladybug 연결도 새로 연다).
 *   - cursor 는 그대로 — 밀린 기록부터 이어서 반영한다(캐시 지우기와 다르다).
 *   - 마지막 오류는 지운다 — 다시 시작한 뒤의 실패만 보인다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { closeDatabase, getOpenDatabase } from '@spyglass/storage';
import { getCircuitBreaker, resetCircuitBreaker } from '../runtime/circuit-breaker';
import {
  applyTickResult,
  getSyncWorkerStatus,
  resetSyncWorkerStateForTests,
  restartGraphSyncWorker,
  stopGraphSyncWorker,
} from '../sync/worker';
import { getSyncCursor } from '../sync/cursor';

function openCircuit(): void {
  const cb = getCircuitBreaker();
  for (let i = 0; i < 100 && cb.getState() !== 'OPEN'; i++) cb.recordFailure(new Error('ladybug down'));
  expect(cb.getState()).toBe('OPEN');
  expect(cb.allowsTraffic()).toBe(false);
}

beforeEach(() => {
  resetCircuitBreaker();
  resetSyncWorkerStateForTests();
  stopGraphSyncWorker();
});
afterEach(() => {
  stopGraphSyncWorker();
  resetCircuitBreaker();
});

describe('restartGraphSyncWorker', () => {
  it('열린 회로를 닫고 서 있던 워커를 다시 돌린다', () => {
    openCircuit();
    expect(getSyncWorkerStatus().running).toBe(false);

    const s = restartGraphSyncWorker();

    expect(s.running).toBe(true);
    expect(s.circuitState).toBe('CLOSED');
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
    expect(getCircuitBreaker().allowsTraffic()).toBe(true);
  });

  it('cursor 는 그대로 두고 마지막 오류는 지운다', () => {
    const before = getSyncCursor().current;
    applyTickResult({ processed: 0, error: new Error('ladybug down') });
    expect(getSyncWorkerStatus().lastError).toBe('ladybug down');

    const s = restartGraphSyncWorker();

    expect(s.cursor).toBe(before);
    expect(s.lastError).toBeNull();
  });

  it('돌고 있는 워커도 멈췄다 다시 돌린다(두 번 눌러도 워커는 하나)', () => {
    restartGraphSyncWorker();
    const s = restartGraphSyncWorker();
    expect(s.running).toBe(true);
    stopGraphSyncWorker();
    expect(getSyncWorkerStatus().running).toBe(false); // 타이머가 하나뿐이라 한 번 멈추면 선다
  });
});

describe('DB 가 열려 있지 않을 때', () => {
  // 상태 조회가 기본 경로의 DB 를 열며 마이그레이션까지 돌린 적이 있다
  it('상태 조회도 동기화도 DB 를 열지 않는다', async () => {
    closeDatabase();
    expect(getSyncWorkerStatus().deadLetterCount).toBeNull();
    restartGraphSyncWorker();
    await Bun.sleep(300); // 동기화 간격은 200ms
    expect(getSyncWorkerStatus().lastError).toBeNull();
    expect(getOpenDatabase()).toBeNull();
  });
});

describe('CircuitBreaker.forceClose', () => {
  it('어느 상태에서든 CLOSED 로, 실패 기록을 비운다', () => {
    openCircuit();
    getCircuitBreaker().forceClose('manual restart');
    expect(getCircuitBreaker().getState()).toBe('CLOSED');
    expect(getCircuitBreaker().getConsecutiveFailures()).toBe(0);
    // 실패 기록이 비었으니 실패 한 번으로 다시 열리지 않는다.
    getCircuitBreaker().recordFailure(new Error('once'));
    expect(getCircuitBreaker().getState()).toBe('CLOSED');
  });
});
