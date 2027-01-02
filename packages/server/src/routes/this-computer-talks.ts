/**
 * GET /api/this-computer/talks?ids=a,b — 도는 대화의 이름표. 서버 안에서만 부른다(this-computer/measure.ts).
 * ids 가 없으면 기록으로 보아 아직 열린 대화를 준다 — 프로세스를 못 읽을 때다.
 *
 * 의존성: @spyglass/storage getRunningTalks, @spyglass/metrics detectCurrentContext(찬 정도)
 */
import { currentBasis, detectCurrentContext } from '@spyglass/metrics';
import type { ContextBasis } from '@spyglass/types';
import { getRunningTalks, type RunningTalkRow } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

export type NamedTalkRow = RunningTalkRow & { name: string | null; full: number | null; basis: ContextBasis | null };

export const thisComputerTalksRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/this-computer/talks' || method !== 'GET') return null;
  const ids = url.searchParams.get('ids')?.split(',').filter(Boolean);
  const data: NamedTalkRow[] = getRunningTalks(db, { now: Date.now(), ids }).map((t) => {
    const context = detectCurrentContext(db, t.sessionId);
    const known = context.latest_context_tokens > 0;
    return { ...t, name: firstHumanPrompt(db, t.sessionId)?.text ?? null, full: known ? context.latest_pct : null, basis: known ? currentBasis(context) : null };
  });
  return jsonResponse({ success: true, data });
};
