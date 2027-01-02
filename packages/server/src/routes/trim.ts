/**
 * /api/trim 라우트 — 「문서」의 보기 「다듬기」. 모양은 @spyglass/types trim.ts.
 *
 *   - GET  /api/trim                               → { success, data: Trim }. 아직 세는 것이 있으면 바깥에 status 'stale', retry_after_ms
 *   - POST /api/trim/excluded { key, on: boolean } → { success, data: { key, on } }. 목록에서 제외하거나 되돌린다
 *     400: JSON 아님, key 가 비었거나 KEY_MAX 를 넘거나 모르는 종류, on 이 참거짓이 아님
 *
 * 셈의 자리: 파일을 읽는 것은 문서 계산 Worker(trim/docs.ts), 기록은 조회 Worker(trim/records.ts), 열린 대화의 메모리는 ComputerMeter.
 * 메인은 묶고, 후보였던 것 가운데 달라진 줄만 적는다(trim_seen). 미리 세지 않아 켠 직후와 훅을 받는 길에는 더하는 일이 없다.
 * 사용자의 파일은 지우지도 고치지도 않는다.
 */
import type { Database } from 'bun:sqlite';
import { listTrimExcluded, listTrimSeen, logVerbose, saveTrimSeen, setTrimExcluded } from '@spyglass/storage';
import type { ThisComputer } from '@spyglass/types';
import { createWorkerMemo } from '../docs-health/worker-memo';
import { getDocsHealthState } from '../hit-rate/service';
import { foundIn, trimAnswer } from '../trim/answer';
import type { TrimDocs } from '../trim/docs';
import type { TrimRecords } from '../trim/records';
import { nextSeen } from '../trim/seen';
import { jsonResponse } from './_shared';
import { docsRange } from './docs-health';
import { meterOf, type ReadInside } from './this-computer';

/** 문서의 이름이 든다. */
const KEY_MAX = 300;
const KEY = /^(?:unused-doc|repeated-rule|unused-tool|slow-hook|long-talk|idle-talk):./;
/** 훅과 도구를 처음 모으는 동안 다시 읽을 간격. */
const FILLING_RETRY_MS = 3_000;

const memo = createWorkerMemo<TrimDocs>('trim', (d) => d.unread);
/** 시험이 셈을 새로 하게 할 때. */
export const clearTrimMemo = (): void => memo.clear();

/** 문서 건강의 셈이 끝나야 시작한다. value 가 null 이면 아직 없다. retry 가 0 이면 다시 읽지 않아도 된다. */
function docsPart(db: Database, now: number): { value: TrimDocs | null; retry: number } {
  const { range, key } = docsRange(now);
  const health = getDocsHealthState(db, key, range, now);
  if (health.status === 'failed') throw new Error(health.error);
  if (health.status === 'computing') return { value: null, retry: health.retryAfterMs };
  const { docs, ghost } = health.value;
  const state = memo.get(key, (runner) => runner.trimDocs?.({ docs, ghost }, now), now);
  if (state.status === 'failed') throw new Error(state.error);
  if (state.status === 'computing') return { value: null, retry: state.retryAfterMs };
  return { value: state.data, retry: state.status === 'stale' ? state.retryAfterMs : health.status === 'stale' ? health.retryAfterMs : 0 };
}

async function readTrim(db: Database, read: ReadInside): Promise<Response> {
  const now = Date.now();
  const docs = docsPart(db, now);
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
  const before = listTrimSeen(db);
  // 다 세지 않은 답으로는 없어졌다고 적지 않는다.
  const seen = docs.value && !docs.value.unread
    ? nextSeen(before, foundIn({ docs: docs.value, records, now }), { ...docs.value.fates, ...records.fates }, { now, startTokens: docs.value.start_tokens })
    : { rows: before, put: [], drop: [] };
  try {
    saveTrimSeen(db, seen);
  } catch (err) {
    logVerbose(`[trim] seen not saved: ${err instanceof Error ? err.message : String(err)}`);
  }
  const data = trimAnswer({ docs: docs.value, records, computer, excluded: listTrimExcluded(db), seen: seen.rows, now });
  const retry = docs.retry || (records.filling ? FILLING_RETRY_MS : 0);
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
