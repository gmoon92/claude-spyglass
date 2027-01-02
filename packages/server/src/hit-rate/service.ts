/**
 * hit-rate/service.ts — 규칙 기반 놓침(HR2) 조회 시 계산 + 5분 캐시 (ADR-009 1·3·4·5)
 *
 * 순서: 카탈로그 뿌리에서 규칙 파일을 읽어 규칙을 뽑고(rules.ts) → 기간 사건을 읽고(storage hit-rate/events) →
 *   서명 후보 Bash 행만 payload 를 풀어 원문·cwd 를 얻고 → 사람 턴 묶음으로 판정한다(judge.ts).
 *
 * - 규칙 파일: 프로젝트 루트의 `CLAUDE.md`·`.claude/CLAUDE.md`·`.claude/rules/**\/*.md`, 사용자 `~/.claude/CLAUDE.md`·`rules/**`.
 *   사용자 문서 규칙은 저장소 제한이 없다(repo_root null).
 * - 저장소 판정: 실행 디렉터리에서 위로 올라가며 `.git` 이 있는 첫 폴더(realpath). 경로가 없으면 판정 불가(보류).
 * - payload 풀기: 앞 80자로 끝난 행은 서명이 보일 때만(cwd 필요), 잘린 행은 서명 후보가 있을 수 있어 모두 푼다.
 * - 판정 결과는 저장하지 않는다(4.18 E4). 같은 매개변수는 5분 캐시.
 *
 * @module server/hit-rate/service
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync, type Stats } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { Glob } from 'bun';
import type { Database } from 'bun:sqlite';
import { humanDaysByProject, logVerbose, listCallBatches, listCompactionTimes, listEarlierCalls, listFlowCalls, listForkedSpans, listHitRateEvents, listLoadedRulePaths, listManualOnlyDocNames, listMatchDocs, listMetaDocNames, listReloadedSkills, listRuleRoots, loadBashCommands, type BatchedCall, type MeasureQuery, namerOf, rawKeptFrom, TOOL_COMMAND_MAX, type TurnHitSummaryRow, useWindowStart } from '@spyglass/storage';
import { extractRules, isBroadRule, makeSignatureMatcher, type HitRule } from './rules';
import { reloadedInTranscript } from './transcript-reloads';
import { buildGroups, judgeRuleMisses, type JudgeCommand, type JudgeDeps, type JudgePrompt, type JudgeResult, type RuleHit, type TurnVerdict } from './judge';
import { buildPairs, firstUses, type DocPairsResult, type PairUse } from '../docs-health/doc-pairs';
import { buildFlow, type DocsFlowResult, type FlowCall, type FlowDocKind } from '../docs-health/flow';
import { promptInputOf } from '../hook/prompt-origin';
import { directDocOfPrompt } from './direct-call';
import { buildDocsOverview, mergeDocsHealth, type DocsOverview } from '../docs-health/overview';
import { docRuleRoots } from '../docs-health/doc-copies';
import { docUses, keepDocUses, type DocUse } from '../docs-health/doc-uses';
import { keepList } from '../docs-health/kept-list';
import { foldersRan, skillFolders } from '../docs-health/ran-folder';
import { attachMissCandidates, computeMissCandidates } from './miss-service';
import type { MissCandidatesResult } from './miss-candidates';
import type { SessionMissesData } from './session-misses';
import type { DocProjectsData, ProjectMisses } from '../docs-health/doc-projects';
import type { TrimDocs, TrimDocsInput, TrimFatesInput } from '../trim/docs';
import type { Fate } from '../trim/seen';
import type { MeasureOp, MeasureResults } from '../hub-measure/service';

export const DOCS_HEALTH_CACHE_TTL_MS = 5 * 60 * 1000;
/** 읽지 못한 규칙이 있는 결과를 다시 계산하기까지(times = 이어진 횟수, 1부터). 5초에서 두 배씩 늘려 위 수명에서 멈춘다. */
export function unreadRetryMs(times: number): number {
  return Math.min(DOCS_HEALTH_CACHE_TTL_MS, 5_000 * 2 ** (times - 1));
}

export interface DocsHealthRange {
  from: number;
  to: number;
  project?: string;
  /** 세션 하나로 좁힌다 — 턴별 놓침의 실시간 구간(hit-rate/session-misses)만 쓴다. 문서 건강 캐시 키에는 넣지 않는다. */
  session?: string;
}

export interface RuleMissesResult {
  range: { from: number; to: number };
  /**
   * broad: 서명이 모두 한 단어인 규칙(isBroadRule). auto_invocable: false 면 자동 호출 대상이 아닌 문서(K2).
   * 둘 다 rule_hits 의 놓침을 세지 않는다.
   */
  rules: Array<HitRule & { broad: boolean; auto_invocable: boolean }>;
  /** missed_days: 안 불린 턴이 있는 날과 그 수(이 Mac 의 날짜). 더하면 manual_turns 다. */
  rule_hits: Array<RuleHit & { broad: boolean; auto_invocable: boolean; missed_days: Array<{ date: string; n: number }> }>;
  rule_summary: JudgeResult['summary'] & {
    /** payload 를 풀어 원문을 본 Bash 행 수(응답 시간 진단용). */
    decoded_commands: number;
    /** 원문을 푼 프롬프트 행 수 — 출처(078)가 저장된 행은 풀지 않는다. */
    decoded_prompts: number;
    /** 압축 이벤트를 읽은 세션 수 — 규칙 문서를 부른 세션만 읽는다. */
    compaction_sessions: number;
  };
}

/**
 * 문서 건강 계산 결과 — 규칙 기반 놓침(HR2) 필드 + 문서 건강 필드 + 설명 매칭 놓침 후보(HR3a, 5.1).
 * `miss` 는 GET /api/docs-health/docs/:docId/cases 가 쓰는 서버 안 값이다 — /api/docs-health 응답에서는 뺀다(원문 발췌가 들어 있다).
 * `missed` 는 규칙으로 안 불린 턴 모두 — GET /api/docs-health/docs/:docId/asks 만 쓴다.
 * `flow` 는 연계 흐름(HR4) — GET /api/docs-health/flow·/flow/evidence 가 쓰고 /api/docs-health 응답에서는 뺀다.
 */
