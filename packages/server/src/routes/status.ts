/**
 * GET /api/status — spyglass 상태 한 번에: 정상·주의·문제와 항목별 상태(버전·훅·프록시·디스크·설정 파일).
 *
 * 책임: HTTP 경계와 짧은 캐시만. 입력 수집은 status/collect.ts, 판정은 status/evaluate.ts(doctor 와 공용, B7).
 *   대시보드 한 줄(D1)과 설정 한 장(C1)이 같은 응답을 쓴다. 문구는 주지 않고 reason 코드만 준다.
 *
 * 응답: { success, data: { overall, checkedAt, items: [{ id, level, reason, fix, detail }], today: { sessions }, gap, alerts, diagnostics, firstScreenIndexes } }
 *   today.sessions: 로컬 자정 이후 활동한 세션 수 — 대시보드 "오늘" 과 같은 함수(status/db-facts 의 getSessionStats). 판정 항목이 아닌 메타 값.
 *     세지 못하면 null.
 *   gap: 서버가 꺼져 있어 수집하지 못한 최근 구간 { from, to }(unix ms) — 다시 켜진 지 24시간 안의 가장 최근 것(B3).
 *     없거나 읽지 못하면 null. 판정 항목이 아니라 overall 에 영향을 주지 않는다.
 *   alerts: 최근 15분의 알림(alerts/log.ts) — 데스크톱 앱이 처음 본 것을 OS 알림으로 띄운다. overall 에 영향을 주지 않는다.
 *   diagnostics: 수집기 자기 진단(4.17 F11) [api-errors, limit-headers, (이어서 실패했을 때만) cleanup] — items 와 같은 모양, 설정 진단 칸에만 보인다.
 *     overall 에 영향을 주지 않는다(status/diagnostics.ts).
 *   firstScreenIndexes: 첫 화면의 색인 { made, of, left } — 선 수, 모두의 수, 다 서지 않은 까닭(memory·disk·busy·error, 만드는 중이면 null).
 *     화면에는 보이지 않는다. 읽지 못하면 null.
 *   확정 계약: claude-hub .claude/.tmp/extensions/spyglass-ux/status-api-contract.md
 *
 * 캐시: 10초 — 여러 화면이 진입·포커스·주기로 읽어도 settings.json·셸 프로필·DB 를 매번 다시 보지 않게.
 *   판정 중(collectStatusInputs await)에 겹쳐 들어온 일반 읽기는 그 판정 하나를 기다린다(5.2 성능 — 첫 진입 status 3건이
 *   저마다 판정하던 것). 캐시는 끝난 판정만 채우므로 진행 중 약속(pending)을 따로 둔다.
 *   `?fresh=1`(설정 화면 [다시 확인])은 캐시를 건너뛰고 새로 판정한다 — 사용자가 파일을 직접 고친 뒤 바로 확인한다.
 *   설정을 바꾸는 요청(routes/settings.ts 훅·프록시 설치·되돌리기 등)은 성공하면 invalidateStatusCache 로 비운다.
 *
 * 의존성: ../status/collect, ../status/evaluate, ../status/diagnostics, ../status/db-facts
 * 호출 흐름: api.ts (비동기 라우터) → statusRouter → collectStatusInputs → evaluateStatus
 */

import type { Database } from 'bun:sqlite';
import { jsonResponse } from './_shared';
import { collectStatusInputs } from '../status/collect';
import { NO_DB_FACTS, readStatusDbFacts, type StatusDbFacts } from '../status/db-facts';
import { evaluateDiagnostics, type DiagnosticItem } from '../status/diagnostics';
import { evaluateStatus, type StatusReport } from '../status/evaluate';
import { recentAlerts, type AlertView } from '../alerts/log';
import { recentCollectionGap, type CollectionGap } from '../runtime/collection-gap';
import { GRACE_MS, getReadRunner } from '../runtime/read-runner';

