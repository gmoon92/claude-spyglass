/**
 * runtime/usage-sync.ts — 쓰기 Worker(usage-worker.ts)를 띄우고 지키는 쪽과, 그 Worker 가 되풀이하는 한 걸음 (5.3.4)
 *
 * Worker 가 죽으면 다시 띄운다. 표시는 DB 에 있어 잃지 않는다. 뜨지 못하는 동안에도 조회의 값은 맞다 — 남은 표시를 원본에서 센다.
 * 호출 흐름: lifecycle startServer → startUsageSync / stopServer → 돌려받은 함수
 */
import type { Database } from 'bun:sqlite';
import {
  backfillApiCalls, backfillDayTotals, backfillFindTexts, collectCodeEdits, countSaid, countTalkTools, countWalls, drainRecountQueue,
  isHookToolsAsked, keepTrimmedSums, keepUsualStep, RECOUNT_KINDS,
} from '@spyglass/storage';
import { backfillForkedSkills } from '../hook/forked-skills';
import { countHookRuns } from '../hook-times/count';
import { runtimeWorkerSpec } from './worker-code';

/** 한 번에 세는 표시 수. */
const DRAIN_ROWS = 100;
/** 할 일이 더 있을 때 걸음 사이에 쉬는 시간 — 메인 스레드의 저장이 그 사이에 쓴다. */
const STEP_MS = 50;
/** 할 일이 없을 때 다시 볼 간격. */
const IDLE_MS = 400;
/** 실패한 뒤(쓰기 잠금 등) 다시 할 간격. */
const RETRY_MS = 5_000;
/** 죽은 Worker 를 다시 띄우는 간격 — 이어서 죽으면 두 배씩. */
const RESPAWN_MS = 1_000;
const RESPAWN_MAX_MS = 60_000;

/** 지난 기록을 채우는 일 — 다 채웠으면 true. 한 걸음에 하나씩만 한다. */
const BACKFILLS: Array<[what: string, step: (db: Database) => boolean]> = [
  ['api_calls backfill', backfillApiCalls],
  ['find_texts backfill', backfillFindTexts],
  ['day_totals backfill', (db) => backfillDayTotals(db)],
  ['forked skills backfill', backfillForkedSkills],
  ['count of walls', countWalls], // 새로 들어온 것도 여기서 센다
  ['count of said', countSaid], // 새 말이 있으면 한 시간에 한 번까지
  // 아래 둘은 그 패널을 처음 본 때부터, 1분에 한 번까지
  ['tools in talks', (db) => !isHookToolsAsked(db) || countTalkTools(db)],
  ['hook runs', (db) => !isHookToolsAsked(db) || countHookRuns(db)],
  ['usual speed of the day', (db) => { keepUsualStep(db); return true; }],
  ['collect of code edits', (db) => collectCodeEdits(db)], // 새로 들어온 것도 여기서 모은다
];

/** report(무엇, null) = 됐다. */
type Report = (what: string, err: unknown) => void;

/** 새 표시를 먼저 비우고 지난 기록을 한 걸음 채운다 — 새 기록이 끊이지 않아도 채우기가 나아간다. 다음 걸음까지 쉴 시간을 돌려준다. */
export function usageStep(db: Database, report: Report): number {
  let failed = false;
  const note: Report = (what, err) => {
    if (err !== null) failed = true;
    report(what, err);
  };
  const drained = drainRecountQueue(db, RECOUNT_KINDS, DRAIN_ROWS, (kind, err) => note(`recount of ${kind}`, err));
  let done = false;
  if (drained < DRAIN_ROWS) {
    // 한 종류를 세지 못해도 채우기는 나아가고, 앞의 채우기가 실패해도 다음 것은 한다.
    done = true;
    for (const [what, step] of BACKFILLS) {
      let filled = false;
      try {
        filled = step(db);
        note(what, null);
      } catch (err) {
        note(what, err);
        continue;
      }
      if (filled) continue;
      done = false;
      break;
    }
  }
  if (failed) return RETRY_MS;
  return done && drained === 0 ? IDLE_MS : STEP_MS; // 종류에 따라 한 걸음에 몇 개만 센다 — 센 것이 있으면 더 있을 수 있다
}

/** Worker 를 띄우고, 멈추는 함수를 돌려준다. */
export function startUsageSync(db: Database): () => void {
  keepTrimmedSums(db);
  const dbPath = db.filename;
  let worker: Worker | null = null;
  let ready = false;
  let stopped = false;
  let failures = 0;

  const lose = (w: Worker | null, error: string): void => {
    if (stopped || worker !== w) return;
    worker = null;
    const wait = Math.min(RESPAWN_MAX_MS, RESPAWN_MS * 2 ** failures++);
    console.warn(`[Server] usage worker failed — next start in ${wait / 1000}s: ${error}`);
    setTimeout(start, wait).unref?.();
  };
  const start = (): void => {
    if (stopped) return;
    ready = false;
    runtimeWorkerSpec('usage-worker.ts').then((spec) => {
      if (stopped) return;
      const w = new Worker(spec);
      worker = w;
      w.onmessage = () => {
        ready = true;
        w.postMessage(stopped ? { type: 'close' } : { dbPath });
      };
      w.onerror = (event: ErrorEvent) => lose(w, event.message);
      w.addEventListener('close', () => lose(w, 'worker exited'));
      (w as unknown as { unref?: () => void }).unref?.(); // Worker 가 서버 종료를 막지 않게
    }).catch((err: unknown) => lose(null, err instanceof Error ? err.message : String(err)));
  };
  start();

  return () => {
    stopped = true;
    // 불러오는 중이면 다 불러온 뒤 위의 onmessage 가 닫는다 — 그 전에 끝내면 프로세스째 죽을 수 있다(docs-health/worker-runner.ts stop).
    if (ready) worker?.postMessage({ type: 'close' });
  };
}
