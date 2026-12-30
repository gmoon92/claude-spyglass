/**
 * runtime/read-worker.ts — 화면 조회(GET)를 메인 스레드 밖에서 돌리는 Worker (5.3.2)
 *
 * 왜 있나: bun:sqlite 는 동기라 조회 하나가 디스크를 기다리는 동안 서버 전체(훅·프록시·화면 파일·/health)가 멈췄다.
 *   운영에서 대시보드 조회 하나가 10초를 넘겼고, 같은 때 92KB 화면 파일이 7.4초 걸렸다.
 *
 * 규약(runtime/read-runner.ts 와 짝): 다 불러오면 보냄 { ready: true }
 *   받음 { id, dbPath, get } → 보냄 { id, status, body, ms } — 라우트가 만든 응답 그대로와 걸린 시간
 *   받음 { id, dbPath, statusAt } → 보냄 { id, facts }
 *   받음 { id, dbPath, alertsAt } → 보냄 { id, alerts }
 *   던지면 보냄 { id, error }
 *   받음 { type: 'close' } → DB 를 닫고 끝난다
 *
 * 의존성: routes/read-routes(메인과 같은 라우트 함수), status/db-facts, alerts/facts. api.ts 를 부르지 않는다 — 서버 전체(그래프 네이티브 모듈 포함)가 딸려 온다.
 */
import { Database } from 'bun:sqlite';
import { runReadRoute } from '../routes/read-routes';
import { readStatusDbFacts } from '../status/db-facts';
import { readAlertFacts } from '../alerts/facts';

declare const self: Worker;

let db: Database | null = null;

function open(path: string): Database {
  if (!db) {
    db = new Database(path, { readonly: true });
    db.run('PRAGMA busy_timeout = 5000');
    db.run('PRAGMA cache_size = -64000'); // 메인 연결(storage schema WAL_MODE_PRAGMAS)과 같은 64MB
  }
  return db;
}

type ReadMessage = { id: number; dbPath: string } & ({ get: string } | { statusAt: number } | { alertsAt: number });

self.onmessage = async (event: MessageEvent<ReadMessage | { type: 'close' }>) => {
  const m = event.data;
  if ('type' in m) {
    db?.close();
    process.exit(0); // Worker 안의 process.exit 는 이 Worker 만 끝낸다
  }
  try {
    const conn = open(m.dbPath);
    if ('statusAt' in m) {
      self.postMessage({ id: m.id, facts: readStatusDbFacts(conn, m.statusAt) });
      return;
    }
    if ('alertsAt' in m) {
      self.postMessage({ id: m.id, alerts: readAlertFacts(conn, m.alertsAt) });
      return;
    }
    const start = performance.now();
    const res = await runReadRoute(new Request(m.get), conn);
    const body = await res.arrayBuffer();
    self.postMessage({ id: m.id, status: res.status, body, ms: Math.round(performance.now() - start) }, [body]);
  } catch (err) {
    self.postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) });
  }
};

self.postMessage({ ready: true });
