/**
 * /api/now/away 라우트 — 「지금」 화면의 줄을 치우고 되돌린다.
 *
 *   POST   /api/now/away { key, kind }   → { success, data: { at } }. 다시 치우면 때만 바뀐다.
 *   DELETE /api/now/away?key=&kind=      → { success, data: { deleted } }. 치운 적이 없어도 200.
 *   400: JSON 아님, key 가 비었거나 200자를 넘음, 모르는 kind.
 *
 * DB 에 쓰므로 조회 Worker 가 아니라 api.ts 가 부른다.
 * 의존성: @spyglass/storage putAway·bringBack
 */
import type { Database } from 'bun:sqlite';
import type { NowAwayKind } from '@spyglass/types';
import { AWAY_KINDS, bringBack, putAway } from '@spyglass/storage';
import { jsonResponse } from './_shared';

const KEY_MAX = 200;

const isKey = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= KEY_MAX;
const isKind = (v: unknown): v is NowAwayKind => AWAY_KINDS.includes(v as NowAwayKind);

export async function nowAwayRouter(req: Request, db: Database): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname !== '/api/now/away' || (req.method !== 'POST' && req.method !== 'DELETE')) return null;

  const asked = req.method === 'DELETE' ? Object.fromEntries(url.searchParams) : await req.json().catch(() => null) as unknown;
  const { key, kind } = (asked && typeof asked === 'object' ? asked : {}) as { key?: unknown; kind?: unknown };
  if (!isKey(key) || !isKind(kind)) {
    return jsonResponse({ success: false, error: `key must be 1-${KEY_MAX} characters and kind one of ${AWAY_KINDS.join(', ')}` }, 400);
  }
  if (req.method === 'DELETE') return jsonResponse({ success: true, data: { deleted: bringBack(db, kind, key) } });
  const at = Date.now();
  putAway(db, { kind, key, at });
  return jsonResponse({ success: true, data: { at } });
}
