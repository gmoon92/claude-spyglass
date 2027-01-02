/**
 * runtime/read-worker.ts — 화면 조회(GET)를 메인 스레드 밖에서 돌리는 Worker (5.3.2)
 *
 * 왜 있나: bun:sqlite 는 동기라 조회 하나가 디스크를 기다리는 동안 서버 전체(훅·프록시·화면 파일·/health)가 멈췄다.
 *   운영에서 대시보드 조회 하나가 10초를 넘겼고, 같은 때 92KB 화면 파일이 7.4초 걸렸다.
 *
 * 규약(runtime/read-runner.ts 와 짝): 다 불러오면 보냄 { ready: true }
 *   받음 { id, dbPath, cacheKb, get } → 보냄 { id, status, body, ms } — 라우트가 만든 응답 그대로와 걸린 시간.
 *     movesTurnTable 을 받았으면 turnTable 을 함께 보낸다
 *   받음 { id, dbPath, statusAt } → 보냄 { id, facts }
 *   받음 { id, dbPath, alertsAt } → 보냄 { id, alerts }
 *   던지면 보냄 { id, error }. 「또」(/api/again)만은 DB 파일이 잠깐 안 열린 것이면 202 computing 을 보낸다
 *   받음 { type: 'turn-table', dbPath, turnTable } → 답하지 않는다. 다른 Worker 가 준 판 번호 표를 이어받는다
 *   받음 { type: 'close' } → DB 를 닫고 끝난다
 *   하루 그림을 답한 뒤에는 그 답이 미룬 셈(fillDayDone)을 조금씩 한다. 그 사이에 온 물음이 먼저다
 *
 * 의존성: routes/read-routes(메인과 같은 라우트 함수), status/db-facts, alerts/facts. api.ts 를 부르지 않는다 — 서버 전체(그래프 네이티브 모듈 포함)가 딸려 온다.
 */
import { Database } from 'bun:sqlite';
import { putTurnTable, takeTurnTable, type TurnTable } from '../domain/turn-versions';
import { runReadRoute } from '../routes/read-routes';
import { readStatusDbFacts } from '../status/db-facts';
import { readAlertFacts } from '../alerts/facts';
import { fillDayDone, isFileDenied } from '@spyglass/storage';
import { jsonResponse } from '../routes/_shared';

declare const self: Worker;

let db: Database | null = null;

/** movesTurnTable: 답을 만들며 생긴 판 번호 표를 답과 함께 내보낸다. */
export interface WorkerSetup { cacheKb: number; movesTurnTable?: boolean }
type Opening = { dbPath: string } & WorkerSetup;

function open({ dbPath, cacheKb }: Opening): Database {
  if (!db) {
    db = new Database(dbPath, { readonly: true });
    db.run('PRAGMA busy_timeout = 5000');
    db.run(`PRAGMA cache_size = -${cacheKb}`);
  }
  return db;
}

/** 「또」는 켠 뒤 채우는 동안의 답이 있다. macOS 가 DB 파일을 잠깐 못 열게 하는 것도 그 답으로 준다 — 「못 읽음」이면 사람이 고칠 것이 있는 줄 안다. */
const AGAIN_RETRY_MS = 1_500;
async function readOrFilling(url: string, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (!isFileDenied(err) || !/^\/api\/again(\/|$)/.test(new URL(url).pathname)) throw err;
    return jsonResponse({ success: true, status: 'computing', retry_after_ms: AGAIN_RETRY_MS }, 202);
  }
}

/** 첫 화면의 다른 조회가 디스크를 먼저 쓰게 조금 기다린다. 그다음은 한 번에 조금씩, 물음이 끼어들 틈을 둔다. */
const FILL_AFTER_MS = 1_000;
const FILL_GAP_MS = 50;
let filling: ReturnType<typeof setTimeout> | null = null;
function fillLater(waitMs = FILL_AFTER_MS): void {
  filling ??= setTimeout(() => {
    filling = null;
    try {
      if (db && fillDayDone(db)) fillLater(FILL_GAP_MS);
    } catch (err) { // 못 센 것은 다음 물음이 다시 남긴다
      console.warn(`[Server] could not finish the day picture: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, waitMs);
}

type ReadMessage = { id: number } & Opening & ({ get: string } | { statusAt: number } | { alertsAt: number });

self.onmessage = async (event: MessageEvent<ReadMessage | { type: 'close' } | ({ type: 'turn-table'; turnTable: TurnTable } & Opening)>) => {
  const m = event.data;
  if ('type' in m) {
    if (m.type === 'turn-table') {
      putTurnTable(open(m), m.turnTable);
      return;
    }
    db?.close();
    process.exit(0); // Worker 안의 process.exit 는 이 Worker 만 끝낸다
  }
  try {
    if ('statusAt' in m) {
      self.postMessage({ id: m.id, facts: readStatusDbFacts(open(m), m.statusAt) });
      return;
    }
    if ('alertsAt' in m) {
      self.postMessage({ id: m.id, alerts: readAlertFacts(open(m), m.alertsAt) });
      return;
    }
    const start = performance.now();
    const res = await readOrFilling(m.get, () => runReadRoute(new Request(m.get), open(m)));
    const body = await res.arrayBuffer();
    self.postMessage({ id: m.id, status: res.status, body, ms: Math.round(performance.now() - start), turnTable: m.movesTurnTable ? takeTurnTable(open(m)) : undefined }, [body]);
    if (new URL(m.get).pathname.startsWith('/api/picture/')) fillLater();
  } catch (err) {
    self.postMessage({ id: m.id, error: err instanceof Error ? err.message : String(err) });
  }
};

self.postMessage({ ready: true });
