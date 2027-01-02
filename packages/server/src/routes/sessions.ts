/**
 * /api/sessions/* 라우트 — 세션 도메인.
 *
 * @description
 *   srp-redesign Phase 2: api.ts(406줄) 분해 결과.
 *   변경 이유: "세션 조회·세션별 자식 데이터 제공 정책 변경".
 *
 *   포함 라우트 (11개):
 *   - GET /api/sessions  (meta.total = 기간 안 모든 세션 수, meta.returned = 준 줄 수 · 4.17 F31 — 세션마다 first_human_prompt, 상세 제목과 같은 글 · 5.2 usage_weight 비용 무게)
 *   - GET /api/sessions/active
 *   - GET /api/sessions/:id/requests
 *   - GET /api/sessions/:id/stats
 *   - GET /api/sessions/:id/turns  (5.2 S21 턴마다 origin·meta.auto_count, ?payload=0, ?limit=N 최근 N턴, ?since_turn=N turn_index>N,
 *       ?reminders=new 각 턴 system_reminder 에 그 턴에 처음 나온 블록만 — P3 5.0.1, 화면이 쓴다,
 *       ?since_version= 지난 답의 meta.version 뒤에 바뀐 턴만 — 5.5, 화면이 쓴다)
 *   - GET /api/sessions/:id/tool-stats
 *   - GET /api/sessions/:id/subagent-usage  (4.17 F26 — 서브에이전트 실행별 실제 사용량, 칩 키 agent_tool_use_id)
 *   - GET /api/sessions/:id/events
 *   - GET /api/sessions/:id  (catch-all — 마지막에 배치, 4.17 F31 first_human_prompt 포함)
 *   - GET /api/projects/:name/sessions  (같은 first_human_prompt · meta.total·returned 도 /api/sessions 와 같다)
 *   - GET /api/tool-stats?project&from&to (P3 — 프로젝트 없으면 전체, 행마다 source)
 *   - GET /api/projects/:name/tool-stats  (ADR-004 — /api/tool-stats?project= 별칭)
 *
 *   세션 도메인이 같은 파일에 응집된 이유: 라우트 매칭 우선순위 보존.
 *   예: /api/sessions/:id가 catch-all이라 /api/sessions/active·:id/requests 등
 *   하위 경로보다 늦게 매칭되어야 함 — 한 파일 안에서 순서 명시가 가장 안전.
 */

import type { Database } from 'bun:sqlite';
import {
  countTurnsForSession,
  countVisibleSessions,
  getActiveSessions,
  resolveProjectScope,
  getAllSessions,
  getEventsBySession,
  getLatestContextProxyForSession,
  getProjectToolStats,
  getRequestsBySession,
  getRequestStatsBySession,
  getSessionById,
  getSessionsByProject,
  getFirstPromptPreviews,
  getSessionPromptPreviews,
  getSessionUsageWeights,
  projectAliasNumbers,
  getSessionSubagentRuns,
  getSessionToolStats,
  listFlowTurnInfo,
  listFailedTurns,
  listToolTurns,
  getTurnsBySession,
  listSessionTurns,
  getTurnPromptOrigins,
  getReminderTexts,
  getTurnPayloads,
  fillTurnPayloads,
  getOrphanRowsBySession,
  type Request,
  type TurnItem,
  type TurnRef,
  getModelMaxTokens,
  readFailureCounts,
  talkToolKey,
  type ToolTurnRef,
} from '@spyglass/storage';
import { normalizeRequests, normalizeTurns, type NormalizedTurn } from '../domain/request-normalizer';
import { enrichWithAnomalies, summarizeSessionAnomalies } from '../domain/anomaly-enricher';
import { EVENTS_MAX_LIMIT, jsonResponse, parseListLimit, pathPart, takeList, type RouteHandler } from './_shared';
import { toolSource } from '../mcp-tool-name';
import { pickFirstHumanPrompt } from '../domain/session-title';
import { turnOrigin, turnOriginMap } from '../domain/turn-origin';
import { hideBody } from '../domain/hide-body';
import { changedTurns } from '../domain/turn-versions';
import { keepNewReminderBlocks, type ToolErrorCounts, type ToolErrors, type ToolTurn } from '@spyglass/types';

const TOOL_TURNS = 50;
const TOOL_TURNS_WINDOW_MS = 30 * 24 * 60 * 60_000;

/**
 * 4.17 F31: 세션 제목 = 첫 사람 입력. 상세(GET /api/sessions/:id)와 목록이 같은 함수로 같은 글을 낸다.
 * 목록의 first_prompt_payload(출처와 무관한 첫 프롬프트)는 옛 화면 호환으로 그대로 두고, 화면은 first_human_prompt 를 쓴다.
 */
export function firstHumanPrompt(db: Database, sessionId: string) {
  // 거의 늘 첫 후보에서 정해진다 — 나머지 후보의 넓은 행까지 읽으면 디스크를 오래 읽는다.
  return pickFirstHumanPrompt(getSessionPromptPreviews(db, sessionId, 1)) ?? pickFirstHumanPrompt(getSessionPromptPreviews(db, sessionId));
}

