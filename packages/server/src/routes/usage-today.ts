/**
 * GET /api/usage/today — 오늘 사용량(비용 무게)과 평소 대비 (4.17 F05, ADR-002 결정 3)
 * GET /api/usage/top-sessions?from=&to=&limit=&project= — 기간 안 사용량 큰 세션 (5.2 4b-2, 컨펌 K3·B2)
 * GET /api/usage/top-asks?from=&to=&limit= — 기간 안 많이 쓴 부탁
 * GET /api/usage/long-talks — 길어진 대화
 * GET /api/usage/tool-calls?from=&to=&limit=&failed=1[&tool=] — 요청 기록
 * GET /api/usage/week — 지난주 사용량과 그 전주(주간 요약)
 *
 * 책임:
 *   메뉴 막대 ③ "오늘 평소의 1.3배" 와 홈 "오늘" 카드가 같은 숫자를 보이게, 오늘 사용량과 평소 대비를 한 번에 준다.
 *   홈 「비싼 세션」 은 기간 단추를 따르므로 따로 묻는다(오늘 고정인 top_sessions 와 같은 모양·같은 무게).
 *
 * /api/usage/today
 *   요청: ?project=<이름>(선택) — 그 프로젝트 세션의 호출만. 없으면 전체.
 *   응답: { success, data: { weight, tokens, typical_weight, ratio, days_of_history, as_of, day_start, days, top_sessions } }
 *   - weight         : 오늘 로컬 자정부터 지금까지 사용량(입력 1·출력 5·캐시 쓰기 1.25·캐시 읽기 0.1)
 *   - tokens         : 같은 범위의 원 토큰(4종 합) — 2차 글자
 *   - typical_weight : 지난 14일 중 쓴 날의 "같은 시각까지 누적" 중앙값 — 쓴 날 7일 미만이면 null
 *   - ratio          : weight / typical_weight(소수 둘째) — typical 이 null·0 이면 null(화면은 오늘 값만)
 *   - days           : 최근 14일 일별 [{ day_start, weight, tokens, sessions }](오늘 포함) — 홈 14일 막대
 *   - top_sessions   : 오늘 사용량 큰 세션 3개 [{ session_id, weight, tokens }]
 *   계산 규칙은 storage queries/request/token-usage.ts getUsageToday, 무게 계수는 domain/usage-weight.ts.
 *
 * /api/usage/top-sessions — /api/requests/top 과 같은 관례
 *   요청: from/to(ms, 둘 다 포함, 생략 = 전체 — 원본이 지워진 기간의 합계까지), limit(기본 3, 1~20 로 자름), project(선택)
 *   응답: { success, data: [{ session_id, weight, tokens, name, alias_no }](무게 큰 순. name 은 첫 부탁, 모르면 null), meta: { from, to, limit, project } }
 *   정리로 지워진 세션의 행에는 project_name·project_alias_no 가 더 온다.
 *   from/to 가 정수가 아니면 400. 계산은 storage getTopUsageSessions.
 *
 * /api/usage/top-asks — from 생략 = to 가 든 날의 자정(to 도 없으면 오늘), to 생략 = 지금. limit 기본 3, 1~20
 *   응답: { success, data: TopAsksResponse } (@spyglass/types top-asks.ts)
 *
 * /api/usage/long-talks — 요청: 인자 없음. 응답: { success, data: LongTalksResponse } (@spyglass/types long-talks.ts)
 *   길이는 세션 목록과 같은 함수(metrics detectCurrentContext)로 잰다. 압축을 마치고 다시 재기 전인 대화는 뺀다.
 *
 * /api/usage/tool-calls — from 은 꼭 준다(없으면 400). to 생략 = 지금, limit 기본 30, 1~100, failed=1 이면 실패한 것만. tool 은 failed=1 과 함께, 그 도구의 실패만
 *   응답: { success, data: ToolCallsResponse } (@spyglass/types tool-calls.ts)
 *
 * /api/usage/week
 *   요청: 인자 없음 — 지난주(월요일부터 일요일까지, types/week.ts)를 서버가 정한다.
 *   응답: { success, data: { from, to, prev_from, weight, tokens, cache_read_tokens, prev_weight, days, projects } }
 *   - days        : 하루 7개 — /api/usage/today days 와 같은 모양·같은 값. weight·tokens 는 이 7개의 합이다
 *   - prev_weight : 그 전주의 합. 그 전주를 첫날부터 기록하지 않았으면 null(화면은 비교하지 않는다)
 *   - projects    : 많이 쓴 프로젝트 3개 [{ project_name, project_alias_no, weight }]
 *   지난주 기록이 없으면 weight 0. 계산은 storage getUsageWeek.
 *
 * 의존성: @spyglass/storage getUsageToday·getTopUsageSessions·getTopAsks·handedFrom·getToolCalls·getFailedCallsOf·getUsageWeek·listSessionStates, @spyglass/metrics detectCurrentContext, domain/session-title.ts(대화 이름과 친 말)
 * 호출 흐름: api.ts → routes/read-routes.ts → usageTodayRouter
 */

import type { Database } from 'bun:sqlite';
import { currentBasis, detectCurrentContext } from '@spyglass/metrics';
import type { LongTalksResponse, TopAsk, TopAsksResponse } from '@spyglass/types';
import {
  getFailedCallsOf, getLastPromptPreviews, getToolCalls, getTopAsks, getTopUsageSessions, getUsageToday, getUsageWeek, handedFrom, listSessionStates, resolveProjectScope, turnOfPrompt, type TopAskRow,
} from '@spyglass/storage';
import { pickFirstHumanPrompt } from '../domain/session-title';
import { jsonResponse, parseListLimit, parseMsParam, type RouteHandler } from './_shared';
import { firstHumanPrompt } from './sessions';

