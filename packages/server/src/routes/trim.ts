/**
 * /api/trim 라우트 — 「문서」의 보기 「다듬기」. 모양은 @spyglass/types trim.ts.
 *
 *   - GET  /api/trim                               → { success, data: Trim }. 아직 세는 것이 있으면 바깥에 status 'stale', retry_after_ms
 *   - POST /api/trim/excluded { key, on: boolean } → { success, data: { key, on } }. 목록에서 제외하거나 되돌린다
 *     400: JSON 아님, key 가 비었거나 KEY_MAX 를 넘거나 모르는 종류, on 이 참거짓이 아님
 *
 * 셈의 자리: 파일을 읽는 것은 문서 계산 Worker(trim/docs.ts. 오래 걸리는 것은 「문서」의 셈이 새로 나왔을 때만, 후보였던 파일이 지금 있나는 읽을 때마다), 기록은 조회 Worker(trim/records.ts), 열린 대화의 메모리는 ComputerMeter.
 * 메인은 묶고, 후보였던 것 가운데 달라진 줄만 적는다(trim_seen). 미리 세지 않아 켠 직후와 훅을 받는 길에는 더하는 일이 없다.
 * 사용자의 파일은 지우지도 고치지도 않는다.
 */
import type { Database } from 'bun:sqlite';
import { listTrimExcluded, listTrimSeen, logVerbose, saveTrimSeen, setTrimExcluded } from '@spyglass/storage';
import type { ThisComputer } from '@spyglass/types';
import { createWorkerMemo } from '../docs-health/worker-memo';
import { DOCS_HEALTH_CACHE_TTL_MS, getDocsHealthState } from '../hit-rate/service';
import { asFound, foundIn, trimAnswer } from '../trim/answer';
import { placesByKey, type TrimDocs } from '../trim/docs';
import type { TrimRecords } from '../trim/records';
import { docsNow, nextSeen, type Fate } from '../trim/seen';
import { jsonResponse } from './_shared';
import { docsRange } from './docs-health';
import { closedSince } from '../this-computer/closed-talks';
import { meterOf, runningTalks, type ReadInside } from './this-computer';

/** 문서의 이름이 든다. */
const KEY_MAX = 300;
const KEY = /^(?:unused-doc|repeated-rule|unused-tool|slow-hook|long-talk|idle-talk):./;
/** 훅과 도구를 처음 모으는 동안 다시 읽을 간격. */
const FILLING_RETRY_MS = 3_000;

const memo = createWorkerMemo<TrimDocs>('trim', (d) => d.unread, DOCS_HEALTH_CACHE_TTL_MS);
const fatesMemo = createWorkerMemo<Record<string, Fate>>('trim-fates', () => false);
/** 시험이 셈을 새로 하게 할 때. */
export const clearTrimMemo = (): void => { memo.clear(); fatesMemo.clear(); };

/** 문서 건강의 셈이 끝나야 시작한다. value 가 null 이면 아직 없다. retry 가 0 이면 다시 읽지 않아도 된다. */
function docsPart(db: Database, now: number): { value: ReturnType<typeof docsNow> | null; retry: number } {
  const { range, key } = docsRange(now);
  const health = getDocsHealthState(db, key, range, now);
  if (health.status === 'failed') throw new Error(health.error);
  if (health.status === 'computing') return { value: null, retry: health.retryAfterMs };
  const { docs, ghost } = health.value;
  const state = memo.get(key, (runner) => runner.trimDocs?.({ docs, ghost }, now), now, health.value);
  if (state.status === 'failed') throw new Error(state.error);
  if (state.status === 'computing') return { value: null, retry: state.retryAfterMs };
  const fates = fatesMemo.get(key, (runner) => {
    const found = [...state.data.unused, ...state.data.repeated].map(asFound);
    return runner.trimFates?.({ found, places: placesByKey(docs, new Set([...found, ...listTrimSeen(db)].map((f) => f.key))) }, now);
  }, now);
  if (fates.status === 'failed') throw new Error(fates.error);
  if (fates.status === 'computing') return { value: null, retry: fates.retryAfterMs };
  const waits = [state, fates, health].flatMap((s) => (s.status === 'stale' ? [s.retryAfterMs] : []));
  return { value: docsNow(state.data, fates.data), retry: waits.length === 0 ? 0 : Math.min(...waits) };
}

async function readTrim(db: Database, read: ReadInside): Promise<Response> {
  const now = Date.now();
  const { value, retry: docsRetry } = docsPart(db, now);
  const docs = value?.docs ?? null;
  const [records, computer] = await Promise.all([
    read(new URL('http://x/api/trim/records')).then(async (res) => {
      if (!res.ok) throw new Error(`trim/records ${res.status}`);
      return ((await res.json()) as { data: TrimRecords }).data;
    }),
    // 이 컴퓨터를 재지 못해도 나머지는 보인다.
    meterOf(db, read).measure().catch((err: unknown): ThisComputer | null => {
      logVerbose(`[trim] computer not measured: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }),
  ]);
  const long = records.long.map((t) => t.id).filter((id) => !computer?.talks.some((t) => t.sessionId === id));
  const closed = closedSince(long, long.length > 0 ? await runningTalks(db) : null, computer);
  const before = listTrimSeen(db);
  // 다 세지 않은 답으로는 없어졌다고 적지 않는다.
  const seen = docs && !docs.unread
    ? nextSeen(before, foundIn({ docs, records, now }), { ...value!.fates, ...records.fates }, { now, startTokens: docs.start_tokens })
    : { rows: before, put: [], drop: [] };
  try {
    saveTrimSeen(db, seen);
  } catch (err) {
    logVerbose(`[trim] seen not saved: ${err instanceof Error ? err.message : String(err)}`);
  }
  const data = trimAnswer({ docs, records, computer, closed, excluded: listTrimExcluded(db), seen: seen.rows, now });
  const retry = docsRetry || (records.filling ? FILLING_RETRY_MS : 0);
  return jsonResponse({ success: true, ...(retry > 0 ? { status: 'stale', retry_after_ms: retry } : {}), data });
}

export async function trimRouter(req: Request, db: Database, read: ReadInside): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  if (pathname === '/api/trim' && req.method === 'GET') {
    try {
      return await readTrim(db, read);
    } catch (err) {
      return jsonResponse({ success: false, error: err instanceof Error ? err.message : String(err) }, 503);
    }
  }
  if (pathname !== '/api/trim/excluded' || req.method !== 'POST') return null;
  const { key, on } = ((await req.json().catch(() => null)) ?? {}) as { key?: unknown; on?: unknown };
  if (typeof key !== 'string' || key.length > KEY_MAX || !KEY.test(key) || typeof on !== 'boolean') {
    return jsonResponse({ success: false, error: `key must be the key of a trim item (up to ${KEY_MAX} characters) and on a boolean` }, 400);
  }
  setTrimExcluded(db, key, on, Date.now());
  return jsonResponse({ success: true, data: { key, on } });
}
