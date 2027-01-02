/**
 * GET /api/docs-health/docs/:docId/cases 라우트 — 문서 하나의 판정 대기·판정 기록·히트율 구성 (HR3a 5.1)
 *
 * @description
 *   변경 이유: "놓쳤을 만한 부탁을 사람이 판정한다" 는 5.1 기획(hitrate-plan 1절, K1·K2·K4·K9). 계산은 문서 건강 계산
 *   (hit-rate/service — Worker, 5분 캐시, 설명 매칭 후보 포함)을 같이 쓰고, 이 파일은 주소 풀기·판정 합치기·도구 수 읽기만.
 *
 *   GET /api/docs-health/docs/:docId/cases?from=&to=&project=
 *     docId   : 문서 건강 개요 행 id(= meta_documents.id, 화면 주소 /docs/:docId 와 같다)
 *     from·to·project : /api/docs-health 와 같다(같은 캐시 키 — 개요를 본 뒤 열면 다시 계산하지 않는다)
 *
 *   응답 data: hit-rate/doc-cases DocCasesData — doc_id·auto_invocable·description_empty·description·human_turns·
 *     rules_unread(규칙 파일을 다 읽지 못한 값 — 화면이 다시 읽는다)·human_turns_min·direct_calls·pending[]·judged[]·rate{called,rule_miss,recall_miss,judged_miss,misfire,held}·suggest{…}
 *   판정(judged·rate.judged_miss)은 캐시하지 않고 매 요청 읽는다 — 판정 저장 뒤 다시 읽으면 바로 반영된다.
 *
 *   상태: 200 ready·stale(문서 건강과 같은 모양), 202 computing, 404 모르는 docId, 500 계산 실패.
 *
 *   GET /api/docs-health/docs/:docId/asks?from=&to=&project=
 *     문서를 부른 부탁과 불렀어야 했던 부탁(@spyglass/types DocAsks). 기간과 상태는 /cases 와 같다.
 *
 *   GET /api/docs-health/docs/:docId/runs?from=&to=&project=
 *     에이전트 문서가 실행된 횟수와 쓴 양, 실제로 쓴 모델(@spyglass/types DocRuns). 기간은 /cases 와 같다. 저장된 표만 읽어 늘 200.
 *     상태: 200, 404 모르는 docId.
 *
 *   GET /api/docs-health/docs/:docId/effect?project=   (HR6 고친 뒤 효과, 5.2)
 *     기간과 무관하다(고친 날 전후 14일 고정 창). project 는 비교 프로젝트 요청(없으면 서버가 고른다).
 *     응답 data: docs-health/doc-effect DocEffectData, 고친 적 없으면 { changed_at: null }. 저장된 표만 읽어 늘 200(계산 대기 없음).
 *     상태: 200, 404 모르는 docId.
 *
 *   GET /api/docs-health/docs/:docId/projects?from=&to=&project=   (HR5 프로젝트 비교, 5.2)
 *     from·to 는 /cases 와 같은 기본. project 를 주면 그 프로젝트 행만. 프로젝트를 모르는 대화의 것은 project 가 빈 글인 한 줄이다.
 *     응답 data: { rows: docs-health/doc-projects ProjectCompareRow[] }. 상태: 200 ready·stale, 202 computing, 500 계산 실패
 *     (docs-health/worker-memo — Worker 에서 계산하고 5초 메모), 404 모르는 docId.
 *
 *   GET /api/docs-health/docs/:docId/name
 *     번호 → { kind, name }. 지워진 사본의 번호로 연 옛 주소를 푼다 — 목록에는 살아 있는 벌의 번호(locations[].id)만 싣는다.
 *     상태: 200, 404 모르는 docId 이거나 같은 이름의 살아 있는 문서가 없음.
 */

import type { Database } from 'bun:sqlite';
import type { DocAsk, DocAsks } from '@spyglass/types';
import { getDocRuns, listDocVerdicts, listFlowCalls, listFlowTurnInfo, listTurnToolCounts } from '@spyglass/storage';
import { copiesOfId, resolveDoc } from '../docs-health/doc-copies';
import { buildDocEffect } from '../docs-health/doc-effect';
import { getDocProjectsState, missesByProject } from '../docs-health/doc-projects';
import { buildDocCases, INSTEAD_TOOLS_LIMIT } from '../hit-rate/doc-cases';
import { getDocsHealthState, type DocsHealthResult } from '../hit-rate/service';
import { wordsToAdd } from '../hit-rate/suggest';
import { docsRange } from './docs-health';
import { jsonResponse, workerStateResponse, type RouteHandler } from './_shared';

const CASES_PATH = /^\/api\/docs-health\/docs\/(\d+)\/(cases|asks)$/;
const EFFECT_PATH = /^\/api\/docs-health\/docs\/(\d+)\/effect$/;
const NAME_PATH = /^\/api\/docs-health\/docs\/(\d+)\/name$/;
const RUNS_PATH = /^\/api\/docs-health\/docs\/(\d+)\/runs$/;
const PROJECTS_PATH = /^\/api\/docs-health\/docs\/(\d+)\/projects$/;

