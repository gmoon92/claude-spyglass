/**
 * /api/docs-health 라우트 — 문서 건강(5.0). 규칙 기반 놓침(HR2, ADR-009)에 문서 건강 개요를 더해 준다.
 *
 * @description
 *   변경 이유: "문서 건강을 어떤 단위로 보일지" 정책 변경. 계산은 `hit-rate/service.ts`, 이 파일은 매개변수 해석과 포장만.
 *
 *   GET /api/docs-health?from=&to=&project=
 *     from·to : ms epoch(둘 다 포함). 없으면 오늘을 넣어 날짜로 30일(29일 전 0시부터). from 만 주면 지금까지.
 *     project : 세션 project_name(별칭 포함)으로 좁힘
 *     shape=packed : 화면용 — docs 를 줄인 모양으로 준다(types/packed-strings.ts packHealthDocs, 풀면 같은 값). 없으면 아래 그대로
 *
 *   응답 data(HR2 필드 + 문서 건강 필드 — docs-health/overview mergeDocsHealth):
 *     range        : 계산한 기간
 *     rules        : [{ doc, kind, signatures, source_file, sentence, repo_root }] — 사용자 문서에서 뽑은 규칙
 *     rule_hits    : [{ doc, kind, signatures, called_turns, guided_turns, direct_turns, manual_turns, held_turns, compacted_turns, hit_rate, evidence,
 *                      broad, auto_invocable }]
 *                    called_turns 는 guided_turns(앞서 불렀고 글이 실려 있음 — 지침 적용 중)를 포함한다.
 *                    held_turns 는 compacted_turns(앞서 불렀지만 압축되어 실려 있는지 모름)를 포함한다. 로컬 주소 대상 실행은 세지 않는다.
 *                    "턴" 은 사람 턴 묶음. evidence = [{ session_id, turn_id, at, command_excerpt }]
 *     rule_summary : { human_turns, instructed_turns, auto_only_turns, unknown_turns, decoded_commands }
 *     docs·summary·ghost·cleanup : 문서 건강 개요((종류, 이름) 하나에 한 행, 위치는 모두 docs[].locations, 규칙 결과는 docs[].rule) — docs-health/overview.ts
 *     unregistered   : 등록된 적 없는 이름으로 불린 호출(ghost 는 등록이 지워진 이름만)
 *     copy_only_docs : [{ kind, name }] — 작업 복사본에만 있는 문서, 이름순. docs 와 그 수에는 없다(수는 summary.copy_only)
 *     uses           : [{ kind, name, state, last_used, renamed_to }] | null — 최근 30일에 어느 쪽인가(docs-health/doc-uses 한 곳에서만 정한다).
 *                      state 는 used·unused·unsure·gone. 기간이나 프로젝트를 고르면 null
 *     docs[].rate : { called, rule_miss, recall_miss, judged_miss, denominator } — 히트율 구성(5.1 K1, overview docRate). 모든 행에 있고 사례가 없으면
 *                   denominator 0(필드가 없으면 옛 서버 — K5 구분). judged_miss 는 판정 표(083)를 응답 때 읽는다(캐시 아님).
 *     project_alias_no : { [project_name]: n } — 가리기 별칭 '프로젝트 n' 번호(5.0.1 E5). 걸린 프로젝트·규칙 범위·저장소 루트
 *                        (루트의 마지막 폴더 이름 = project_name)를 화면이 별칭으로 그린다. 캐시 값이 아니라 응답 때 붙인다.
 *     rules_unread : 규칙 파일을 다 읽지 못했다 — rules 에 없는 규칙이 「없음」 이 아닐 수 있다. 다 읽을 때까지 상태는 stale 이다.
 *   meta: { cached, computed_ms } — 같은 매개변수는 5분 캐시
 *
 *   계산 상태(5.0.0 — 계산은 Worker 에서, hit-rate/service getDocsHealthState):
 *     200 { success, status:'ready', data, meta }            — 신선한 값
 *     200 { success, status:'stale', data, retry_after_ms }  — 캐시가 지나 배경에서 다시 계산 중인 옛 값, 또는 읽지 못한 규칙이
 *                                                              빠져 곧 다시 계산할 값
 *     202 { success:true, status:'computing', retry_after_ms, list } — 값이 아직 없음(data 없음). 같은 매개변수는 계산을 새로 띄우지 않는다
 *                                                              list 는 기간도 프로젝트도 고르지 않았을 때만 있다: 마지막 셈에서 남긴 목록(docs-health/kept-list), 남긴 것이 없으면 null
 *     500 { success:false, error }                           — 배경 계산 실패(한 번 돌려준 뒤 다음 요청이 다시 띄운다)
 */