export type DocsHealthResult = RuleMissesResult & DocsOverview & {
  miss: MissCandidatesResult;
  missed: MissedTurns;
  flow: DocsFlowResult;
  /** 함께 사용된 문서와 차례. GET /api/docs-health/pairs·/flow/evidence 만 쓴다. */
  pairs: DocPairsResult;
  /** 읽지 못해 빠진 규칙이 있다 — 히트율이 틀릴 수 있어 오래 캐시하지 않고, 화면은 「규칙 없음」 대신 읽지 못했다고 보인다. */
  rules_unread: boolean;
  /** 문서마다 최근 30일에 어느 쪽인지. 기간도 프로젝트도 고르지 않았을 때만 있다. */
  uses: DocUseNow[] | null;
};

/** 화면의 거르기와 정렬이 쓰는 값(docs-health/doc-uses). last_used 는 마지막으로 사용된 날(YYYY-MM-DD). */
export type DocUseNow = Omit<DocUse, 'days'> & { last_used: string | null };

/** 문서 이름 → 규칙으로 안 불린 턴. rule_hits 의 manual_turns 와 수가 같다. */
export type MissedTurns = Record<string, Array<{ session_id: string; turn_id: string; at: number }>>;

/** 문서 건강 한 번 계산(캐시 없음) — 동기 경로(getDocsHealth)와 Worker(docs-health/compute-worker)가 같이 쓴다. */
export function computeDocsHealth(db: Database, range: DocsHealthRange, now: number = Date.now()): DocsHealthResult {
  const whole = range.project === undefined && range.session === undefined && range.to >= now && range.from === useWindowStart(now);
  const judged = judgeRange(db, range, now);
  const talked = whole ? humanDaysByProject(db, { fromTs: range.from, toTs: now + 1 }) : null;
  const merged = mergeDocsHealth(judged.result, buildDocsOverview(db, range, now));
  const uses = whole ? docUses(db, merged, now, { from: range.from, hits: turnHitsOf(judged) }) : null;
  if (uses && talked) keepDocUses(db, now, { ...uses, seen: { talked, ran_folders: foldersRan(judged.ranCommands(), merged.docs.flatMap(skillFolders)) } });
  return { uses: uses?.docs.map(({ days, ...use }) => ({ ...use, last_used: days.at(-1) ?? null })) ?? null, ...attachMissCandidates(merged, computeMissCandidates(db, range)), rules: rulesToShow(db, judged.result, range.project), missed: judged.missed, ...computeDocsFlow(db, range, judged), rules_unread: judged.rules_unread };
}

/**
 * 화면에 줄 규칙 — 판정은 모든 벌의 규칙으로 하지만, 보일 때는 작업 복사본과 다른 프로젝트의 것을 뺀다.
 * 그러면 규칙이 하나도 안 남는데 놓침이 있는 문서는 판정한 규칙을 그대로 준다 — 까닭 없는 놓침이 되지 않게.
 */
function rulesToShow(db: Database, { rules, rule_hits }: RuleMissesResult, project?: string): RuleMissesResult['rules'] {
  const roots = new Set(docRuleRoots(db, project).map(({ source, root }) => (source === 'userSettings' ? null : realRootOf(root))));
  const shown = new Set(rules.filter((r) => roots.has(r.repo_root)).map((r) => r.doc));
  const missed = new Set(rule_hits.filter((h) => h.manual_turns > 0).map((h) => h.doc));
  return rules.filter((r) => roots.has(r.repo_root) || (missed.has(r.doc) && !shown.has(r.doc)));
}

/**
 * 연계 흐름(5.1 HR4) — 규칙 판정과 같은 묶음(judge buildGroups, K8)·같은 묶음별 판정(K11 손 실행)으로 센다.
 * 직접 호출(`/이름`)은 그 묶음 첫 프롬프트 시각의 호출로 본다. 종류는 카탈로그에 그 이름의 명령이 있으면 command, 아니면 skill.
 */