/** 목록에 첫 프롬프트 원문을 싣는가 — 화면은 ?payload=0 으로 뺀다(500건 630KB 중 355KB, 디스크에서 읽지도 않는다). */
const withPayload = (url: URL): boolean => url.searchParams.get('payload') !== '0';

function withFirstHumanPrompt<T extends { id: string }>(db: Database, sessions: T[]) {
  const firsts = getFirstPromptPreviews(db, sessions.map((s) => s.id));
  return sessions.map((s) => {
    const first = firsts.get(s.id);
    return { ...s, first_human_prompt: (first && pickFirstHumanPrompt([first])) ?? firstHumanPrompt(db, s.id) };
  });
}

/**
 * 4.17 E5: 가리기 별칭 "프로젝트 n" 의 번호. 세션 번호(alias_no)는 sessions 행에 이미 있다(Migration 081).
 * 합쳐진 이름은 대표 이름의 번호(storage projectAliasNumbers). 번호가 없으면 null — 화면이 번호 없이 가린다.
 */
function withProjectAliasNo<T extends { project_name?: string | null }>(db: Database, sessions: T[]) {
  const nums = projectAliasNumbers(db);
  return sessions.map((s) => ({ ...s, project_alias_no: (s.project_name && nums.get(s.project_name)) ?? null }));
}

/**
 * 5.2 기획 D3: 세션 목록 「사용량」 칸의 1차 숫자 = 비용 무게(원 토큰 total_tokens 는 「자세히」 에만).
 * 홈 「비싼 세션」 과 같은 출처(storage getSessionUsageWeights) — 목록 전체를 한 번에 계산한다.
 */
function withUsageWeight<T extends { id: string }>(db: Database, sessions: T[]) {
  const weights = getSessionUsageWeights(db, sessions.map((s) => s.id));
  return sessions.map((s) => ({ ...s, usage_weight: weights.get(s.id) ?? 0 }));
}

/**
 * context-window-unify: turns 응답 prompt에 서버 SSoT 한도(model_limits + 1M opt-in 규칙)를
 * `window_max` 필드로 enrichment한다.
 *
 * 책임:
 *  - 클라이언트가 자체 추론 로직(거울 구현)을 갖지 않도록 단일 진입점 제공.
 *  - getModelMaxTokens()의 우선순위(`[1m]` suffix → `context-1m-2025-08-07` beta → DB 시드 → 200K 폴백)를
 *    그대로 turns 응답에 노출 — anomaly 계산이 쓰는 분모와 정확히 동일.
 *
 * 호출 시점: normalizeTurns(...) 직후, jsonResponse 직전.
 * SSoT: packages/server/src/model-limits.ts.
 */
function enrichTurnsWithWindowMax(
  db: Parameters<RouteHandler>[1],
  turns: NormalizedTurn[],
): NormalizedTurn[] {
  return turns.map((t) => {
    if (!t.prompt) return t;
    const windowMax = getModelMaxTokens(db, t.prompt.model, t.prompt.anthropic_beta);
    return { ...t, prompt: { ...t.prompt, window_max: windowMax } };
  });
}

