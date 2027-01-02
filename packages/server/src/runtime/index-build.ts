/**
 * runtime/index-build.ts — 첫 화면의 색인(storage first-screen-indexes.ts)을 서버가 도는 동안 하나씩 만든다.
 *
 * 색인을 만드는 동안 훅 저장이 쓰기 잠금을 기다린다. 표가 디스크에 있으면 그 시간이 저장의 한도(busy_timeout 5초)를 넘어 기록이 빠진다.
 *   그래서 잠그지 않는 읽기로 표를 먼저 메모리에 올리고, 올라온 것을 확인한 뒤에만 만든다.
 * 정리의 지우기처럼 오래 쓰는 일에 막히거나 메모리가 잠깐 빠듯하면 쉬었다 다시 한다. 그래도 만들지 못한 것은 다음에 켤 때 이어 만든다. 표가 메모리에 남지 않는 컴퓨터에서는 켤 때마다 큰 표를 읽지 않게 하루에 한 번만 해 본다. 그동안 조회는 색인 없이 같은 값을 준다.
 * 호출 흐름: lifecycle startServer → startIndexBuild → index-build-worker.ts → buildIndexes
 */
import { statSync } from 'node:fs';
import type { Database, SQLiteError } from 'bun:sqlite';
import {
  createIndex, FIRST_SCREEN_INDEXES, getDiskFreeBytes, getDiskMinFreeBytes, getMetadata, hasIndex, logVerbose, readForIndex, setMetadata,
  type FirstScreenIndex,
} from '@spyglass/storage';
import { runtimeWorkerSpec } from './worker-code';

/** 켠 직후의 화면 조회와 디스크를 다투지 않게 미룬다. */
const START_MS = 5_000;
/** 표를 읽는 데 이보다 걸리면 메모리에 다 올라오지 않은 것이다. 만드는 시간도 이쯤이라 저장의 한도 안에 든다. */
const WARM_MS = 2_000;
/** 한 번 읽어 다 올라오지 않기도 한다. 앞의 읽기보다 이만큼 빨라지는 동안은 또 읽는다. */
const GAIN = 0.8;
/** 색인 여덟과, 만드는 동안 WAL 에 한 번 더 적히는 몫 — DB 크기에 견준 비율. */
const ROOM = 0.05;
/** 표가 메모리에 남지 않아 미룬 날(metadata). */
const PUT_OFF_KEY = 'first_screen_indexes_put_off';
/** 색인 사이에 쉬는 시간 — 기다리던 저장이 먼저 쓴다. */
const PAUSE_MS = 200;
/** 쓰기 잠금을 얻지 못했을 때 쉬는 시간과 다시 하는 횟수 — 그날의 첫 켜기에는 정리의 지우기와 겹친다. */
const BUSY_MS = 30_000;
const BUSY_RETRIES = 10;
/** 표가 메모리에 남지 않을 때 쉬는 시간과 다시 하는 횟수 — 다른 앱이 잠깐 많이 쓴 것일 수 있다. 할 때마다 큰 표를 두 번 넘게 읽어 적게 둔다. */
const COLD_MS = 90_000;
const COLD_RETRIES = 2;

export interface IndexBuildIo {
  freeBytes(dbPath: string): number | null;
  /** 표를 읽는 데 걸린 시간(ms). */
  read(db: Database, index: FirstScreenIndex): number;
  /** 색인 하나를 만들었거나 만들지 못한 뒤 쉰다. false 면 멈춘다. */
  pause(ms: number): Promise<boolean>;
}

export const realIo = {
  freeBytes: getDiskFreeBytes,
  read: (db: Database, index: FirstScreenIndex): number => {
    const started = performance.now();
    readForIndex(db, index);
    return performance.now() - started;
  },
};