function computeDocsFlow(
  db: Database,
  range: DocsHealthRange,
  judged: { turns: TurnVerdict[]; uncounted: ReadonlySet<string>; prompts: JudgePrompt[]; result: RuleMissesResult },
): { flow: DocsFlowResult; pairs: DocPairsResult } {
  const { groups, byTurn } = buildGroups(judged.prompts);
  const commands = new Set(listMatchDocs(db).filter((d) => d.kind === 'command').map((d) => d.name));
  const callsOf = new Map<object, FlowCall[]>(groups.map((g) => [g, []]));
  const usesOf = new Map<object, PairUse[]>(groups.map((g) => [g, []]));
  const nameOf = namerOf(db);
  const saidAt = new Map<string, number>();
  const use = (group: object, kind: FlowDocKind, name: string, from: number, to = from, tool_use_id: string | null = null): void => void usesOf.get(group)!.push({ ...nameOf(kind, name), from, to, tool_use_id });
  const callOf = new Map<string, BatchedCall>();
  for (const p of judged.prompts) {
    const turn = `${p.session_id}\u0000${p.turn_id}`;
    saidAt.set(turn, Math.min(p.timestamp, saidAt.get(turn) ?? p.timestamp));
    if (!p.direct_doc) continue;
    const g = byTurn.get(turn);
    const kind: FlowDocKind = commands.has(p.direct_doc) ? 'command' : 'skill';
    if (!g) continue;
    callsOf.get(g)!.push({ kind, name: p.direct_doc, timestamp: p.timestamp, tool_use_id: null, parent_tool_use_id: null });
    use(g, kind, p.direct_doc, p.timestamp);
  }
  for (const c of listFlowCalls(db, { fromTs: range.from, toTs: range.to, project: range.project })) {
    const g = byTurn.get(`${c.session_id}\u0000${c.turn_id}`);
    if (!g) continue;
    callsOf.get(g)!.push({ kind: c.kind, name: c.name, timestamp: c.timestamp, tool_use_id: c.tool_use_id, parent_tool_use_id: c.parent_tool_use_id });
    if (!c.done) continue;
    use(g, c.kind, c.name, c.timestamp, c.timestamp, c.tool_use_id);
    if (c.tool_use_id) callOf.set(c.tool_use_id, { ...c, tool_use_id: c.tool_use_id });
  }
  for (const c of listForkedSpans(db, { fromTs: range.from, toTs: range.to, project: range.project })) {
    const turn = `${c.session_id}\u0000${c.turn_id}`;
    const g = byTurn.get(turn);
    if (!g) continue;
    use(g, 'skill', c.name, Math.max(c.after ?? 0, saidAt.get(turn)!), c.called_at, c.tool_use_id);
    callOf.set(c.tool_use_id, { ...c, timestamp: c.called_at });
  }
  const of = (g: (typeof groups)[number]) => ({ session_id: g.session_id, turn_id: g.turn_id, at: g.at, origin: g.origin });
  // 묶음은 본문을 풀어야 안다. 두 문서를 함께 쓴 요청에서, 차례를 정하는 부름만 찾는다.
  const deciding = [...usesOf.values()].map(firstUses).filter((first) => first.size > 1).flatMap((first) => [...first.values()].flatMap((u) => callOf.get(u.tool_use_id ?? '') ?? []));
  const pairs = buildPairs(groups.map((g) => ({ ...of(g), uses: usesOf.get(g)! })), listCallBatches(db, deciding));
  const flow = buildFlow({
    groups: groups.map((g) => ({ ...of(g), calls: callsOf.get(g)! })),
    verdicts: judged.turns.filter((t) => t.doc !== '' && !(t.verdict === 'manual' && judged.uncounted.has(t.doc))),
    ruledDocs: new Set(judged.result.rules.map((r) => r.doc)),
  });
  return { flow, pairs };
}

/** 결과 캐시 상한 — 기간(from·to)마다 키가 달라 두면 계속 쌓인다. 결과 하나가 큰 프로젝트에서 약 0.6MB 다. */
const CACHE_MAX = 16;
/** 최근에 읽은 순서로 둔다(맨 앞이 가장 오래됨). until = 이 시각까지는 다시 계산하지 않는다. unread = 규칙을 다 읽지 못한 결과가 이어진 횟수(0 = 다 읽은 값). */
const cache = new Map<string, { until: number; unread: number; value: DocsHealthResult }>();

/**
 * 결과를 캐시에 넣는다. 수명은 계산을 띄운 시각(now)부터 센다(계산이 길어도 그 사이 바뀐 기록을 놓친 값이라 보수적으로).
 * 규칙을 다 읽지 못한 값은 계산이 끝난 때부터 짧게만 둔다 — 파일 열기는 잠깐 거부됐다가 곧 되는 일이 많다.
 */
function remember(cacheKey: string, value: DocsHealthResult, now: number, elapsedMs: number): void {
  const unread = value.rules_unread ? (cache.get(cacheKey)?.unread ?? 0) + 1 : 0;
  const until = unread === 0
    ? now + DOCS_HEALTH_CACHE_TTL_MS
    : now + elapsedMs + unreadRetryMs(unread);
  cache.delete(cacheKey);
  cache.set(cacheKey, { until, unread, value });
  // 계산 중인 것은 곧 다시 쓰이고 못 읽은 횟수도 이어 세야 해서 버리지 않는다.
  for (const key of cache.keys()) {
    if (cache.size <= CACHE_MAX) break;
    if (key !== cacheKey && !inflight.has(key)) cache.delete(key);
  }
}

/** 캐시에서 찾고, 찾으면 최근에 읽은 것으로 옮긴다. */
function recall(cacheKey: string): { until: number; unread: number; value: DocsHealthResult } | undefined {
  const hit = cache.get(cacheKey);
  if (hit) {
    cache.delete(cacheKey);
    cache.set(cacheKey, hit);
  }
  return hit;
}

/** 테스트·설정 변경용 결과 캐시 비우기. 푼 Bash 명령 메모는 원본이 바뀌지 않으므로 그대로 둔다. */
export function clearDocsHealthCache(): void {
  cache.clear();
  inflight.clear();
  failures.clear();
}

// -----------------------------------------------------------------------------
// 계산 실행기 — 메인 스레드 밖 계산(5.0.0 막음: 동기 계산이 이벤트 루프를 막아 /api/status 까지 수 초 멈췄다)
// -----------------------------------------------------------------------------
// 운영은 runtime/lifecycle.ts 가 Bun Worker 실행기(docs-health/worker-runner.ts)를 넣는다. 실행기가 있으면 그것이 실패해도
// 메인 스레드에서 대신 계산하지 않고 failed 를 돌려준다. 넣지 않으면(서버 없이 라우터만 부를 때) 요청 안에서 동기로 계산한다.

