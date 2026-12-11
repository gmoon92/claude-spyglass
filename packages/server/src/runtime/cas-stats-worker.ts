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

self.onmessage = (event: MessageEvent<{ dbPath: string } | { type: 'close' }>) => {
  if ('type' in event.data) process.exit(0);
  let db: Database | null = null;
  try {
    db = new Database(event.data.dbPath, { readwrite: true, create: false }); // 없는 파일을 새로 만들지 않는다(지운 임시 DB 등)
    db.run('PRAGMA busy_timeout = 5000');
    db.run('PRAGMA query_only = ON');
    self.postMessage({ ok: true, value: getCasStats(db) });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  } finally {
    db?.close();
  }
};
