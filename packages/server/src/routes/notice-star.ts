/**
 * routes/notice-star.ts — POST /api/notice/star { did } : GitHub 별 카드의 기록(notice-star.ts)
 *
 *   did: open(오늘 화면을 열었다 → { due }) · show(지금 띄워도 되나 → { turn: 1 | 2 | null }) · later · star(저장소를 열었다)
 * 호출 흐름: api.ts → noticeStarRouter.
 */
import type { Database } from 'bun:sqlite';
import { closeStar, openStarDay, takeStarTurn } from '../notice-star';
import { getVersionCache } from '../version-checker';
import { jsonResponse } from './_shared';

export async function noticeStarRouter(req: Request, db: Database): Promise<Response | null> {
  if (req.method !== 'POST' || new URL(req.url).pathname !== '/api/notice/star') return null;
  const { did } = (await req.json().catch(() => null) ?? {}) as { did?: unknown };
  switch (did) {
    case 'open': return jsonResponse({ success: true, data: { due: openStarDay(db, getVersionCache().runningVersion) } });
    case 'show': return jsonResponse({ success: true, data: { turn: takeStarTurn(db) } });
    case 'later':
    case 'star': closeStar(db, did === 'star'); return jsonResponse({ success: true, data: {} });
    default: return jsonResponse({ success: false, error: 'did must be open, show, later or star' }, 400);
  }
}