/** 문서 건강을 메인 스레드 밖에서 계산하는 실행기. DB 는 실행기가 따로 연다(Worker 는 읽기 전용 핸들). */
export interface DocsHealthRunner {
  compute(range: DocsHealthRange, now: number): Promise<DocsHealthResult>;
  /** false 면 지금은 계산을 맡길 수 없다(죽은 Worker 를 다시 띄우기 전, 서버 정지 중). 없으면 늘 맡길 수 있다. */
  isUsable?(): boolean;
  /** 턴 단위 히트 요약 행(5.1 E4)을 메인 스레드 밖에서 판정한다. */
  computeTurnHits(range: DocsHealthRange, now: number): Promise<TurnHits>;
  /** 허브 실측용 집계(hub-measure/service) — 같은 Worker 를 쓴다. */
  measure?<O extends MeasureOp>(op: O, query: MeasureQuery): Promise<MeasureResults[O]>;
  /** 세션 하나의 턴별 놓침(hit-rate/session-misses) — 규칙 파일을 읽으므로 메인 스레드에서 계산하지 않는다. */
  sessionMisses?(sessionId: string, now: number): Promise<SessionMissesData>;
  /** 문서 하나의 프로젝트 비교(docs-health/doc-projects) — 위와 같은 이유. */
  docProjects?(docId: number, range: DocsHealthRange, misses: ProjectMisses, now: number): Promise<DocProjectsData>;
  /** 「다듬기」의 문서 쪽(trim/docs) — 위와 같은 이유. */
  trimDocs?(input: TrimDocsInput, now: number): Promise<TrimDocs>;
  /** 「다듬기」의 후보였던 파일이 지금 있나. 위의 것과 달리 읽을 때마다 본다. */
  trimFates?(input: TrimFatesInput, now: number): Promise<Record<string, Fate>>;
}

/** 지금 계산을 맡길 수 있는 실행기. 없거나 다시 띄우기 전이면 null. */
export function activeDocsHealthRunner(): DocsHealthRunner | null {
  return runner && runner.isUsable?.() !== false ? runner : null;
}

let runner: DocsHealthRunner | null = null;
/** 같은 키의 계산은 한 번만 — 끝나면 지운다. */
const inflight = new Map<string, Promise<DocsHealthResult | null>>();
/** 값 없이 실패한 키 — 한 번 실패를 돌려준 뒤 지워, 다음 요청이 다시 계산을 띄운다. */
const failures = new Map<string, { at: number; error: string }>();
/**
 * 실패를 알려 줄 시간 — 계산을 기다리던 화면은 늦어도 10초 안에 다시 읽으므로(retryAfterMs 상한) 그보다 넉넉히 둔다.
 * 이보다 오래된 실패는 기다리던 화면이 없던 것(기동 뒤 예열 등)이라 버리고 새로 계산한다.
 */
export const FAILURE_NOTICE_MS = 30_000;
/** 직전 계산 시간(ms) — 지난 값을 보이는 동안 다시 읽을 간격. */
let lastComputeMs: number | null = null;
const DEFAULT_RETRY_AFTER_MS = 1_500;
/** 보일 값이 없을 때 다시 읽을 간격. 화면이 비어 있으니 끝나자마자 가까이 받게 한다. 계산을 새로 띄우지 않아 가볍다. */
const COMPUTING_RETRY_MS = 500;

/** 실행기를 넣는다. null = 동기 계산(기본). */
export function setDocsHealthRunner(next: DocsHealthRunner | null): void {
  runner = next;
}

/** 턴 단위 히트 요약 행 — 실행기가 있으면 거기서만 판정하고, 실패하면 그대로 던진다. 유지보수의 턴 요약 스냅샷이 쓴다. */
export async function judgeTurnHits(db: Database, range: DocsHealthRange, now: number): Promise<TurnHits> {
  return runner ? runner.computeTurnHits(range, now) : computeTurnHits(db, range, now);
}

export type DocsHealthState =
  | { status: 'ready'; value: DocsHealthResult; cached: boolean }
  | { status: 'stale'; value: DocsHealthResult; retryAfterMs: number }
  | { status: 'computing'; retryAfterMs: number }
  | { status: 'failed'; error: string };

function retryAfterMs(): number {
  return lastComputeMs !== null ? Math.max(500, Math.min(10_000, Math.round(lastComputeMs))) : DEFAULT_RETRY_AFTER_MS;
}

function kick(db: Database, active: DocsHealthRunner, cacheKey: string, range: DocsHealthRange, now: number): void {
  if (inflight.has(cacheKey)) return;
  const started = Date.now();
  const job = active
    .compute(range, now)
    .then((value) => {
      lastComputeMs = Date.now() - started;
      remember(cacheKey, value, now, lastComputeMs);
      failures.delete(cacheKey);
      try {
        keepList(db, value);
      } catch (err) {
        logVerbose(`[docs-health] list not kept: ${err instanceof Error ? err.message : String(err)}`);
      }
      return value;
    })
    .catch((err: unknown) => {
      const error = err instanceof Error ? err.message : String(err);
      failures.set(cacheKey, { at: Date.now(), error });
      logVerbose(`[docs-health] background compute failed: ${error}`);
      return null;
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });
  inflight.set(cacheKey, job);
}

/** 지금 도는 셈. 실패하면 null 로 끝난다. */
export const docsHealthJob = (cacheKey: string): Promise<DocsHealthResult | null> | undefined => inflight.get(cacheKey);

/**
 * 문서 건강 상태 — 라우트·예열이 쓴다.
 *  - 캐시가 신선하면 ready(cached). 읽지 못한 규칙이 있는 값이면 stale 로 주고, 정한 시각이 지나야 다시 계산한다.
 *  - 비동기 실행기: 옛 값이 있으면 stale 로 바로 주고 배경에서 다시 계산, 없으면 계산을 띄우고 computing.
 *    값 없이 실패했으면 failed 를 한 번 돌려주고(오래된 실패는 버리고 다시 계산), 실행기가 다시 뜨기 전이면 계속 failed.
 *  - 실행기가 없으면 동기로 계산해 ready.
 */
