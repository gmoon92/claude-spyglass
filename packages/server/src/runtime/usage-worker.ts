/**
 * runtime/usage-worker.ts — 다시 셀 대기열(recount_queue, Migration 094)을 비우고 지난 기록을 채우는 쓰기 Worker (5.3.4)
 *
 * 왜 있나: 훅·프록시 저장은 트리거로 「무엇이 바뀌었나」만 적는다. 세는 일을 메인 스레드에서 하면 그동안 저장과 중계가 멈춘다.
 *   비우기 전의 기록도 조회에는 바로 보인다(storage usage-rows.ts) — 늦어져도 값은 같다.
 *
 * 규약(runtime/usage-sync.ts 와 짝): 다 불러오면 보냄 { ready: true }
 *   받음 { dbPath } → 비우기를 시작한다 / 받음 { type: 'close' } → DB 를 닫고 끝난다
 * 걸음마다 짧은 트랜잭션 하나다 — 메인 스레드의 저장이 쓰기 잠금을 기다리는 시간이 한 걸음을 넘지 않는다.
 */
import type { Database } from 'bun:sqlite';
import { retryLockedFindTexts } from '@spyglass/storage';
import { openWritable } from './cleanup-ops';
import { usageStep } from './usage-sync';

declare const self: Worker;

/** 열쇠가 없어 담지 못한 글을 다시 볼 간격. */
const RETRY_LOCKED_MS = 10 * 60_000;

let db: Database | null = null;
const failing = new Set<string>();

function run(): void {
  const wait = usageStep(db!, (what, err) => {
    if (err === null) failing.delete(what);
    else if (!failing.has(what)) {
      failing.add(what);
      console.warn(`[Server] ${what} failed — will retry:`, err);
    }
  });
  setTimeout(run, wait);
}

function retryLocked(): void {
  try {
    retryLockedFindTexts(db!);
  } catch (err) {
    console.warn('[Server] retry of locked texts failed — will retry:', err);
  }
}

self.onmessage = (event: MessageEvent<{ dbPath: string } | { type: 'close' }>) => {
  if ('type' in event.data) {
    db?.close();
    process.exit(0); // Worker 안의 process.exit 는 이 Worker 만 끝낸다
  }
  db = openWritable(event.data.dbPath);
  retryLocked();
  setInterval(retryLocked, RETRY_LOCKED_MS);
  run();
};

self.postMessage({ ready: true });
