/**
 * alerts/watch.ts — 서버가 떠 있는 동안 1분마다 알릴 일이 있는지 본다. DB 읽기는 조회 Worker 가 한다.
 * 호출 흐름: runtime/lifecycle.ts → startAlertWatch → judgeAlerts → recordAlerts
 */
import type { Database } from 'bun:sqlite';
import type { AlertFacts } from './facts';
import { judgeAlerts } from './judge';
import { recordAlerts } from './log';

const CHECK_EVERY_MS = 60_000;

/** @returns 멈추는 함수. 읽는 도중에 멈추면 그 결과는 적지 않는다(DB 가 닫혔을 수 있다). */
export function startAlertWatch(db: Database, readFacts: (now: number) => Promise<AlertFacts>, everyMs = CHECK_EVERY_MS): () => void {
  let stopped = false;
  let reading = false;
  let warned = false;
  const check = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    try {
      const now = Date.now();
      const facts = await readFacts(now);
      if (!stopped) recordAlerts(db, judgeAlerts(facts, now), now);
      warned = false;
    } catch (err) {
      if (!warned) console.warn('[Server] alert check failed:', err instanceof Error ? err.message : err);
      warned = true;
    } finally {
      reading = false;
    }
  };
  const timer = setInterval(() => { void check(); }, everyMs);
  timer.unref?.();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