/** 없는 색인을 만든다. 미루면 까닭을, 다 만들었거나 멈추면 null 을 돌려준다. */
export async function buildIndexes(db: Database, io: IndexBuildIo): Promise<string | null> {
  const today = new Date().toDateString();
  if (getMetadata(db, PUT_OFF_KEY) === today) return 'already tried today, the tables did not stay in memory';
  let busy = 0;
  const coldReads: string[] = [];
  for (const index of FIRST_SCREEN_INDEXES) {
    while (!hasIndex(db, index.name)) {
      const free = io.freeBytes(db.filename);
      if (free !== null && free < getDiskMinFreeBytes() + statSync(db.filename).size * ROOM) return 'not enough free disk space';
      const reads = readUntilWarm(db, index, io);
      let rest = PAUSE_MS;
      if (reads.at(-1)! > WARM_MS) {
        coldReads.push(reads.map(Math.round).join(' '));
        if (coldReads.length > COLD_RETRIES) {
          setMetadata(db, PUT_OFF_KEY, today);
          return `${index.table} does not stay in memory (reads took ${coldReads.join(' / ')} ms)`;
        }
        rest = COLD_MS;
      } else if (createUnlessBusy(db, index)) {
        db.run('PRAGMA wal_checkpoint(PASSIVE)'); // 안 하면 다음에 저장하는 훅이 이 색인을 본 파일로 옮긴다
      } else {
        if (++busy > BUSY_RETRIES) return 'the database stayed busy';
        rest = BUSY_MS;
      }
      if (!(await io.pause(rest))) return null;
    }
  }
  return null;
}

function createUnlessBusy(db: Database, index: FirstScreenIndex): boolean {
  try {
    createIndex(db, index);
    return true;
  } catch (error) {
    if (!(error as SQLiteError).code?.startsWith('SQLITE_BUSY')) throw error;
    return false;
  }
}

/** 표가 메모리에 다 올라왔거나 더 읽어도 빨라지지 않을 때까지 읽고, 읽을 때마다 걸린 시간을 돌려준다. */
function readUntilWarm(db: Database, index: FirstScreenIndex, io: IndexBuildIo): number[] {
  const reads = [io.read(db, index)];
  while (reads.at(-1)! > WARM_MS) {
    const before = reads.at(-1)!;
    reads.push(io.read(db, index));
    if (reads.at(-1)! > before * GAIN) break;
  }
  return reads;
}

/** 켠 뒤에 없는 색인을 만들기 시작하고, 멈추는 함수를 돌려준다. 실패해도 이번에는 다시 하지 않는다. */
export function startIndexBuild(db: Database, startMs = START_MS): () => void {
  if (FIRST_SCREEN_INDEXES.every((index) => hasIndex(db, index.name))) return () => {};
  const dbPath = db.filename;
  let worker: Worker | null = null;
  let ready = false;
  let stopped = false;
  const later = (why: string): void => {
    if (!stopped) console.warn(`[Server] first screen indexes left for the next start: ${why}`);
  };
  const timer = setTimeout(() => {
    runtimeWorkerSpec('index-build-worker.ts').then((spec) => {
      if (stopped) return;
      const w = new Worker(spec);
      worker = w;
      w.onmessage = ({ data }: MessageEvent<{ ready: true } | { left: string | null }>) => {
        if ('ready' in data) {
          ready = true;
          w.postMessage(stopped ? { type: 'close' } : { dbPath });
          return;
        }
        if (data.left !== null) later(data.left);
        else if (!stopped) logVerbose('[Server] first screen indexes ready');
        w.postMessage({ type: 'close' });
      };
      w.onerror = (event: ErrorEvent) => later(event.message);
      (w as unknown as { unref?: () => void }).unref?.(); // Worker 가 서버 종료를 막지 않게
    }).catch((err: unknown) => later(err instanceof Error ? err.message : String(err)));
  }, startMs);
  timer.unref?.();

  return () => {
    stopped = true;
    clearTimeout(timer);
    // 불러오는 중이면 위의 onmessage 가 닫는다(usage-sync.ts 와 같은 이유)
    if (ready) worker?.postMessage({ type: 'close' });
  };
}

/** 쉬다가 닫으라는 말이 오면 거기서 그친다. */
export const pauseUnless = (closing: () => boolean) => async (ms: number): Promise<boolean> => {
  for (let left = ms; left > 0 && !closing(); left -= PAUSE_MS) await Bun.sleep(PAUSE_MS);
  return !closing();
};