export const sessionsRouter: RouteHandler = (_req, db, url, path, method) => {
  // GET /api/sessions
  if (path === '/api/sessions' && method === 'GET') {
    const page = parseListLimit(url);
    if (page instanceof Response) return page;
    const fromTs = url.searchParams.get('from') ? parseInt(url.searchParams.get('from')!, 10) : undefined;
    const toTs = url.searchParams.get('to') ? parseInt(url.searchParams.get('to')!, 10) : undefined;
    const { rows, meta } = takeList(page, (n) => getAllSessions(db, n, fromTs, toTs, Date.now(), withPayload(url)));
    const sessions = withUsageWeight(db, withProjectAliasNo(db, withFirstHumanPrompt(db, rows)));
    const total = meta.truncated ? countVisibleSessions(db, { fromTs, toTs }) : sessions.length;
    return jsonResponse({ success: true, data: sessions, meta: { total, returned: sessions.length, ...meta } });
  }

  // GET /api/sessions/active
  if (path === '/api/sessions/active' && method === 'GET') {
    // ?project= — 왼쪽 활성 카드를 그 프로젝트 세션으로 좁힌다(별칭 포함, 프로젝트 선택 전체 적용). 비우면 전체.
    const project = url.searchParams.get('project')?.trim() || null;
    const scope = resolveProjectScope(db, project);
    // 4.17 E5: 메뉴 막대(tray-state.js)가 이 응답의 alias_no·project_alias_no 로 가린 이름을 만든다.
    const sessions = withProjectAliasNo(db, getActiveSessions(db).filter((s) => !scope || scope.sessionIds.has(s.id)));
    return jsonResponse({ success: true, data: sessions, meta: { project } });
  }

  // GET /api/sessions/:id/requests — ADR-001 (log-view-unification): 응답 직전 정규화
  // anomaly-bloated-sys ADR-003: bloated_sys / agent_spike 필드 부여 (서버 단일 SSoT)
  if (path.match(/^\/api\/sessions\/[^\/]+\/requests$/) && method === 'GET') {
    const sessionId = pathPart(path.split('/')[3]);
    const page = parseListLimit(url);
    if (page instanceof Response) return page;
    const { rows, meta } = takeList(page, (n) => getRequestsBySession(db, sessionId, n));
    const requests = enrichWithAnomalies(db, normalizeRequests(rows));
    return jsonResponse({ success: true, data: requests, meta: { total: requests.length, ...meta } });
  }

  // GET /api/sessions/:id/stats
  if (path.match(/^\/api\/sessions\/[^\/]+\/stats$/) && method === 'GET') {
    const sessionId = pathPart(path.split('/')[3]);
    const stats = getRequestStatsBySession(db, sessionId);
    return jsonResponse({ success: true, data: stats });
  }

  // GET /api/sessions/:id/turns — ADR-001/006: 정규화 + items[] 인터리빙
  // 정책: orphan(turn_id NULL) 행은 항상 첫 turn에 흡수해 반환 — 별도 "세션 프롤로그" 섹션 노출 안 함.
  //  - prompt 0건이면 orphan들로 implicit turn(T1)을 합성
  //  - prompt 있으면 orphan을 첫 turn의 tool_calls/responses에 합쳐 normalizeTurns에 넘김
  if (path.match(/^\/api\/sessions\/[^\/]+\/turns$/) && method === 'GET') {
    const sessionId = pathPart(path.split('/')[3]);
    // turns-payload-lazy-load: ?payload=0 면 payload BLOB 을 빼고 빠르게 반환(세션 전환 즉시 렌더).
    //   클라이언트는 초기 fast(payload=0) → 직후 background full(기본) prefetch 로 payload 를 채운다.
    //   기본값(파라미터 없음)은 payload 포함 — 대신 최근 TURNS_WITH_PAYLOAD_MAX 턴까지만 준다.
    const includePayload = url.searchParams.get('payload') !== '0';
    // 허브 요약 #3: limit(최근 N턴)·since_turn(turn_index > N) — payload=0 이면 기본은 전 턴.
    const asked = parseTurnWindow(url);
    if (!asked.ok) return jsonResponse({ success: false, error: asked.error }, 400);
    const window = includePayload
      ? { ...asked, limit: Math.min(asked.limit ?? TURNS_WITH_PAYLOAD_MAX, TURNS_WITH_PAYLOAD_MAX) }
      : asked;
    // P3(5.0.1): 같은 리마인더 묶음이 매 요청 반복돼 큰 세션 응답의 70% 를 차지했다(26MB 중 18MB).
    //   ?reminders=new 면 세션 처음부터 본 블록을 뺀다 — 자르기(limit·since_turn) 전에 전체 턴 기준으로. 기본 응답은 그대로.
    const newRemindersOnly = url.searchParams.get('reminders') === 'new';
    const reduce = (all: NormalizedTurn[]): NormalizedTurn[] => (newRemindersOnly ? keepNewReminderBlocks(all) : all);
    if (window.limit !== null || window.sinceTurn !== null) {
      const list = listSessionTurns(db, sessionId);
      const wanted = sliceTurns(list, window);
      // 첫 턴까지 달라면 턴 번호 없는 행도 합쳐야 하니 아래에서 전체를 읽는다.
      if (wanted.length < list.length) return recentTurnsResponse(db, url, sessionId, list, wanted, { includePayload, newRemindersOnly, meta: windowMeta(asked, window, list, wanted.length) });
    }
    const rawTurns = getTurnsBySession(db, sessionId, { includePayload: false });
    const rawOrphans = getOrphanRowsBySession(db, sessionId);

    if (rawTurns.length === 0 && rawOrphans.length > 0) {
      const implicit = buildImplicitTurnFromOrphans(db, sessionId, rawOrphans);
      const all = reduce(normalizeTurns([implicit], sessionId));
      // 프롬프트 없는 암묵 턴 — 출처를 모른다(unknown).
      const turns = enrichTurnsWithWindowMax(db, sliceTurns(all, window)).map((t) => ({ ...t, origin: 'unknown' as const }));
      return turnsResponse(db, url, turns, { total: all.length, prologue_count: 0, auto_count: 0, implicit_turn: true, ...windowMeta(asked, window, all, turns.length) });
    }

    const mergedTurns = rawOrphans.length > 0
      ? absorbOrphansIntoFirstTurn(rawTurns, rawOrphans)
      : rawTurns;
    // 본문은 돌려줄 턴만 읽는다 — 전 턴의 본문을 읽고 버리면 큰 세션 하나가 서버를 초 단위로 멈춘다.
    if (includePayload) fillTurnPayloads(db, sessionId, sliceTurns(mergedTurns, window));
    const all = reduce(normalizeTurns(mergedTurns, sessionId));
    // 5.2 S21: 턴마다 입력 출처, 자동 턴 수는 자르기 전 전체 기준(흐름 탭 「n 턴 · 자동 m」).
    const origins = turnOriginMap(mergedTurns);
    const autoCount = all.filter((t) => origins.get(t.turn_id) === 'auto').length;
    const turns = enrichTurnsWithWindowMax(db, sliceTurns(all, window))
      .map((t) => ({ ...t, origin: origins.get(t.turn_id) ?? 'unknown' }));
    return turnsResponse(db, url, turns, { total: all.length, prologue_count: 0, auto_count: autoCount, ...windowMeta(asked, window, all, turns.length) });
  }

  // GET /api/sessions/:id/turns/:turnId/payloads — 단일 turn 행별 payload 배치(on-demand lazy-load).
  //   turns(?payload=0) fast 응답엔 payload 가 없다. 활성 turn 으로 전환될 때 클라이언트가 그 turn 의
  //   payload 만 이 경로로 가져온다 — 세션 전체 선로딩(낭비) 대체. 본 정규식이 /turns$ 보다 구체적이라
  //   순서 무관(서로 다른 경로).
  const turnPayloadsMatch = path.match(/^\/api\/sessions\/([^/]+)\/turns\/([^/]+)\/payloads$/);
  if (turnPayloadsMatch && method === 'GET') {
    const sessionId = pathPart(turnPayloadsMatch[1]);
    const turnId = pathPart(turnPayloadsMatch[2]);
    const data = getTurnPayloads(db, sessionId, turnId);
    return jsonResponse({ success: true, data, meta: { total: data.length } });
  }

  // GET /api/sessions/:id/tool-stats
  const toolStatsMatch = path.match(/^\/api\/sessions\/([^/]+)\/tool-stats$/);
  if (toolStatsMatch && method === 'GET') {
    const sessionId = pathPart(toolStatsMatch[1]);
    const rows = getSessionToolStats(db, sessionId);
    // data-honesty-ui: confidence 카운트 → has_low_confidence boolean 파생
    const data = rows.map((r) => ({
      ...r,
      has_low_confidence: (r.confidence_low_count ?? 0) + (r.confidence_error_count ?? 0) > 0,
    }));
    return jsonResponse({ success: true, data });
  }

  // GET /api/sessions/:id/subagent-usage — 칩 숫자(부모 호출분)와 달리 서브에이전트가 스스로 쓴 양.
  // 없는 세션은 404 로 "실행 없음(빈 배열)" 과 구분한다.
  const subagentUsageMatch = path.match(/^\/api\/sessions\/([^/]+)\/subagent-usage$/);
  if (subagentUsageMatch && method === 'GET') {
    const sessionId = pathPart(subagentUsageMatch[1]);
    if (!getSessionById(db, sessionId)) {
      return jsonResponse({ success: false, error: 'Session not found' }, 404);
    }
    const data = getSessionSubagentRuns(db, sessionId);
    const meta = {
      total: data.length,
      linked: data.filter((r) => r.agent_tool_use_id !== null).length,
      tokens_total: data.reduce((sum, r) => sum + r.tokens_total, 0),
    };
    return jsonResponse({ success: true, data, meta });
  }

  // GET /api/sessions/:id/events — events 라우터에서도 매칭되지만 ordering으로 여기서 먼저
  if (path.match(/^\/api\/sessions\/[^\/]+\/events$/) && method === 'GET') {
    const sessionId = pathPart(path.split('/')[3]);
    const page = parseListLimit(url, 100, EVENTS_MAX_LIMIT);
    if (page instanceof Response) return page;
    const { rows, meta } = takeList(page, (n) => getEventsBySession(db, sessionId, n));
    return jsonResponse({ success: true, data: rows, meta: { total: rows.length, ...meta } });
  }

  // GET /api/sessions/:id  (반드시 하위 경로 라우트 뒤에 위치)
  // anomaly-bloated-sys ADR-005: 세션 헤더/사이드바 dot 노출용 anomaly 요약을 같이 실어보낸다.
  // 트랙 B가 `data.anomalies.bloated_sys`를 헤더 full 뱃지 + 사이드바 dot 입력으로 사용.
  // context-saturation: anomalies.context_saturation 안에 동일한 동적 windowMax 기반 신호와
  // 게이지 표시용 메타(context_tokens, window_max, pct, threshold_*)를 함께 노출.
  // turn_count는 클라이언트 UI 가이드 힌트(예: 20턴+ → /clear 권장)용 보조 메타.
  if (path.startsWith('/api/sessions/') && method === 'GET') {
    const id = pathPart(path.replace('/api/sessions/', ''));
    const session = getSessionById(db, id);
    if (!session) {
      return jsonResponse({ success: false, error: 'Session not found' }, 404);
    }
    const anomalies = summarizeSessionAnomalies(db, id);
    const turn_count = countTurnsForSession(db, id);
    // 4.17 F31: 머리 제목 = 첫 사람 입력. 자동 입력만 있으면 null(화면이 "자동 입력만 있는 세션" + ID).
    const first_human_prompt = firstHumanPrompt(db, id);
    const [withAlias] = withProjectAliasNo(db, [session]);
    return jsonResponse({ success: true, data: { ...withAlias, anomalies, turn_count, first_human_prompt } });
  }

  return helperFallthrough(_req, db, url, path, method);
};