export function getDocsHealthState(
  db: Database,
  cacheKey: string,
  range: DocsHealthRange,
  now = Date.now(),
): DocsHealthState {
  const hit = recall(cacheKey);
  if (hit && now < hit.until) {
    if (hit.unread === 0) return { status: 'ready', value: hit.value, cached: true };
    return { status: 'stale', value: hit.value, retryAfterMs: Math.max(500, hit.until - now) };
  }
  if (!runner) {
    const { value, cached } = getDocsHealth(db, cacheKey, range, now);
    return { status: 'ready', value, cached };
  }
  const active = activeDocsHealthRunner();
  if (hit) {
    if (active) kick(db, active, cacheKey, range, now);
    return { status: 'stale', value: hit.value, retryAfterMs: retryAfterMs() };
  }
  const failed = failures.get(cacheKey);
  if (failed !== undefined && !inflight.has(cacheKey)) {
    failures.delete(cacheKey);
    if (now - failed.at < FAILURE_NOTICE_MS) return { status: 'failed', error: failed.error };
  }
  if (!active) return { status: 'failed', error: 'docs-health worker is not running' };
  kick(db, active, cacheKey, range, now);
  return { status: 'computing', retryAfterMs: COMPUTING_RETRY_MS };
}

// -----------------------------------------------------------------------------
// 푼 Bash 명령 메모 — 콜드 응답 시간(ADR-009 5)
// -----------------------------------------------------------------------------
// 30일 기간이면 잘린 Bash 행(앞 80자 넘는 명령)이 1만 행을 넘고, 그 payload 를 읽어 푸는 것이 계산의 대부분이다
// (샌드박스 사본 실측: 10,265행). payload 행은 쓰고 나면 바뀌지 않으므로 푼 결과를 요청 id 로 기억해,
// 결과 캐시(5분)가 지난 뒤 다시 계산할 때는 새로 생긴 행만 푼다. TTL 은 메모리 상한용이다.
// DB 마다 따로 둔다 — 테스트처럼 같은 요청 id 를 쓰는 다른 DB 가 섞이지 않게.
const DECODED_MEMO_TTL_MS = 60 * 60 * 1000;
type DecodedBash = { command: string | null; cwd: string | null } | null;
const decodedMemo = new WeakMap<Database, Map<string, { at: number; value: DecodedBash }>>();

function loadBashCommandsMemo(db: Database, ids: string[], now: number): Map<string, DecodedBash> {
  let memo = decodedMemo.get(db);
  if (!memo) decodedMemo.set(db, (memo = new Map()));
  for (const [id, m] of memo) if (now - m.at >= DECODED_MEMO_TTL_MS) memo.delete(id);
  const missing = ids.filter((id) => !memo!.has(id));
  const fresh = loadBashCommands(db, missing);
  for (const id of missing) memo.set(id, { at: now, value: fresh.get(id) ?? null });
  return new Map(ids.map((id) => [id, memo!.get(id)!.value]));
}

function safeRealpath(p: string): string | null {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// 규칙 파일 읽기 — 「없음」과 「읽지 못함」을 나눈다
// -----------------------------------------------------------------------------
// 있는 파일도 열기가 가끔 거부되는 기계가 있다(macOS EPERM). 그것을 「없음」으로 보면 규칙이 조용히 빠져 놓침이 0 으로 보인다.
// 그래서 없다고 답한 것만 없음으로 보고, 다른 오류면 직전 답(내용 또는 없음)을 쓴다. 직전 답도 없으면 경고를 남긴다.

/** 파일·폴더가 없다는 오류인가. ENOTDIR 은 경로 중간이 폴더가 아니라 그 아래에 있을 수 없다는 뜻이고, 이름이 너무 긴 것도 있을 수 없다. */
function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG';
}

/** 직전 답도 없이 읽지 못한 경로 — 계산마다 되풀이하지 않게 한 번만 알리고, 읽히면 지운다. */
const unreadPaths = new Set<string>();
/** 직전 답 없이 읽지 못한 횟수 — 뿌리 하나를 읽은 앞뒤 값이 다르면 그 뿌리의 규칙이 빠졌다(읽기는 동기라 섞이지 않는다). */
let unreadCount = 0;

/** 읽는 동안 읽지 못한 것이 있었나. 기다리지 않는 읽기만 준다 — 기다리는 동안에는 다른 읽기가 올린 수가 섞인다. */
export function withUnread<T>(read: () => T): { value: T; unread: boolean } {
  const before = unreadCount;
  const value = read();
  return { value, unread: unreadCount !== before };
}

/** 경로마다 마지막 답을 기억하는 읽기. 없으면 null, 다른 오류면 직전 답, 직전 답도 없으면 경고하고 null. */
function makeRuleRead<T>(read: (path: string, last: T | undefined) => T, lastByPath = new Map<string, T | null>()): (path: string) => T | null {
  return (path) => {
    const last = lastByPath.get(path);
    try {
      const value = read(path, last ?? undefined);
      lastByPath.set(path, value);
      unreadPaths.delete(path);
      return value;
    } catch (err) {
      if (isMissing(err)) {
        lastByPath.set(path, null);
        unreadPaths.delete(path);
        return null;
      }
      if (last !== undefined) return last;
      unreadCount++;
      if (!unreadPaths.has(path)) {
        unreadPaths.add(path);
        console.warn(`[docs-health] cannot read rule path, its rules are missing from the result: ${path} (${err instanceof Error ? err.message : String(err)})`);
      }
      return null;
    }
  };
}

/** 저장소 루트의 실제 경로. */
const realRootOf = makeRuleRead<string>((root) => realpathSync(root));

/** 규칙 폴더 아래 문서 목록. */
const ruleDirFiles = makeRuleRead<string[]>((dir) => {
  statSync(dir); // 폴더가 없으면 여기서 ENOENT — 훑는 중에 난 ENOENT(하위 폴더가 막 지워짐)와 섞지 않는다
  try {
    return [...new Glob('**/*.md').scanSync({ cwd: dir, followSymlinks: true, dot: true })].map((f) => join(dir, f));
  } catch (err) {
    throw new Error(`cannot list: ${err instanceof Error ? err.message : String(err)}`);
  }
});