function casesOf(db: Database, docId: number, value: DocsHealthResult, range: { from: number; to: number; project?: string }) {
  const doc = resolveDoc(db, docId, range.project);
  if (!doc) return null;
  const row = value.docs.find((d) => d.kind === doc.kind && d.name === doc.name);
  const ruleHit = value.rule_hits.find((h) => h.kind === doc.kind && h.doc === doc.name);
  const verdicts = listDocVerdicts(db, { kind: doc.kind, name: doc.name, fromTs: range.from, toTs: range.to });
  // 대신 한 일 — 화면에 보일 판정 대기 묶음만 한 번에 읽는다. 만들면서 묶음을 모으고(판정 대기 순서와 같다), 읽은 뒤 채운다.
  const asked: Array<{ session_id: string; turn_ids: readonly string[] }> = [];
  const data = buildDocCases({
    doc,
    row,
    ruleHit,
    miss: value.miss,
    verdicts,
    toolsOf: (sessionId, turnIds) => {
      asked.push({ session_id: sessionId, turn_ids: turnIds });
      return [];
    },
  });
  const counts = listTurnToolCounts(db, asked.flatMap((a) => a.turn_ids.map((t) => ({ session_id: a.session_id, turn_id: t }))));
  data.pending.forEach((p, i) => {
    const a = asked[i]!;
    const sum = new Map<string, number>();
    for (const t of a.turn_ids) for (const c of counts.get(`${a.session_id}\u0000${t}`) ?? []) sum.set(c.tool, (sum.get(c.tool) ?? 0) + c.count);
    p.instead_tools = [...sum].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, INSTEAD_TOOLS_LIMIT).map(([tool]) => tool);
  });
  return { ...data, rules_unread: value.rules_unread };
}

const CALLED_MAX = 200;
/** 넣을 말이 되려면 나와야 하는 안 불린 부탁 수. */
const WORD_MIN = 2;

function asksOf(db: Database, docId: number, value: DocsHealthResult, range: { from: number; to: number; project?: string }): DocAsks | null {
  const doc = resolveDoc(db, docId, range.project);
  if (!doc) return null;
  const turns = new Map<string, { session_id: string; turn_id: string; at: number }>();
  for (const c of listFlowCalls(db, { fromTs: range.from, toTs: range.to, project: range.project })) {
    const key = `${c.session_id}\u0000${c.turn_id}`;
    if (c.kind === doc.kind && c.name === doc.name && !turns.has(key)) turns.set(key, { session_id: c.session_id, turn_id: c.turn_id, at: c.timestamp });
  }
  const newest = (rows: ReadonlyArray<{ session_id: string; turn_id: string; at: number }>): typeof rows => [...rows].sort((a, b) => b.at - a.at);
  const called = newest([...turns.values()]).slice(0, CALLED_MAX);
  const missed = newest(doc.kind === 'skill' ? value.missed[doc.name] ?? [] : []);
  const info = listFlowTurnInfo(db, [...missed, ...called]);
  const askOf = ({ session_id, turn_id, at }: { session_id: string; turn_id: string; at: number }): DocAsk => {
    const turn = info.get(`${session_id}\u0000${turn_id}`);
    return { sessionId: session_id, turnId: turn_id, at, project: turn?.project ?? null, text: turn?.excerpt ?? null };
  };
  const asks = missed.map(askOf);
  return {
    description: doc.description?.trim() || null,
    missed: asks,
    called: called.map(askOf),
    words: wordsToAdd(asks.flatMap((a) => a.text ?? []), doc.description, WORD_MIN),
  };
}

export const docsHealthCasesRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET' || !path.startsWith('/api/docs-health/docs/')) return null;
  const nm = NAME_PATH.exec(path);
  if (nm) {
    const doc = copiesOfId(db, Number(nm[1]))[0];
    return doc ? jsonResponse({ success: true, data: { kind: doc.kind, name: doc.name } }) : jsonResponse({ success: false, error: 'doc not found' }, 404);
  }
  const fx = EFFECT_PATH.exec(path);
  if (fx) {
    const requested = url.searchParams.get('project') || null;
    const doc = resolveDoc(db, Number(fx[1]), requested);
    if (!doc) return jsonResponse({ success: false, error: 'doc not found' }, 404);
    return jsonResponse({ success: true, data: buildDocEffect(db, doc, requested) });
  }
  const now = Date.now();
  const { range, key } = docsRange(now, url.searchParams);

  const rn = RUNS_PATH.exec(path);
  if (rn) {
    const doc = resolveDoc(db, Number(rn[1]), range.project);
    return doc ? jsonResponse({ success: true, data: getDocRuns(db, doc.name, range) }) : jsonResponse({ success: false, error: 'doc not found' }, 404);
  }

  const pj = PROJECTS_PATH.exec(path);
  if (pj) {
    const id = Number(pj[1]);
    const doc = copiesOfId(db, id)[0];
    if (!doc) return jsonResponse({ success: false, error: 'doc not found' }, 404);
    const health = getDocsHealthState(db, key, range, now);
    if (!('value' in health)) return workerStateResponse(health);
    const misses = missesByProject(db, doc.kind === 'skill' ? health.value.missed[doc.name] ?? [] : []);
    return workerStateResponse(getDocProjectsState(id, key, range, misses, now));
  }
  const m = CASES_PATH.exec(path);
  if (!m) return null;
  const docId = Number(m[1]);

  // 모르는 문서는 계산을 띄우기 전에 404 — 없는 id 로 Worker 계산을 깨우지 않는다.
  if (copiesOfId(db, docId).length === 0) return jsonResponse({ success: false, error: 'doc not found' }, 404);

  const state = getDocsHealthState(db, key, range, now);
  switch (state.status) {
    case 'computing':
      return jsonResponse({ success: true, status: 'computing', retry_after_ms: state.retryAfterMs }, 202);
    case 'failed':
      return jsonResponse({ success: false, error: state.error }, 500);
    default: {
      const data = (m[2] === 'asks' ? asksOf : casesOf)(db, docId, state.value, range);
      if (!data) return jsonResponse({ success: false, error: 'doc not found' }, 404);
      return state.status === 'stale'
        ? jsonResponse({ success: true, status: 'stale', data, retry_after_ms: state.retryAfterMs })
        : jsonResponse({ success: true, status: 'ready', data });
    }
  }
};