import type { Database } from 'bun:sqlite';
import { countJudgedMisses, projectAliasNumbers, useWindowStart } from '@spyglass/storage';
import { packHealthDocs } from '@spyglass/types';
import { readKeptList } from '../docs-health/kept-list';
import { withDocRates } from '../docs-health/overview';
import { getDocsHealthState, type DocsHealthRange, type DocsHealthResult } from '../hit-rate/service';
import { jsonResponse, type RouteHandler } from './_shared';

export function numParam(params: URLSearchParams, key: string): number | undefined {
  const raw = params.get(key);
  if (raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * 요청의 기간과 캐시 키. 기간을 안 고르면 「문서」의 최근 30일(storage useWindowStart)이다.
 * 키는 시작 시각과 고른 끝이다. 자정을 넘기면 시작이 달라져, 쥐고 있던 어제의 값을 오늘로 주지 않는다. 예열과 라우트가 같은 키를 쓴다.
 */
export function docsRange(now: number, params: URLSearchParams = new URLSearchParams()): { range: DocsHealthRange; key: string } {
  const to = numParam(params, 'to');
  const project = params.get('project') || undefined;
  const from = numParam(params, 'from') ?? useWindowStart(to ?? now);
  return { range: { from, to: to ?? now, project }, key: `${from}|${to ?? 'now'}|${project ?? ''}` };
}

/**
 * 예열 — 기본 매개변수(최근 30일·전체 프로젝트)의 계산을 띄워 결과 캐시를 채운다. 서버가 뜬 뒤 배경에서 부른다
 * (runtime/lifecycle.ts). Worker 실행기가 있으면 계산을 띄우기만 하고 바로 돌아온다(이벤트 루프를 막지 않는다).
 *
 * @returns 이 호출이 메인 스레드에서 쓴 시간(ms) — Worker 면 0 에 가깝다
 */
export function warmDocsHealth(db: Database, now: number = Date.now()): number {
  const started = Date.now();
  const { range, key } = docsRange(now);
  getDocsHealthState(db, key, range, now);
  return Date.now() - started;
}

export const docsHealthRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/docs-health' || method !== 'GET') return null;

  const now = Date.now();
  const { range, key } = docsRange(now, url.searchParams);
  const packed = url.searchParams.get('shape') === 'packed';

  const started = Date.now();
  const state = getDocsHealthState(db, key, range, now);
  // 캐시 값에 응답 때 붙이는 것: 가리기 번호, 문서별 히트율 구성(판정 수는 캐시하지 않는다 — K1).
  // miss(설명 매칭 놓침 후보, 원문 발췌 포함)는 문서별 cases 응답만, flow(연계 흐름)와 pairs(함께 사용된 문서)는 routes/docs-health-flow 만 쓴다 — 개요 응답에 싣지 않는다.
  const respond = (value: DocsHealthResult) => {
    const { miss: _miss, missed: _missed, flow: _flow, pairs: _pairs, ...rest } = value;
    const judged = countJudgedMisses(db, { fromTs: value.range.from, toTs: value.range.to, project: range.project });
    const data = { ...withDocRates(rest, judged), project_alias_no: Object.fromEntries(projectAliasNumbers(db)) };
    return packed ? { ...data, docs: packHealthDocs(data.docs) } : data;
  };
  switch (state.status) {
    case 'computing':
      return jsonResponse({ success: true, status: 'computing', retry_after_ms: state.retryAfterMs, ...(key === docsRange(now).key ? { list: readKeptList(db) } : {}) }, 202);
    case 'failed':
      return jsonResponse({ success: false, error: state.error }, 500);
    case 'stale':
      return jsonResponse({
        success: true,
        status: 'stale',
        data: respond(state.value),
        retry_after_ms: state.retryAfterMs,
        meta: { cached: true, computed_ms: Date.now() - started },
      });
    default:
      return jsonResponse({
        success: true,
        status: 'ready',
        data: respond(state.value),
        meta: { cached: state.cached, computed_ms: Date.now() - started },
      });
  }
};