/**
 * 뒤쪽 턴 몇 개만 달라는 답 — 그 턴의 기록만 읽는다. 큰 세션을 다 읽고 자르면 처음 열 때 2초가 넘게 걸린다.
 * 답은 전체를 읽고 자른 것과 같다. 세션 전체로 정하는 값(번호·수·앞에서 나온 리마인더)은 그 값만 따로 읽는다.
 * @param list   세션의 모든 턴
 * @param wanted list 에서 고른 턴(첫 턴은 들지 않는다)
 */
function recentTurnsResponse(
  db: Database, url: URL, sessionId: string, list: TurnRef[], wanted: TurnRef[],
  opts: { includePayload: boolean; newRemindersOnly: boolean; meta: Record<string, unknown> },
): Response {
  const raw = getTurnsBySession(db, sessionId, { includePayload: false, turns: wanted });
  if (opts.includePayload) fillTurnPayloads(db, sessionId, raw);
  let turns = normalizeTurns(raw, sessionId);
  if (opts.newRemindersOnly && turns.length > 0) {
    const first = Math.min(...wanted.map((t) => t.turn_index));
    const earlier = getReminderTexts(db, sessionId, list.filter((t) => t.turn_index < first).map((t) => t.turn_id));
    const seen = earlier.map((system_reminder) => ({ turn_index: 0, system_reminder }));
    turns = keepNewReminderBlocks<{ turn_index: number; system_reminder?: string | null }>([...turns, ...seen]).slice(0, turns.length) as NormalizedTurn[];
  }
  const origins = new Map([...getTurnPromptOrigins(db, sessionId)].map(([id, prompt]) => [id, turnOrigin(prompt)]));
  const data = enrichTurnsWithWindowMax(db, turns).map((t) => ({ ...t, origin: origins.get(t.turn_id) ?? 'unknown' }));
  const auto_count = list.filter((t) => origins.get(t.turn_id) === 'auto').length;
  return turnsResponse(db, url, data, { total: list.length, prologue_count: 0, auto_count, ...opts.meta });
}

