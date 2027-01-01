/**
 * /api/again 의 쓰는 쪽 — 복사한 것을 적고, 금을 긋고 되돌린다. 모양과 뜻은 @spyglass/types again.ts.
 *
 *   POST   /api/again/copied  { id, line }      → { success, data: { at } }
 *   POST   /api/again/door    { id, doc, day }  → { success, data: { at } }
 *   DELETE /api/again/door?id=                  → { success, data: { deleted } }
 *   POST   /api/again/not-doc { id, doc }       → { success, data: { changed } }. changed 면 물을 문서가 또 있다
 *   POST   /api/again/look                      → { success, data: { changed } }
 *   GET    /api/again/docs?id=                  → { success, data: AgainDocChoice[] }
 *   400: 꼴이 틀림, 그 「또」의 문서가 아님. 404: 세어 둔 적이 없는 번호.
 *
 * DB 에 쓰거나 문서 파일을 읽으므로 조회 Worker 가 아니라 api.ts 가 부른다.
 */
import type { Database } from 'bun:sqlite';
import { copied, docChoices, notDoc, pickDoc, undoDoor } from '../again/door';
import { lookAndTell, lookSoon } from '../again/watch';
import { jsonResponse } from './_shared';

const TEXT_MAX = 1_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= TEXT_MAX;
const ok = (data: unknown): Response => jsonResponse({ success: true, data });
const bad = (error: string, status = 400): Response => jsonResponse({ success: false, error }, status);

/** 그날 한낮. 오늘이면 지금보다 늦지 않게. 날이 아니거나 아직 안 온 날이면 null. */
function timeOf(day: unknown, now: number): number | null {
  if (typeof day !== 'string' || !DAY.test(day)) return null;
  const noon = new Date(`${day}T12:00:00`);
  const midnight = new Date(`${day}T00:00:00`).getTime();
  return Number.isNaN(midnight) || noon.getDate() !== Number(day.slice(8)) || midnight > now ? null : Math.min(noon.getTime(), now);
}

export async function againDoorRouter(req: Request, db: Database): Promise<Response | null> {
  const url = new URL(req.url);
  const what = /^\/api\/again\/(copied|door|not-doc|look|docs)$/.exec(url.pathname)?.[1];
  const call = `${req.method} ${what}`;
  if (!what || !['POST copied', 'POST door', 'DELETE door', 'POST not-doc', 'POST look', 'GET docs'].includes(call)) return null;
  if (call === 'POST look') return ok({ changed: await lookAndTell(db) });

  const asked = req.method === 'POST' ? await req.json().catch(() => null) as unknown : Object.fromEntries(url.searchParams);
  const { id, line, doc, day } = (asked && typeof asked === 'object' ? asked : {}) as Record<string, unknown>;
  if (!isText(id)) return bad('id is required');
  const now = Date.now();

  if (call === 'GET docs') {
    const docs = await docChoices(db, id);
    return docs ? ok(docs) : bad('Not found', 404);
  }
  if (call === 'DELETE door') return ok({ deleted: await undoDoor(db, id) });
  if (call === 'POST copied') {
    if (line !== null && !isText(line)) return bad(`line must be null or 1-${TEXT_MAX} characters`);
    if (!await copied(db, id, line, now)) return bad('Not found', 404);
    lookSoon();
    return ok({ at: now });
  }
  if (!isText(doc)) return bad('doc is required');
  if (call === 'POST not-doc') {
    return await notDoc(db, id, doc) ? ok({ changed: await lookAndTell(db) }) : bad('doc is not the one being asked about');
  }
  const at = timeOf(day, now);
  if (at === null) return bad('day must be YYYY-MM-DD and not in the future');
  return pickDoc(db, id, doc, at, now) ? ok({ at }) : bad('doc is not one of the documents for this id');
}
