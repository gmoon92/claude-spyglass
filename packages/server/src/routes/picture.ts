/**
 * /api/picture — 그림이 읽는 값. 모양은 @spyglass/types picture.ts.
 *
 *   - GET /api/picture/day?range=day|week|month[&project=]  → { success, data: DayPicture }. range 를 빼면 day, 다른 값이면 400.
 *   - GET /api/picture/rewind[?project=]  → { success, data: DayRewindAnswer }. 하루 그림과 그것을 되감을 5분 칸.
 *     하루(day, rewind)의 끝난 요청을 아직 다 세지 못했으면 status:'stale'·retry_after_ms 를 붙인다. 나머지는 답한 뒤에 센다(runtime/read-worker.ts).
 *   - GET /api/picture/asks?from=&to=[&project=][&talk=][&who=mine|workers]  → { success, data: DayAsks }. from 은 꼭 있어야 하고 to 를 빼면 지금까지다.
 *   - GET /api/picture/ask?id=  → { success, data: AskWhy }. 모르는 부탁이면 404.
 *   - GET /api/picture/talk?id=  → { success, data: TalkShape }. 모르는 대화면 404.
 *   - GET /api/picture/talk-mini?ids=a,b  → { success, data: TalkMinis }. 하나도 없거나 100개를 넘으면 400.
 *   - GET /api/picture/docs  → { success, data: DocDays }. 30일.
 *
 * 의존성: @spyglass/storage getDayHours·getDayDays·getDayRewind·getDayAsks·getAskWhy·getTalkShape·getTalkMinis·getDocDays, routes/sessions.ts firstHumanPrompt(대화 이름)
 * 호출 흐름: api.ts → routes/read-routes.ts → pictureRouter
 */
import type { Database } from 'bun:sqlite';
import type { DayAsks, DayHours, DayPicture, DayRewindAnswer, TalkMinis } from '@spyglass/types';
import { getAskWhy, getDayAsks, getDayDays, getDayHours, getDayRewind, getDocDays, getLastPromptPreviews, getTalkMinis, getTalkShape, isDayDoneLeft, namedTalks, resolveProjectScope } from '@spyglass/storage';
import { pickFirstHumanPrompt } from '../domain/session-title';
import { jsonResponse, parseMsParam, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

const MINIS_MAX = 100;
/** 늦게 세는 것은 대개 이 안에 끝난다. 덜 끝났으면 화면이 간격을 늘려 가며 다시 묻는다. */
const COUNT_AGAIN_MS = 2_000;
const bad = (error: string, status = 400): Response => jsonResponse({ success: false, error }, status);

export const pictureRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET' || !path.startsWith('/api/picture/')) return null;
  const q = url.searchParams;
  if (path === '/api/picture/day') {
    const range = q.get('range') ?? 'day';
    if (range !== 'day' && range !== 'week' && range !== 'month') return bad('range must be day, week or month');
    const data = readDay(db, Date.now(), range, q.get('project'));
    return jsonResponse({ success: true, ...(range === 'day' && countingStill(db)), data });
  }
  if (path === '/api/picture/rewind') {
    const now = Date.now();
    const project = q.get('project');
    const day = readDay(db, now, 'day', project) as DayHours;
    return jsonResponse({ success: true, ...countingStill(db), data: { ...getDayRewind(db, { now, talks: day.talks, project: resolveProjectScope(db, project) }), day } satisfies DayRewindAnswer });
  }
  if (path === '/api/picture/asks') {
    const [from, to, who] = [parseMsParam(q.get('from')), parseMsParam(q.get('to')), q.get('who') || null];
    if (from == null || to === undefined) return bad('from/to must be ms epoch integers');
    if (who !== null && who !== 'mine' && who !== 'workers') return bad('who must be mine or workers');
    return jsonResponse({ success: true, data: readAsks(db, { fromTs: from, toTs: to ?? Date.now(), scope: resolveProjectScope(db, q.get('project')), talkId: q.get('talk'), who }) });
  }
  if (path === '/api/picture/ask') {
    const why = getAskWhy(db, q.get('id') ?? '');
    return why ? jsonResponse({ success: true, data: why }) : bad('ask not found', 404);
  }
  if (path === '/api/picture/talk') {
    const shape = getTalkShape(db, q.get('id') ?? '', Date.now());
    return shape ? jsonResponse({ success: true, data: shape }) : bad('talk not found', 404);
  }
  if (path === '/api/picture/docs') return jsonResponse({ success: true, data: getDocDays(db, Date.now()) });
  if (path === '/api/picture/talk-mini') {
    const ids = [...new Set((q.get('ids') ?? '').split(',').filter(Boolean))];
    if (ids.length === 0 || ids.length > MINIS_MAX) return bad(`ids must be 1 to ${MINIS_MAX} talks`);
    return jsonResponse({ success: true, data: { talks: getTalkMinis(db, ids) } satisfies TalkMinis });
  }
  return null;
};

/** 방금 읽은 하루에 아직 세지 못한 것이 남았으면 응답 바깥에 붙일 칸. */
const countingStill = (db: Database) => (isDayDoneLeft(db) ? { status: 'stale' as const, retry_after_ms: COUNT_AGAIN_MS } : {});

function readAsks(db: Database, filter: Parameters<typeof getDayAsks>[1]): DayAsks {
  const asks = getDayAsks(db, filter);
  const names = new Map([...new Set(asks.rows.map((r) => r.sessionId))].map((id) => [id, firstHumanPrompt(db, id)?.text ?? null]));
  const askOf = (sessionId: string, at: number, requestId: string): string | null =>
    pickFirstHumanPrompt(getLastPromptPreviews(db, sessionId, at).filter((p) => p.request_id === requestId))?.text ?? null;
  return {
    ...asks,
    rows: asks.rows.map((r) => ({ ...r, name: names.get(r.sessionId)!, ask: r.requestId === null ? null : askOf(r.sessionId, r.at, r.requestId) })),
  };
}

function readDay(db: Database, now: number, range: DayPicture['range'], project: string | null): DayPicture {
  const scope = resolveProjectScope(db, project);
  const picture = range === 'day' ? getDayHours(db, now, scope) : getDayDays(db, now, range, scope);
  const names = Object.fromEntries(namedTalks(picture.talks, picture.marks).map((id) => [id, firstHumanPrompt(db, id)?.text ?? null]));
  return { ...picture, names };
}