interface DocFile { stamp: string; text: string; /** 문서 목록의 내용 해시와 같은 셈. 파일이 아니면 null. */ hash: string | null }
const docFiles = new Map<string, DocFile | null>();
const stampOf = (st: Stats): string => `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
const docFileOf = (stamp: string, bytes: Buffer): DocFile => ({ stamp, text: bytes.toString('utf8'), hash: createHash('sha256').update(bytes).digest('hex') });
/**
 * 규칙 파일의 글. 바뀌지 않은 파일(stamp 가 같음)은 다시 열지 않는다 — 파일 하나를 여는 데 수십 ms 가 걸리는 기계가 있어
 * (실시간 검사) 뿌리 수십 개의 파일 수백 개를 매번 열면 계산보다 읽기가 오래 걸린다. 모두 담아도 수 MB 다(848개 118만 자 실측).
 */
export const ruleFileText = makeRuleRead<DocFile>((path, last) => {
  const st = statSync(path);
  const stamp = stampOf(st);
  if (last?.stamp === stamp) return last;
  return st.isFile() ? docFileOf(stamp, readFileSync(path)) : { stamp, text: '', hash: null };
}, docFiles);

/** 여는 데 드는 것은 거의 기다림이라 나란히 열면 짧다. 더 늘려도 거의 줄지 않는다. */
const OPEN_AT_ONCE = 8;
/**
 * 담아 둔 글이 없거나 바뀐 파일을 나란히 열어 담는다. 열지 못한 것은 적지 않는다 — 없는지 읽지 못했는지는 ruleFileText 가 다시 열어 보고 가른다.
 * @param opened 하나를 열 때마다. 오래 걸려도 멈춘 것이 아님을 알린다.
 */
export async function openDocFiles(paths: Iterable<string>, opened: () => void): Promise<void> {
  const left = new Set(paths).values();
  const open = async (): Promise<void> => {
    for (const path of left) {
      try {
        const st = statSync(path);
        const stamp = stampOf(st);
        if (st.isFile() && docFiles.get(path)?.stamp !== stamp) docFiles.set(path, docFileOf(stamp, await readFile(path)));
      } catch { /* ruleFileText 가 가른다 */ }
      opened();
    }
  };
  await Promise.all(Array.from({ length: OPEN_AT_ONCE }, open));
}

/** 스킬은 그 폴더의 .md 까지. */
const withSkillFolders = (files: Iterable<string>): string[] =>
  [...files].flatMap((file) => (basename(file) === 'SKILL.md' ? (ruleDirFiles(dirname(file)) ?? []).filter((p) => !p.includes('/node_modules/')) : [file]));

/** 한 뿌리에서 읽을 규칙 파일의 글(있는 것만). */
function* ruleTextsOf(root: string, source: 'projectSettings' | 'userSettings'): Generator<{ path: string; text: string }> {
  const base = source === 'userSettings' ? root : join(root, '.claude');
  const files = source === 'userSettings' ? [join(root, 'CLAUDE.md')] : [join(root, 'CLAUDE.md'), join(base, 'CLAUDE.md')];
  for (const path of [...files, ...(ruleDirFiles(join(base, 'rules')) ?? [])]) {
    const file = ruleFileText(path);
    if (file) yield { path, text: file.text };
  }
}

/** 규칙 글에서 `@경로` 로 불러온 것. */
const IMPORT = /(?:^|\s)@([^\s`"'<>()]+)/g;
/** 불러온 글이 또 불러온 것을 몇 겹까지 따라가나. */
const IMPORT_DEPTH = 5;
const importsIn = (path: string, text: string): string[] => [...text.matchAll(IMPORT)].map(([, to]) => {
  const at = to!.replace(/[.,;:]+$/, '');
  return at.startsWith('~/') ? join(homedir(), at.slice(2)) : resolve(dirname(path), at);
});

/**
 * 다른 문서의 이름이 나올 수 있는 글: 규칙과 CLAUDE.md, 최근 30일에 실린 하위 폴더의 CLAUDE.md, 그 글들이 @ 로 불러온 것,
 * 그리고 files 의 문서. 스킬은 그 폴더의 .md 까지 본다.
 * unread: 있는데 읽지 못한 것이 있다. 이때는 「어디에도 안 나온다」고 말할 수 없다.
 */
export async function readDocTexts(db: Database, files: Iterable<string>, now: number, opened: () => void): Promise<{ texts: Array<{ path: string; text: string }>; unread: boolean }> {
  const { value: own, unread: foldersUnread } = withUnread(() => withSkillFolders(files));
  const loaded = listLoadedRulePaths(db, useWindowStart(now));
  await openDocFiles([...loaded, ...own], opened);
  const texts = new Map<string, string>();
  const addRule = (path: string, text: string | undefined, depth = 0): void => {
    if (text === undefined || texts.has(path)) return;
    texts.set(path, text);
    if (depth < IMPORT_DEPTH) for (const to of importsIn(path, text)) addRule(to, ruleFileText(to)?.text, depth + 1);
  };
  const { unread } = withUnread(() => {
    for (const { source, root } of listRuleRoots(db)) for (const { path, text } of ruleTextsOf(root, source)) addRule(path, text);
    for (const path of loaded) addRule(path, ruleFileText(path)?.text);
    for (const path of own) {
      const read = ruleFileText(path);
      if (read) texts.set(path, read.text);
    }
  });
  return { texts: [...texts].map(([path, text]) => ({ path, text })), unread: foldersUnread || unread };
}

export interface CollectedRules {
  rules: HitRule[];
  /** 규칙 파일을 다 읽지 못한 뿌리 — 규칙의 repo_root 와 같은 값(null = 사용자 전역 문서). 여기 없는 뿌리에 규칙이 없으면 정말 없다. */
  unread_roots: Set<string | null>;
}

