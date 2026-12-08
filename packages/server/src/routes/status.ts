/**
 * GET /api/status — spyglass 상태 한 번에: 정상·주의·문제와 항목별 상태(버전·훅·프록시·디스크·설정 파일).
 *
 * 책임: HTTP 경계와 짧은 캐시만. 입력 수집은 status/collect.ts, 판정은 status/evaluate.ts(doctor 와 공용, B7).
 *   대시보드 한 줄(D1)과 설정 한 장(C1)이 같은 응답을 쓴다. 문구는 주지 않고 reason 코드만 준다.
 *
 * 응답: { success, data: { overall, checkedAt, items: [{ id, level, reason, fix, detail }] } }
 *   확정 계약: claude-hub .claude/.tmp/extensions/spyglass-ux/status-api-contract.md
 *
 * 캐시: 10초 — 여러 화면이 진입·포커스·주기로 읽어도 settings.json·셸 프로필·DB 를 매번 다시 보지 않게.
 *
 * 의존성: ../status/collect, ../status/evaluate
 * 호출 흐름: api.ts (비동기 라우터) → statusRouter → collectStatusInputs → evaluateStatus
 */

import type { Database } from 'bun:sqlite';
import { jsonResponse } from './_shared';
import { collectStatusInputs } from '../status/collect';
import { evaluateStatus, type StatusReport } from '../status/evaluate';

const STATUS_CACHE_TTL_MS = 10_000;
let cached: { report: StatusReport; at: number } | null = null;

export async function statusRouter(req: Request, db: Database): Promise<Response | null> {
  const path = new URL(req.url).pathname;
  if (path !== '/api/status' || req.method !== 'GET') return null;
  const now = Date.now();
  if (!cached || now - cached.at >= STATUS_CACHE_TTL_MS) {
    cached = { report: evaluateStatus(await collectStatusInputs(db, now)), at: now };
  }
  return jsonResponse({ success: true, data: cached.report });
}

/** 테스트 전용 — 캐시 비우기. */
export function resetStatusCache(): void {
  cached = null;
}