/**
 * 턴 목록의 답. ?since_version 이 있으면 그 판 뒤에 바뀐 턴만 싣고 meta 에 version·partial·removed 를 더한다(domain/turn-versions.ts).
 * 받는 쪽은 removed 를 빼고, 같은 turn_id 를 바꾸고, turn_index 가 큰 것부터 놓으면 전체를 받은 것과 같다.
 */
function turnsResponse(db: Database, url: URL, turns: Array<NormalizedTurn & { origin: string }>, meta: Record<string, unknown>): Response {
  const asked = url.searchParams.get('since_version');
  if (asked === null) return jsonResponse({ success: true, data: turns, prologue: [], meta });
  const same = new URL(url);
  same.searchParams.delete('since_version');
  same.searchParams.sort();
  const { json, version, partial, removed } = changedTurns(db, same.pathname + same.search, hideBody(turns), asked);
  // 턴은 견줄 때 이미 JSON 으로 바꿨다 — 큰 세션을 두 번 바꾸지 않게 그대로 이어 붙인다.
  const body = `{"success":true,"data":[${json.join(',')}],"prologue":[],"meta":${JSON.stringify({ ...meta, version, partial, removed })}}`;
  return new Response(body, { headers: { 'Content-Type': 'application/json' } });
}

/**
 * orphan(turn_id NULL) 행을 첫 turn에 흡수.
 *
 * - tool_call orphan은 첫 turn의 tool_calls 앞에 추가 (timestamp ASC 유지)
 * - response orphan은 첫 turn의 responses 앞에 추가
 * - summary.tool_call_count / total_tokens / duration_ms도 보정
 *
 * de62c2d의 retroactive 매핑(--fix CLI 전용 SQL)을 실시간 응답 단계에서 무손실로 적용한 등가.
 */