const STATUS_CACHE_TTL_MS = 10_000;
/** 다시 판정하는 것이 GRACE_MS 를 넘기면 이 안의 직전 판정을 준다(checkedAt 이 언제 것인지 말한다). */
const STATUS_STALE_MAX_MS = 60_000;
type StatusResponseData = StatusReport & { today: { sessions: number | null }; gap: CollectionGap | null; alerts: AlertView[]; diagnostics: DiagnosticItem[]; firstScreenIndexes: StatusDbFacts['firstScreenIndexes'] };
let cached: { data: StatusResponseData; at: number } | null = null;
/** 진행 중 일반 판정 — 겹친 읽기가 나눠 기다린다. fresh 판정은 여기에 걸지 않는다(누른 뒤 상태를 새로 봐야 한다). */
let pending: Promise<StatusResponseData> | null = null;
/** invalidateStatusCache 때 올린다 — 그 전에 시작한 판정이 끝나도 캐시를 채우지 않게. */
let generation = 0;

export async function statusRouter(req: Request, db: Database): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname !== '/api/status' || req.method !== 'GET') return null;
  const now = Date.now();
  if (url.searchParams.get('fresh') === '1') {
    return jsonResponse({ success: true, data: await judge(db, now) });
  }
  if (cached && now - cached.at < STATUS_CACHE_TTL_MS) return jsonResponse({ success: true, data: cached.data });
  if (!pending) {
    const mine = judge(db, now);
    pending = mine;
    // 실패도 비워야 다음 읽기가 다시 판정한다(실패를 붙잡아 두지 않는다).
    void mine.then(() => undefined, () => undefined).finally(() => {
      if (pending === mine) pending = null;
    });
  }
  const old = cached && now - cached.at <= STATUS_STALE_MAX_MS && new Date(now).toDateString() === new Date(cached.at).toDateString() ? cached.data : null;
  const data = old ? await Promise.race([pending, Bun.sleep(GRACE_MS).then(() => old)]) : await pending;
  return jsonResponse({ success: true, data });
}

/** 판정 한 번 — 끝났을 때 그 사이 캐시를 비우지 않았으면 캐시를 채운다. */
async function judge(db: Database, now: number): Promise<StatusResponseData> {
  const gen = generation;
  const facts = await readFacts(db, now);
  const report = evaluateStatus(await collectStatusInputs(db, now, facts));
  const data: StatusResponseData = {
    ...report,
    today: { sessions: facts.todaySessions },
    gap: findRecentGap(db, now),
    alerts: findRecentAlerts(db, now),
    diagnostics: evaluateDiagnostics(facts.diagnostics, facts.cleanupFailures),
    firstScreenIndexes: facts.firstScreenIndexes,
  };
  if (gen === generation) cached = { data, at: now };
  return data;
}

let lastFacts: StatusDbFacts = NO_DB_FACTS;
/** DB 값 — 서버에서는 Worker 가 읽는다. Worker 가 죽어 읽지 못하면 직전 값으로 판정한다(수신이 끊긴 것처럼 보이지 않게). */
async function readFacts(db: Database, now: number): Promise<StatusDbFacts> {
  const reader = getReadRunner();
  if (!reader) return readStatusDbFacts(db, now);
  try {
    lastFacts = await reader.statusFacts(now);
  } catch (e) {
    console.warn('[Server] status facts unreadable:', e instanceof Error ? e.message : e);
  }
  return lastFacts;
}

/** 최근 수집 공백. 읽지 못하면 null — 상태 응답 전체를 막지 않는다. */
function findRecentGap(db: Database, now: number): CollectionGap | null {
  try {
    return recentCollectionGap(db, now);
  } catch {
    return null;
  }
}

/** 최근 알림. 읽지 못하면 빈 목록 — 상태 응답 전체를 막지 않는다. */
function findRecentAlerts(db: Database, now: number): AlertView[] {
  try {
    return recentAlerts(db, now);
  } catch {
    return [];
  }
}

/** 캐시 비우기 — 설정을 바꾼 직후 다음 읽기가 새로 판정하게(routes/settings.ts). 테스트도 쓴다. */
export function invalidateStatusCache(): void {
  cached = null;
  pending = null;
  generation++;
}
