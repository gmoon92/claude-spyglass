/**
 * /api/docs-health 라우트 — 문서 건강(4.17). 첫 판은 규칙 기반 놓침(HR2, ADR-009)만 준다.
 *
 * @description
 *   변경 이유: "문서 건강을 어떤 단위로 보일지" 정책 변경. 계산은 `hit-rate/service.ts`, 이 파일은 매개변수 해석과 포장만.
 *
 *   GET /api/docs-health?from=&to=&project=
 *     from·to : ms epoch(둘 다 포함). 없으면 최근 30일(ADR-009 기본 기간). from 만 주면 지금까지.
 *     project : 세션 project_name(별칭 포함)으로 좁힘
 *
 *   응답 data(추가만 한다 — 문서 건강 API 가 docs·summary 를 덧붙인다):
 *     range        : 계산한 기간
 *     rules        : [{ doc, kind, signatures, source_file, sentence, repo_root }] — 사용자 문서에서 뽑은 규칙
 *     rule_hits    : [{ doc, kind, signatures, called_turns, direct_turns, manual_turns, held_turns, hit_rate, evidence }]
 *                    "턴" 은 사람 턴 묶음. evidence = [{ session_id, turn_id, at, command_excerpt }]
 *     rule_summary : { human_turns, auto_only_turns, unknown_turns, decoded_commands }
 *   meta: { cached, computed_ms } — 같은 매개변수는 5분 캐시
 */

import { getRuleMisses } from '../hit-rate/service';
import { jsonResponse, type RouteHandler } from './_shared';

/** 기본 기간 30일(ADR-009 5 — 응답 시간 통과 기준도 이 기간으로 잰다). */
const DEFAULT_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function numParam(url: URL, key: string): number | undefined {
  const raw = url.searchParams.get(key);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export const docsHealthRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/docs-health' || method !== 'GET') return null;

  const now = Date.now();
  const fromParam = numParam(url, 'from');
  const toParam = numParam(url, 'to');
  const project = url.searchParams.get('project') || undefined;
  const to = toParam ?? now;
  const from = fromParam ?? to - DEFAULT_WINDOW_MS;
  const cacheKey = `${fromParam ?? 'default'}|${toParam ?? 'now'}|${project ?? ''}`;

  const started = Date.now();
  const { value, cached } = getRuleMisses(db, cacheKey, { from, to, project }, now);
  return jsonResponse({
    success: true,
    data: value,
    meta: { cached, computed_ms: Date.now() - started },
  });
};