function absorbOrphansIntoFirstTurn(turns: TurnItem[], orphans: Request[]): TurnItem[] {
  if (turns.length === 0 || orphans.length === 0) return turns;
  // getTurnsBySession는 desc 정렬(최신 turn 먼저) — 첫 turn은 turn_index가 가장 작은 turn.
  // orphan은 항상 가장 오래된 turn에 흡수되어야 시간 일관성이 맞는다.
  let firstIdx = 0;
  let firstIndex = turns[0].turn_index;
  turns.forEach((t, i) => {
    if (t.turn_index < firstIndex) { firstIdx = i; firstIndex = t.turn_index; }
  });
  const first = turns[firstIdx];

  const orphanTools = orphans
    .filter((r) => r.type === 'tool_call')
    .map((r) => ({
      id: r.id,
      type: 'tool_call' as const,
      timestamp: r.timestamp,
      tool_name: r.tool_name ?? null,
      tool_detail: r.tool_detail ?? null,
      tokens_input: r.tokens_input ?? 0,
      tokens_output: r.tokens_output ?? 0,
      tokens_total: r.tokens_total ?? 0,
      duration_ms: r.duration_ms ?? 0,
      payload: r.payload ?? null,
      event_type: r.event_type ?? null,
      model: r.model ?? null,
      parent_tool_use_id: r.parent_tool_use_id ?? null,
      tokens_confidence: r.tokens_confidence ?? null,
    }));

  const orphanResponses = orphans
    .filter((r) => r.type === 'response')
    .map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      preview: r.preview ?? null,
      payload: r.payload ?? null,
      tokens_input: r.tokens_input ?? 0,
      tokens_output: r.tokens_output ?? 0,
      tokens_total: r.tokens_total ?? 0,
      model: r.model ?? null,
      tokens_confidence: r.tokens_confidence ?? null,
    }));

  const mergedTools = [...orphanTools, ...first.tool_calls]
    .sort((a, b) => a.timestamp - b.timestamp);
  const mergedResponses = [...orphanResponses, ...first.responses]
    .sort((a, b) => a.timestamp - b.timestamp);

  const addedTokens = orphans.reduce((s, r) => s + (r.tokens_total ?? 0), 0);
  const newStartedAt = Math.min(
    first.started_at,
    ...orphans.map((r) => r.timestamp),
  );
  const lastTool = mergedTools[mergedTools.length - 1];
  const newDuration = lastTool
    ? Math.max(first.summary.duration_ms, lastTool.timestamp + lastTool.duration_ms - newStartedAt)
    : first.summary.duration_ms;

  const newFirst: TurnItem = {
    ...first,
    started_at: newStartedAt,
    tool_calls: mergedTools,
    responses: mergedResponses,
    summary: {
      ...first.summary,
      tool_call_count: mergedTools.length,
      total_tokens: first.summary.total_tokens + addedTokens,
      duration_ms: newDuration,
    },
  };

  const next = turns.slice();
  next[firstIdx] = newFirst;
  return next;
}

/**
 * 진행 중 세션이 prompt 0건 + orphan 다수인 경우 단일 implicit turn으로 합성.
 *
 * - turn_id: `implicit-<sessionId>` (고유, 안정)
 * - turn_index: 1
 * - prompt 토큰 합: 지금 컨텍스트(getLatestContextProxyForSession — 도넛과 같은 행). 없으면 0
 *   한 턴짜리라 차트의 유일한 점이 곧 도넛 값이어야 한다. 세션 최고점을 쓰면 압축 뒤 어긋난다(ux-clarity D-7).
 * - tool_calls / responses: orphan에서 type별 분기, timestamp 오름차순
 */
function buildImplicitTurnFromOrphans(
  db: Parameters<RouteHandler>[1],
  sessionId: string,
  orphans: Request[],
): TurnItem {
  const turnId = `implicit-${sessionId}`;
  const sorted = orphans.slice().sort((a, b) => a.timestamp - b.timestamp);
  const startedAt = sorted[0]?.timestamp ?? Date.now();

  const proxyCtx = getLatestContextProxyForSession(db, sessionId);
  const promptInput = proxyCtx?.tokens_input ?? 0;
  const promptOutput = proxyCtx?.tokens_output ?? 0;
  const cacheRead = proxyCtx?.cache_read_tokens ?? 0;
  const cacheCreate = proxyCtx?.cache_creation_tokens ?? 0;
  const contextTokens = promptInput + cacheRead + cacheCreate;

  const toolCalls: TurnItem['tool_calls'] = sorted
    .filter((r) => r.type === 'tool_call')
    .map((r) => ({
      id: r.id,
      type: 'tool_call' as const,
      timestamp: r.timestamp,
      tool_name: r.tool_name ?? null,
      tool_detail: r.tool_detail ?? null,
      tokens_input: r.tokens_input ?? 0,
      tokens_output: r.tokens_output ?? 0,
      tokens_total: r.tokens_total ?? 0,
      duration_ms: r.duration_ms ?? 0,
      payload: r.payload ?? null,
      event_type: r.event_type ?? null,
      model: r.model ?? null,
      parent_tool_use_id: r.parent_tool_use_id ?? null,
      tokens_confidence: r.tokens_confidence ?? null,
    }));

  const responses = sorted
    .filter((r) => r.type === 'response')
    .map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      preview: r.preview ?? null,
      payload: r.payload ?? null,
      tokens_input: r.tokens_input ?? 0,
      tokens_output: r.tokens_output ?? 0,
      tokens_total: r.tokens_total ?? 0,
      model: r.model ?? null,
      tokens_confidence: r.tokens_confidence ?? null,
    }));

  const totalTokens = toolCalls.reduce((s, t) => s + t.tokens_total, 0)
    + responses.reduce((s, r) => s + r.tokens_total, 0)
    + (promptInput + promptOutput);

  const lastTool = toolCalls[toolCalls.length - 1];
  const duration_ms = lastTool
    ? Math.max(0, lastTool.timestamp + lastTool.duration_ms - startedAt)
    : 0;

  return {
    turn_id: turnId,
    turn_index: 1,
    started_at: startedAt,
    prompt: {
      id: `${turnId}-prompt`,
      timestamp: startedAt,
      preview: null,
      tokens_input: promptInput,
      tokens_output: promptOutput,
      tokens_total: promptInput + promptOutput,
      duration_ms: 0,
      model: proxyCtx?.model ?? null,
      payload: null,
      cache_read_tokens: cacheRead,
      cache_creation_tokens: cacheCreate,
      context_tokens: contextTokens,
      tokens_confidence: 'low',
      anthropic_beta: proxyCtx?.anthropic_beta ?? null,
    },
    system_hash: null,
    system_byte_size: null,
    system_reminder: null,
    tool_calls: toolCalls,
    responses,
    summary: {
      tool_call_count: toolCalls.length,
      tokens_input: promptInput,
      tokens_output: promptOutput,
      total_tokens: totalTokens,
      duration_ms,
    },
  };
}

