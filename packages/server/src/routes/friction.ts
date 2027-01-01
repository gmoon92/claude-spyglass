/**
 * /api/friction 라우트 — 마찰 신호 집계 도메인.
 *
 * @description
 *   변경 이유: "어떤 마찰 신호를 어떤 단위로 노출할지" 정책 변경.
 *   집계 로직은 storage queries/friction.ts 에 있고, 이 파일은 쿼리 파라미터 해석과 응답 포장만 한다.
 *
 *   포함 라우트 (2개):
 *   - GET /api/friction?from=&to=&session_id=&cwd_prefix=&limit=&repeat_min=&turns=
 *       from·to    : ms epoch, 둘 다 포함. 둘 다 없으면 최근 24시간. from 만 주면 지금까지.
 *       session_id : 한 세션으로 좁힘
 *       cwd_prefix : 이벤트 cwd 가 이 문자열로 시작하는 것만(허브 루트로 좁힐 때)
 *       limit      : 읽을 이벤트 수 상한(최신순, 기본 5000, 최대 20000)
 *       repeat_min : repeated_failures 로 올릴 최소 연속 횟수(기본 3, 최소 2)
 *       turns      : 1 이면 repeated_failures 마다 first_turn_id·first_turn_index·last_turn_index·alias_no 를 붙인다
 *                    (도구 탭 '막힌 곳' 카드, 5.1 C8). 묶음 목록·순서는 turns 없이 읽은 것과 같다 — 홈 막힌 곳·메뉴 막대와 같은 기준.
 *                    묶음의 흔한 까닭(cause: {kind, count, line} | null)도 함께 붙는다 — 세션 상세의 처방 카드가 쓴다.
 *                    cause 가 null 이면 단서(hint: {from: 'error' | 'description', text} | null)를 준다. 경로와 업무 글이 섞인다.
 *                    세션마다 턴을 한 번 더 읽으므로 홈처럼 자주 부르는 곳은 주지 않는다.
 *
 *   - GET /api/friction/week — 지난주(types/week.ts)에 가장 길게 막힌 곳 3개(주간 요약)와 막힌 일의 수
 *       응답: { success, data: { from, to, runs, run_count, prev_run_count } }. 수는 repeated_failures 묶음의 수이고 prev 는 그 앞 주다.
 *       읽을 수 있는 이벤트 수를 넘긴 주는 다 세지 못해 null 이다. 그 앞 주를 처음부터 기록했는지는 보지 않는다(/api/usage/week prev_weight 가 말한다).
 *       runs 는 같은 기간을 turns=1 로 읽은 repeated_failures 의 앞 3개와 같다.
 *       한 주를 다 읽고 턴은 3개만 찾는다. 디스크가 바쁘면 1초를 넘기도 해 집계 줄에서 돈다(read-runner HEAVY).
 *
 *   소비자: 허브 task-observer 의 객관 신호 보조 입력.
 *   의존: @spyglass/storage getFrictionSummary
 */

import { FRICTION_MAX_LIMIT, getFrictionSummary, locateRepeatTurns } from '@spyglass/storage';
import { lastWeekOf } from '@spyglass/types';
import { jsonResponse, type RouteHandler } from './_shared';

/** 기간을 주지 않았을 때의 기본 창. /api/proxy-requests/stats 의 기본 24시간과 같다. */
const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;

const WEEK_RUNS = 3;

/** 숫자 쿼리 파라미터 — 없거나 숫자가 아니면 undefined (다른 라우트와 같은 관대한 해석). */
function numParam(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export const frictionRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path === '/api/friction/week' && method === 'GET') {
    const { from, to, prevFrom } = lastWeekOf(Date.now());
    const week = getFrictionSummary(db, { fromTs: from, toTs: to, causes: true, limit: FRICTION_MAX_LIMIT });
    const prev = getFrictionSummary(db, { fromTs: prevFrom, toTs: from - 1, limit: FRICTION_MAX_LIMIT });
    const countOf = (s: typeof week): number | null => (s.truncated ? null : s.repeated_failures.length);
    return jsonResponse({
      success: true,
      data: { from, to, runs: locateRepeatTurns(db, week.repeated_failures.slice(0, WEEK_RUNS)), run_count: countOf(week), prev_run_count: countOf(prev) },
    });
  }
  if (path !== '/api/friction' || method !== 'GET') return null;

  const now = Date.now();
  let fromTs = numParam(url, 'from');
  const toTs = numParam(url, 'to');
  if (fromTs === undefined && toTs === undefined) fromTs = now - DEFAULT_WINDOW_MS;

  const withTurns = url.searchParams.get('turns') === '1';
  const summary = getFrictionSummary(db, {
    fromTs,
    toTs,
    sessionId: url.searchParams.get('session_id') || undefined,
    cwdPrefix: url.searchParams.get('cwd_prefix') || undefined,
    limit: numParam(url, 'limit'),
    repeatMin: numParam(url, 'repeat_min'),
    causes: withTurns,
  });

  const { scanned_events, truncated, ...data } = summary;
  if (withTurns) {
    data.repeated_failures = locateRepeatTurns(db, data.repeated_failures);
  }
  return jsonResponse({
    success: true,
    data: { window: { from: fromTs ?? null, to: toTs ?? null }, ...data },
    meta: { scanned_events, truncated },
  });
};
