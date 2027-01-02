/**
 * /api/this-computer 라우트 — 패널 「이 컴퓨터」(T23). 모양은 @spyglass/types this-computer.ts.
 *
 *   - GET /api/this-computer              → 지금의 값과 지난 한 시간
 *   - GET /api/this-computer/pid?id=<대화> → 그 대화의 프로세스 번호. 앱이 그 대화가 도는 터미널을 찾는 데 쓴다
 *
 * 지나온 값과 지난번 읽은 것이 메모리에 있어 메인 스레드에 둔다. 기록은 조회 Worker 가 읽는다(routes/this-computer-talks.ts).
 */
import type { Database } from 'bun:sqlite';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getClaudeHomes } from '@spyglass/storage';
import { ComputerMeter } from '../this-computer/measure';
import { aliveTalks, readProcesses } from '../this-computer/processes';
import { readRunningTalks, type RunningTalk } from '../this-computer/running-talks';
import { jsonResponse } from './_shared';
import type { NamedTalkRow } from './this-computer-talks';

/** 다른 라우트를 서버 안에서 읽는다. */
export type ReadInside = (url: URL) => Promise<Response>;

const HOMES_KEPT_MS = 60_000;

const meters = new WeakMap<Database, ComputerMeter>();
const homes = new WeakMap<Database, { at: number; found: string[] }>();

export function runningTalks(db: Database): Promise<RunningTalk[] | null> {
  const now = Date.now();
  let held = homes.get(db);
  if (!held || now - held.at > HOMES_KEPT_MS) {
    held = { at: now, found: [...new Set([process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), ...getClaudeHomes(db)])] };
    homes.set(db, held);
  }
  return readRunningTalks(held.found);
}

export function meterOf(db: Database, read: ReadInside): ComputerMeter {
  let meter = meters.get(db);
  if (!meter) {
    meter = new ComputerMeter({
      talks: () => runningTalks(db),
      processes: readProcesses,
      names: async (ids) => {
        if (ids?.length === 0) return [];
        const res = await read(new URL(`http://x/api/this-computer/talks${ids ? `?ids=${ids.map(encodeURIComponent).join(',')}` : ''}`));
        if (!res.ok) throw new Error(`this-computer/talks ${res.status}`);
        return ((await res.json()) as { data: NamedTalkRow[] }).data;
      },
    });
    meters.set(db, meter);
  }
  return meter;
}

export async function thisComputerRouter(req: Request, db: Database, read: ReadInside): Promise<Response | null> {
  const { pathname, searchParams } = new URL(req.url);
  if (req.method !== 'GET') return null;
  if (pathname === '/api/this-computer') {
    try {
      return jsonResponse({ success: true, data: await meterOf(db, read).measure() });
    } catch (err) {
      return jsonResponse({ success: false, error: err instanceof Error ? err.message : String(err) }, 503);
    }
  }
  if (pathname !== '/api/this-computer/pid') return null;
  const id = searchParams.get('id');
  if (!id) return jsonResponse({ success: false, error: 'id is required' }, 400);
  const [talks, reading] = [await runningTalks(db), await readProcesses()];
  const pids = new Set(talks && reading ? aliveTalks(talks.filter((t) => t.sessionId === id), reading.processes).map((t) => t.pid) : []);
  // 창 둘에서 열린 대화는 어느 쪽인지 모른다.
  return jsonResponse({ success: true, data: { pid: pids.size === 1 ? [...pids][0] : null } });
}