/**
 * sessions 라우터의 prefix 매칭이 모두 실패한 경우 — 라우터의 잔여 라우트 처리.
 */
const helperFallthrough: RouteHandler = (_req, db, url, path, method) => {
  // GET /api/projects/:name/sessions
  if (path.match(/^\/api\/projects\/[^\/]+\/sessions$/) && method === 'GET') {
    const projectName = pathPart(path.split('/')[3]);
    const page = parseListLimit(url);
    if (page instanceof Response) return page;
    const fromTs = url.searchParams.get('from') ? parseInt(url.searchParams.get('from')!, 10) : undefined;
    const toTs = url.searchParams.get('to') ? parseInt(url.searchParams.get('to')!, 10) : undefined;
    const { rows, meta } = takeList(page, (n) => getSessionsByProject(db, projectName, n, fromTs, toTs, Date.now(), withPayload(url)));
    const sessions = withUsageWeight(db, withProjectAliasNo(db, withFirstHumanPrompt(db, rows)));
    const total = meta.truncated ? countVisibleSessions(db, { fromTs, toTs, projectName }) : sessions.length;
    return jsonResponse({ success: true, data: sessions, meta: { total, returned: sessions.length, ...meta } });
  }

  // GET /api/tool-stats?from&to&project? (P3, ADR-006) — 프로젝트를 고르지 않으면 전체. 도구 탭의 기본 요청.
  if (path === '/api/tool-stats' && method === 'GET') {
    return toolStatsResponse(db, url, url.searchParams.get('project') || null);
  }

  // GET /api/tool-stats/turns?tool=&failed=1 — 그 도구를 쓴(실패한) 요청을 새것부터 50개까지. 기간은 최근 30일.
  if (path === '/api/tool-stats/turns' && method === 'GET') {
    const tool = url.searchParams.get('tool');
    if (!tool) return jsonResponse({ success: false, error: 'tool is required' }, 400);
    const turns = listToolTurns(db, { tool, failed: url.searchParams.get('failed') === '1', fromTs: Date.now() - TOOL_TURNS_WINDOW_MS, limit: TOOL_TURNS });
    return jsonResponse({ success: true, data: withAsks(db, turns) });
  }

  // GET /api/tool-stats/error-counts — 도구(TalkTool.key)마다 최근 30일에 실패한 횟수. 시간마다 세어 둔 수를 읽는다. 실패가 없는 도구는 없다.
  if (path === '/api/tool-stats/error-counts' && method === 'GET') {
    const counts = readFailureCounts(db, { fromTs: Date.now() - TOOL_TURNS_WINDOW_MS, sourceOnly: true }, talkToolKey);
    return jsonResponse({ success: true, data: Object.fromEntries(counts) satisfies ToolErrorCounts });
  }

  // GET /api/tool-stats/errors?tool= — 「대화」에서 누른 도구가 최근 30일에 실패한 횟수와 그 요청들. tool 은 TalkTool.key 다.
  if (path === '/api/tool-stats/errors' && method === 'GET') {
    const key = url.searchParams.get('tool');
    if (!key) return jsonResponse({ success: false, error: 'tool is required' }, 400);
    const { count, turns } = listFailedTurns(db, { fits: (f) => talkToolKey(f.tool_name) === key, fromTs: Date.now() - TOOL_TURNS_WINDOW_MS, limit: TOOL_TURNS });
    const data: ToolErrors = { count, turns: withAsks(db, turns) };
    return jsonResponse({ success: true, data });
  }

  // GET /api/projects/:name/tool-stats (ADR-004 meta-docs-tool-stats) — /api/tool-stats?project= 의 별칭(옛 화면 호환).
  const projectToolStatsMatch = path.match(/^\/api\/projects\/([^/]+)\/tool-stats$/);
  if (projectToolStatsMatch && method === 'GET') {
    return toolStatsResponse(db, url, pathPart(projectToolStatsMatch[1]));
  }

  return null;
};

