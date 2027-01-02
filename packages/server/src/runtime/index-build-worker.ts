/**
 * runtime/index-build-worker.ts — 첫 화면의 색인을 만들고 끝나는 Worker. 표를 읽는 수십 초 동안 메인 스레드와 usage-worker 는 제 일을 한다.
 *
 * 규약(index-build.ts 와 짝): 다 불러오면 보냄 { ready: true } / 받음 { dbPath, version } → 만들고 보냄 { left: 미룬 까닭 | null }
 *   받음 { type: 'close' } → 만들던 색인 하나를 마치고 끝난다
 */
import { openWritable } from './cleanup-ops';
import { buildIndexes, pauseUnless, realIo } from './index-build';

declare const self: Worker;

interface Job { dbPath: string; version: string }

let closing = false;
let working = false;

async function build({ dbPath, version }: Job): Promise<string | null> {
  const db = openWritable(dbPath);
  try {
    return await buildIndexes(db, version, { ...realIo, pause: pauseUnless(() => closing) });
  } finally {
    db.close();
  }
}

self.onmessage = async (event: MessageEvent<Job | { type: 'close' }>) => {
  if ('type' in event.data) {
    closing = true;
    if (!working) process.exit(0); // Worker 안의 process.exit 는 이 Worker 만 끝낸다
    return;
  }
  working = true;
  const left = await build(event.data).catch((err: unknown) => (err instanceof Error ? err.message : String(err)));
  working = false;
  if (closing) process.exit(0);
  self.postMessage({ left });
};

self.postMessage({ ready: true });