/** 카탈로그 뿌리들의 규칙 파일에서 규칙을 뽑고, 같은 (문서, 저장소) 는 서명을 합친다. */
export function collectRules(db: Database): CollectedRules {
  const knownDocNames = listMetaDocNames(db);
  const merged = new Map<string, HitRule>();
  const unreadRoots = new Set<string | null>();
  for (const { source, root } of listRuleRoots(db)) {
    const unreadBefore = unreadCount;
    const repoRoot = source === 'userSettings' ? null : realRootOf(root);
    if (source === 'projectSettings' && repoRoot === null) {
      if (unreadCount !== unreadBefore) unreadRoots.add(root);
      continue; // 사라졌거나 읽지 못한 프로젝트
    }
    for (const { path, text } of ruleTextsOf(root, source)) {
      for (const r of extractRules(text, { sourceFile: path, repoRoot, knownDocNames })) {
        const key = `${r.doc}\u0000${r.repo_root ?? ''}`;
        const prev = merged.get(key);
        if (!prev) merged.set(key, r);
        else for (const s of r.signatures) if (!prev.signatures.includes(s)) prev.signatures.push(s);
      }
    }
    if (unreadCount !== unreadBefore) unreadRoots.add(repoRoot);
  }
  return { rules: [...merged.values()], unread_roots: unreadRoots };
}

/** 디렉터리 → 저장소 루트(위로 올라가며 `.git` 이 있는 첫 폴더, realpath). 경로가 없으면 null. 호출 안에서 캐시. */
function makeGitRootOf(): (dir: string) => string | null {
  const memo = new Map<string, string | null>();
  return (dir: string) => {
    if (memo.has(dir)) return memo.get(dir)!;
    let found: string | null = null;
    const real = safeRealpath(dir);
    if (real !== null) {
      for (let d = real; ; d = dirname(d)) {
        if (existsSync(join(d, '.git'))) {
          found = d;
          break;
        }
        if (dirname(d) === d) break;
      }
    }
    memo.set(dir, found);
    return found;
  };
}

/** 조회 시 계산. 캐시를 보지 않는다 — 라우트는 getDocsHealth 를 쓴다. */
export function computeRuleMisses(db: Database, range: DocsHealthRange, now: number = Date.now()): RuleMissesResult {
  return judgeRange(db, range, now).result;
}

/** 묶음별 판정 행. rules_unread = 읽지 못해 빠진 규칙이 있어 행이 모자라거나 판정이 틀릴 수 있다. */
export interface TurnHits {
  rows: TurnHitSummaryRow[];
  rules_unread: boolean;
  /** 명령 이름 하나뿐인 규칙의 문서(isBroadRule). */
  broad: string[];
}

/**
 * 묶음별 판정(5.1 E4 턴 단위 히트 요약) — 응답(computeRuleMisses)과 같은 판정에서 나온다(복제하지 않는다).
 * 놓침을 세지 않는 문서의 manual 행은 남기지 않는다.
 */
export function computeTurnHits(db: Database, range: DocsHealthRange, now: number = Date.now()): TurnHits {
  return turnHitsOf(judgeRange(db, range, now));
}

function turnHitsOf({ turns, uncounted, rules_unread, result: { rule_hits } }: ReturnType<typeof judgeRange>): TurnHits {
  const rows = turns
    .filter((t) => !(t.verdict === 'manual' && uncounted.has(t.doc)))
    .map((t) => ({
      session_id: t.session_id, turn_id: t.turn_id, turn_at: t.at, origin: t.origin,
      doc: t.doc, kind: t.kind, verdict: t.verdict, held_why: t.held_why, forked: t.forked, excerpt: t.excerpt,
    }));
  return { rows, rules_unread, broad: rule_hits.filter((h) => h.broad).map((h) => h.doc) };
}

/** 압축이 다시 실은 것은 바뀌지 않는다. Worker 가 같은 DB 를 계속 열어 두므로 한 번 본 것은 다시 풀지 않는다. */
const reloadedMemo = new WeakMap<Database, Map<string, ReadonlySet<string>>>();

const reloadedIn = (db: Database): JudgeDeps['reloaded'] => (sessionId, compaction, before) => {
  let memo = reloadedMemo.get(db);
  if (!memo) reloadedMemo.set(db, (memo = new Map()));
  const key = `${sessionId} ${compaction.at}`;
  const known = memo.get(key) ?? listReloadedSkills(db, sessionId, compaction, before) ?? reloadedInTranscript(db, sessionId, compaction, before);
  if (known) memo.set(key, known);
  return known;
};

/**
 * 규칙 판정. 「사용되지 않음」을 내보내는 모든 곳(첫 화면, 상세의 목록, 함께 사용된 문서, 저장하는 판정)이 여기서 갈라진다.
 * uncounted 는 놓침을 세지 않는 문서다: 모델이 부를 수 없는 것(K2)과, 명령 이름 하나뿐인 규칙(isBroadRule — 다른 일을 한 것까지 맞는다).
 */