/** 요청마다 내가 친 말의 앞부분과 프로젝트를 붙인다. */
function withAsks(db: Database, turns: readonly ToolTurnRef[]): ToolTurn[] {
  const info = listFlowTurnInfo(db, turns.filter((r): r is ToolTurnRef & { turn_id: string } => r.turn_id !== null));
  return turns.map((r): ToolTurn => {
    const i = info.get(`${r.session_id}\u0000${r.turn_id}`);
    return { sessionId: r.session_id, turnId: r.turn_id, at: r.at, text: i?.excerpt ?? null, project: i?.project ?? null, ...(r.times && { times: r.times }) };
  });
}

/**
 * 도구 통계 응답 — /api/tool-stats 와 /api/projects/:name/tool-stats 공용.
 *   project null·전체 보기 sentinel(클라이언트 GLOBAL_PROJECT_KEY) → 모든 프로젝트 합산.
 *   행마다 has_low_confidence(getSessionToolStats 라우트와 같은 파생)와 출처 묶음 source(mcp-tool-name.ts toolSource).
 */
function toolStatsResponse(db: Parameters<RouteHandler>[1], url: URL, projectRaw: string | null): Response {
  const projectName = !projectRaw || projectRaw === '__global__' || projectRaw === '__all__' ? null : projectRaw;
  const fromTs = url.searchParams.get('from') ? parseInt(url.searchParams.get('from')!, 10) : undefined;
  const toTs   = url.searchParams.get('to')   ? parseInt(url.searchParams.get('to')!,   10) : undefined;
  const rows = getProjectToolStats(db, projectName, fromTs, toTs);
  const data = rows.map((r) => ({
    ...r,
    has_low_confidence: (r.confidence_low_count ?? 0) + (r.confidence_error_count ?? 0) > 0,
    source: toolSource(r.tool_name),
  }));
  return jsonResponse({ success: true, data });
}

// =============================================================================
// turns 범위 파라미터 (허브 요약 #3)
// =============================================================================

/**
 * 본문(payload)을 실어 한 번에 주는 턴 수 상한. TUI 가 10초마다 파라미터 없이 불러 3천 턴 세션에서 매번 125MB 를 읽었다.
 * 더 옛 턴의 본문은 /turns/:turnId/payloads 로 받는다.
 */
const TURNS_WITH_PAYLOAD_MAX = 100;

interface TurnRange {
  limit: number | null;
  sinceTurn: number | null;
}

type TurnWindow =
  | ({ ok: true } & TurnRange)
  | { ok: false; error: string };

/** `limit`(최근 N턴)·`since_turn`(turn_index 초과) 해석. 둘 다 없으면 전체(기존 동작). */
function parseTurnWindow(url: URL): TurnWindow {
  const int = (name: string, min: number): number | null | undefined => {
    const v = url.searchParams.get(name);
    if (v == null || v === '') return null;
    if (!/^\d+$/.test(v) || Number(v) < min) return undefined;
    return Number(v);
  };
  const limit = int('limit', 1);
  const sinceTurn = int('since_turn', 0);
  if (limit === undefined) return { ok: false, error: 'limit must be a positive integer' };
  if (sinceTurn === undefined) return { ok: false, error: 'since_turn must be a non-negative integer' };
  return { ok: true, limit, sinceTurn };
}

/**
 * since_turn 으로 먼저 자르고, limit 이면 turn_index 가 큰(최근) N턴만 남긴다.
 * 응답 순서(최신 턴 먼저)는 그대로 둔다 — 배열 위치가 아니라 turn_index 로 고른다.
 */
function sliceTurns<T extends { turn_index: number }>(turns: T[], w: TurnRange): T[] {
  let out = w.sinceTurn == null ? turns : turns.filter((t) => t.turn_index > (w.sinceTurn as number));
  if (w.limit != null && out.length > w.limit) {
    const keep = new Set([...out].sort((a, b) => b.turn_index - a.turn_index).slice(0, w.limit));
    out = out.filter((t) => keep.has(t));
  }
  return out;
}

/**
 * 범위를 줬거나 턴이 빠졌을 때만 meta 에 싣는다 — 그 밖의 기본 응답 모양은 그대로.
 * @param asked   요청한 범위
 * @param applied 상한을 적용한 범위
 */
function windowMeta(asked: TurnRange, applied: TurnRange, all: Array<{ turn_index: number }>, returned: number) {
  const truncated = sliceTurns(all, { limit: null, sinceTurn: asked.sinceTurn }).length > returned;
  const lowered = truncated && applied.limit !== asked.limit;
  if (asked.limit == null && asked.sinceTurn == null && !truncated) return {};
  return {
    limit: (lowered ? applied.limit : asked.limit) ?? undefined,
    since_turn: asked.sinceTurn ?? undefined,
    returned,
    ...(lowered && { requested_limit: asked.limit ?? undefined }),
    ...(truncated && { truncated }),
  };
}
