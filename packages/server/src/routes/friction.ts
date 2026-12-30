/**
 * /api/friction 라우트 — 마찰 신호 집계 도메인.
 *
 * @description
 *   변경 이유: "어떤 마찰 신호를 어떤 단위로 노출할지" 정책 변경.
 *   집계 로직은 storage queries/friction.ts 에 있고, 이 파일은 쿼리 파라미터 해석과 응답 포장만 한다.
 *
 *   포함 라우트 (1개):
 *   - GET /api/friction?from=&to=&session_id=&cwd_prefix=&limit=&repeat_min=&turns=
 *       from·to    : ms epoch, 둘 다 포함. 둘 다 없으면 최근 24시간. from 만 주면 지금까지.
 *       session_id : 한 세션으로 좁힘
 *       cwd_prefix : 이벤트 cwd 가 이 문자열로 시작하는 것만(허브 루트로 좁힐 때)
 *       limit      : 읽을 이벤트 수 상한(최신순, 기본 5000, 최대 20000)
 *       repeat_min : repeated_failures 로 올릴 최소 연속 횟수(기본 3, 최소 2)
 *       turns      : 1 이면 repeated_failures 마다 first_turn_id·first_turn_index·last_turn_index·alias_no 를 붙인다
 *                    (도구 탭 '막힌 곳' 카드, 5.1 C8). 묶음 목록·순서는 turns 없이 읽은 것과 같다 — 홈 막힌 곳·메뉴 막대와 같은 기준.
 *                    묶음의 흔한 까닭(cause: {kind, count, line} | null)도 함께 붙는다 — 세션 상세의 처방 카드가 쓴다.
 *                    세션마다 턴을 한 번 더 읽으므로 홈처럼 자주 부르는 곳은 주지 않는다.
 *
 *   소비자: 허브 task-observer 의 객관 신호 보조 입력.
 *   의존: @spyglass/storage getFrictionSummary
 */

import { getFrictionSummary, locateRepeatTurns } from '@spyglass/storage';
import { jsonResponse, type RouteHandler } from './_shared';

/** 기간을 주지 않았을 때의 기본 창. /api/proxy-requests/stats 의 기본 24시간과 같다. */
const DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 숫자 쿼리 파라미터 — 없거나 숫자가 아니면 undefined (다른 라우트와 같은 관대한 해석). */
function numParam(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export const frictionRouter: RouteHandler = (_req, db, url, path, method) => {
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
