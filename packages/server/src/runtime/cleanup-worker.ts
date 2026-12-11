/**
 * runtime/cleanup-worker.ts — 오래된 기록 정리 작업 하나를 메인 스레드 밖에서 돌리는 Worker (5.1 B1)
 *
 * 규약(manual-cleanup.ts runInWorker 와 짝): 받음 CleanupOp 하나 → 보냄 { ok: true, value } | { ok: false, error }.
 *   받음 { type: 'close' } → 스스로 끝난다(결과를 보낸 바로 뒤 끝내면 메시지가 닿기 전에 끝날 수 있어 메인이 받은 뒤 닫는다).
 *   작업마다 새 Worker 를 띄우고 terminate 를 쓰지 않는다 — 초기화 중 terminate 는 Bun 1.3.12 를 죽인다
 *   (docs-health/worker-runner.ts stop 과 같은 이유). Worker 안의 process.exit 는 이 Worker 만 끝낸다.
 * 배포: `bun build --compile` 단일 실행 파일에는 이 파일을 추가 진입점으로 넣는다(scripts/build-release-tarball.sh,
 *   packages/desktop build:server-bin).
 */
import { runCleanupOp, type CleanupOp } from './cleanup-ops';

declare const self: Worker;

self.onmessage = (event: MessageEvent<CleanupOp | { type: 'close' }>) => {
  if ('type' in event.data) process.exit(0);
  try {
    self.postMessage({ ok: true, value: runCleanupOp(event.data) });
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