/** top-sessions·top-asks 의 limit 기본값과 상한. */
const TOP_DEFAULT_LIMIT = 3;
const TOP_MAX_LIMIT = 20;
/** 이보다 오래 쓰지 않은 대화는 이어 쓸 것으로 보지 않는다. */
const LONG_TALK_WINDOW_MS = 24 * 60 * 60 * 1000;
const CALLS_DEFAULT_LIMIT = 30;
const CALLS_MAX_LIMIT = 100;

export const usageTodayRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET') return null;
  if (path === '/api/usage/today') {
    // ?project= — 프로젝트 범위(별칭 포함). 없으면 전체(메뉴 막대·홈).
    const scope = resolveProjectScope(db, url.searchParams.get('project'));
    return jsonResponse({ success: true, data: getUsageToday(db, Date.now(), scope) });
  }
  if (path === '/api/usage/week') {
    return jsonResponse({ success: true, data: getUsageWeek(db, Date.now()) });
  }
  if (path === '/api/usage/long-talks') return jsonResponse({ success: true, data: readLongTalks(db, Date.now()) });
  if (path === '/api/usage/tool-calls') {
    const from = parseMsParam(url.searchParams.get('from'));
    const to = parseMsParam(url.searchParams.get('to'));
    if (from == null || to === undefined) return jsonResponse({ success: false, error: 'from must be a ms epoch integer' }, 400);
    const page = parseListLimit(url, CALLS_DEFAULT_LIMIT, CALLS_MAX_LIMIT);
    if (page instanceof Response) return page;
    const failedOnly = url.searchParams.get('failed') === '1';
    const tool = url.searchParams.get('tool')?.trim() || null;
    if (tool && !failedOnly) return jsonResponse({ success: false, error: 'tool needs failed=1' }, 400);
    const range = { fromTs: from, toTs: to ?? Date.now(), limit: page.limit };
    return jsonResponse({ success: true, data: tool ? getFailedCallsOf(db, tool, range) : getToolCalls(db, { ...range, failedOnly }) });
  }
  if (path === '/api/usage/top-sessions' || path === '/api/usage/top-asks') {
    const from = parseMsParam(url.searchParams.get('from'));
    const to = parseMsParam(url.searchParams.get('to'));
    if (from === undefined || to === undefined) {
      return jsonResponse({ success: false, error: 'from/to must be ms epoch integers' }, 400);
    }
    const rawLimit = parseInt(url.searchParams.get('limit') || '', 10);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(TOP_MAX_LIMIT, Math.max(1, rawLimit))
      : TOP_DEFAULT_LIMIT;
    if (path === '/api/usage/top-asks') {
      const until = to ?? Date.now();
      return jsonResponse({ success: true, data: readTopAsks(db, { fromTs: from ?? new Date(until).setHours(0, 0, 0, 0), toTs: until }, limit) });
    }
    const range = { fromTs: from ?? undefined, toTs: to ?? undefined };
    const project = url.searchParams.get('project')?.trim() || null;
    const aliasNo = db.query('SELECT alias_no FROM sessions WHERE id = ?');
    const data = getTopUsageSessions(db, range, limit, resolveProjectScope(db, project)).map((s) => ({
      ...s, name: firstHumanPrompt(db, s.session_id)?.text ?? null, alias_no: (aliasNo.get(s.session_id) as { alias_no: number | null } | null)?.alias_no ?? null,
    }));
    return jsonResponse({ success: true, data, meta: { from, to, limit, project } });
  }
  return null;
};

function readTopAsks(db: Database, range: { fromTs: number; toTs: number }, limit: number): TopAsksResponse {
  const top = getTopAsks(db, range);
  const rows: TopAsk[] = [];
  let mine: TopAsk | null = null;
  for (const r of top.rows) {
    const full = rows.length >= limit;
    if (full && mine) break;
    if (full && r.worker) continue;
    const ask = pickFirstHumanPrompt(getLastPromptPreviews(db, r.sessionId, r.at).filter((p) => p.request_id === r.requestId))?.text ?? null;
    const isMine = !r.worker && ask !== null;
    if (full && !isMine) continue;
    const row = { ...r, name: firstHumanPrompt(db, r.sessionId)?.text ?? null, ask, from: isMine ? null : askBehind(db, r) };
    if (!full) rows.push(row);
    if (isMine) mine ??= row;
  }
  return { weight: top.weight, rows, mine };
}

/** 내가 치지 않은 일이 나온 내 부탁. 워커면 일을 맡긴 대화에서, 알림으로 이어진 일이면 같은 대화에서 그때까지 마지막으로 한 말이다. */
function askBehind(db: Database, { worker, sessionId, at }: TopAskRow): TopAsk['from'] {
  const by = worker ? handedFrom(db, { sessionId, at }) : { sessionId, at };
  if (!by) return null;
  const mine = pickFirstHumanPrompt(getLastPromptPreviews(db, by.sessionId, by.at));
  return mine && { sessionId: by.sessionId, turnId: turnOfPrompt(db, mine.request_id), ask: mine.text };
}

export function readLongTalks(db: Database, now: number): LongTalksResponse {
  const open = listSessionStates(db, { now, activeSince: now - LONG_TALK_WINDOW_MS }).filter((s) => s.state !== 'ended' && s.hubRole !== 'worker');
  return {
    rows: open.flatMap(({ id }) => {
      const c = detectCurrentContext(db, id);
      const basis = currentBasis(c);
      const name = firstHumanPrompt(db, id)?.text ?? null;
      return c.latest_pct > 0 && !c.awaiting_post_compact && basis && name !== null ? [{ sessionId: id, name, share: c.latest_pct, basis, stage: c.stage }] : [];
    }).sort((a, b) => b.share - a.share),
  };
}