function judgeRange(
  db: Database,
  range: DocsHealthRange,
  now: number,
): { result: RuleMissesResult; turns: TurnVerdict[]; uncounted: ReadonlySet<string>; prompts: JudgePrompt[]; rules_unread: boolean; missed: MissedTurns; ranCommands: () => Generator<string> } {
  const { rules, unread_roots } = collectRules(db);
  const rules_unread = unread_roots.size > 0;
  const manualOnly = listManualOnlyDocNames(db);
  const events = listHitRateEvents(db, { fromTs: range.from, toTs: range.to, project: range.project, sessionId: range.session });

  const prompts = events.prompts.map((p) => ({
    session_id: p.session_id,
    turn_id: p.turn_id,
    timestamp: p.timestamp,
    ...promptInputOf(p, p.text),
    direct_doc: directDocOfPrompt(p.slash_command, p.text),
  }));

  const matcher = makeSignatureMatcher(rules.flatMap((r) => r.signatures));
  const visibleMatch = (cmd: string): boolean => matcher(cmd) !== null;
  // 이미 아는 원문: tool_command(Migration 082) 또는 잘리지 않은 앞 80자. 상한(4,096자)에 닿은 원문은 뒤가 잘렸을 수 있어 모름.
  const knownCommand = (b: (typeof events.other_bash)[number]): string | null =>
    b.command !== null && b.command.length < TOOL_COMMAND_MAX ? b.command : b.truncated ? null : b.detail;
  // payload 를 풀 행: 원문을 모르는 행(082 이전·채우기 전) + 원문에 서명이 맞은 행(저장소 판정에 cwd 가 필요).
  //   원문을 알고 서명이 없는 행은 판정에 쓰이지 않아 풀지 않는다 — 콜드 계산의 행마다 payload 조회를 없앤다.
  const toDecode = rules.length === 0 ? [] : events.bash.filter((b) => {
    const known = knownCommand(b);
    return known === null || visibleMatch(known);
  });
  const decoded = loadBashCommandsMemo(db, toDecode.map((b) => b.id), now);
  const commands: JudgeCommand[] = toDecode.map((b) => {
    const d = decoded.get(b.id);
    // 원문을 못 풀면 아는 원문, 그것도 없으면 보이는 앞부분만(서명이 보이면 cwd 없이 → 보류), 안 보이면 판정에 쓰지 않는다.
    const command = d?.command ?? knownCommand(b) ?? b.command ?? (visibleMatch(b.detail) ? b.detail : null);
    return { session_id: b.session_id, turn_id: b.turn_id, timestamp: b.timestamp, command, cwd: d?.cwd ?? null };
  });

  const ruled = new Set(rules.map((r) => r.doc));
  const earlier = ruled.size === 0 ? [] : listEarlierCalls(db, range.from, prompts.map((p) => p.session_id)).filter((c) => c.kind !== 'agent' && ruled.has(c.name));
  const calledIn = (calls: ReadonlyArray<{ session_id: string; name: string | null }>): string[] => calls.filter((c) => c.name !== null && ruled.has(c.name)).map((c) => c.session_id);
  const compactionSessions = new Set(calledIn([...events.skills, ...earlier, ...prompts.map((p) => ({ session_id: p.session_id, name: p.direct_doc }))]));
  const judged = judgeRuleMisses(
    {
      prompts, skills: events.skills, commands, earlier,
      compactions: [
        ...listCompactionTimes(db, { fromTs: range.from, toTs: range.to }, compactionSessions),
        ...listCompactionTimes(db, { fromTs: earlier.reduce((at, c) => Math.min(at, c.at), range.from), toTs: range.from - 1 }, calledIn(earlier)),
      ],
    },
    rules,
    { gitRootOf: makeGitRootOf(), homeDir: homedir(), knownFrom: rawKeptFrom(db), reloaded: reloadedIn(db) },
  );
  const uncounted = new Set([...manualOnly, ...judged.docs.filter((h) => isBroadRule(h.signatures)).map((h) => h.doc)]);
  const missed: MissedTurns = {};
  for (const { doc, verdict, session_id, turn_id, at } of judged.turns) {
    if (verdict === 'manual' && !uncounted.has(doc)) (missed[doc] ??= []).push({ session_id, turn_id, at });
  }
  /** 기간 안에 돌린 명령 모두. 잘린 것은 원문을 푼다. */
  function* ranCommands(): Generator<string> {
    const rows = [...events.bash, ...events.other_bash];
    const whole = loadBashCommandsMemo(db, rows.filter((b) => knownCommand(b) === null).map((b) => b.id), now);
    for (const b of rows) yield whole.get(b.id)?.command ?? b.command ?? b.detail;
  }
  return { turns: judged.turns, uncounted, prompts, rules_unread, missed, ranCommands, result: {
    range: { from: range.from, to: range.to },
    rules: rules.map((r) => ({ ...r, broad: isBroadRule(r.signatures), auto_invocable: !manualOnly.has(r.doc) })),
    rule_hits: judged.docs.map((h) => {
      const flags = { broad: isBroadRule(h.signatures), auto_invocable: !manualOnly.has(h.doc) };
      if (!uncounted.has(h.doc)) return { ...h, ...flags, missed_days: daysOf(missed[h.doc] ?? []) };
      // 넓은 규칙의 근거는 사람이 하나씩 판정하는 사례(doc-cases)가 쓴다.
      return { ...h, ...flags, manual_turns: 0, hit_rate: null, evidence: flags.auto_invocable ? h.evidence : [], missed_days: [] };
    }),
    rule_summary: {
      ...judged.summary,
      decoded_commands: toDecode.length,
      decoded_prompts: events.decoded_prompts,
      compaction_sessions: compactionSessions.size,
    },
  } };
}

const daysOf = (turns: ReadonlyArray<{ at: number }>): Array<{ date: string; n: number }> => {
  const days = new Map<string, number>();
  for (const { at } of turns) {
    const date = new Date(at).toLocaleDateString('en-CA');
    days.set(date, (days.get(date) ?? 0) + 1);
  }
  return [...days].map(([date, n]) => ({ date, n })).sort((a, b) => (a.date < b.date ? -1 : 1));
};

/**
 * 문서 건강 응답 — 규칙 기반 놓침을 계산하고 문서 건강 개요(docs-health/overview)를 더해 함께 캐시한다.
 * 캐시 키는 요청 매개변수 그대로(기본 기간이면 'default') — 기본 기간은 매 요청 `to=now` 라 값으로 키를 만들면 늘 빗나간다.
 * 캐시된 값은 계산한 시점의 range 를 그대로 담는다.
 */
export function getDocsHealth(
  db: Database,
  cacheKey: string,
  range: DocsHealthRange,
  now = Date.now(),
): { value: DocsHealthResult; cached: boolean } {
  const hit = recall(cacheKey);
  if (hit && now < hit.until) return { value: hit.value, cached: true };
  const started = Date.now();
  const value = computeDocsHealth(db, range, now);
  remember(cacheKey, value, now, Date.now() - started);
  return { value, cached: false };
}
