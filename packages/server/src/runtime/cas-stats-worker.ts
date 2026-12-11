/**
 * runtime/cas-stats-worker.ts — 압축 절약(CAS) 통계를 메인 스레드 밖에서 세는 Worker (5.1.0)
 *
 * 왜 있나: getCasStats(storage queries/cas-stats.ts)는 artifacts 전체 합이라 운영 사본에서 6~20초 걸린다. 메인 스레드에서 돌면
 *   그동안 서버의 모든 요청(/api/status 등)이 멈췄다(GET /api/settings/storage — 10분 메모가 지났거나 정리 직후).
 * 규약(runtime/storage-usage.ts runCasInWorker 와 짝): 받음 { dbPath } → 보냄 { ok: true, value: CasStats } | { ok: false, error }.
 *   받음 { type: 'close' } → 스스로 끝난다. terminate 를 쓰지 않는다(초기화 중 terminate 는 Bun 1.3.12 를 죽인다 —
 *   docs-health/worker-runner.ts stop 과 같은 이유).
 * 연결: 일반 연결 + query_only — `{ readonly: true }` 는 WAL DB 의 -shm 이 없으면 열리지 않는다(runtime/cleanup-ops.ts 와 같다).
 * 배포: `bun build --compile` 단일 실행 파일에는 이 파일을 추가 진입점으로 넣는다(scripts/build-release-tarball.sh,
 *   packages/desktop build:server-bin).
 */
import { Database } from 'bun:sqlite';
import { getCasStats } from '@spyglass/storage';

declare const self: Worker;

/**
 * 읽다가 일시 오류가 나면 새 연결로 한 번만 다시 읽는다. 메인 스레드가 쓰는 중인 DB 를 다른 스레드가 새로 열면 드물게
 * "database disk image is malformed"·"no such table" 이 났다(서버 전체 테스트, 12회 중 1~2회 — 원인 미확정, 5.1.0 릴리스 막음).
 * 다음 읽기는 정상이었으므로 같은 오류가 두 번이면 그대로 실패로 돌려준다.
 */
const TRANSIENT = /malformed|no such table/i;

function countOnce(dbPath: string) {
  const db = new Database(dbPath, { readwrite: true, create: false }); // 없는 파일을 새로 만들지 않는다(지운 임시 DB 등)
  try {
    db.run('PRAGMA busy_timeout = 5000');
    db.run('PRAGMA query_only = ON');
    return getCasStats(db);
  } finally {
    try { db.close(); } catch { /* 망가진 읽기 뒤 close 가 던져도 Worker 밖으로 새지 않게 */ }
  }
}

self.onmessage = (event: MessageEvent<{ dbPath: string } | { type: 'close' }>) => {
  if ('type' in event.data) process.exit(0);
  const { dbPath } = event.data;
  try {
    let value;
    try {
      value = countOnce(dbPath);
    } catch (err) {
      if (!(err instanceof Error) || !TRANSIENT.test(err.message)) throw err;
      Bun.sleepSync(100);
      value = countOnce(dbPath);
    }
    self.postMessage({ ok: true, value });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
