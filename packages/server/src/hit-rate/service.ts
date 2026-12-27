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

import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { Glob } from 'bun';
import type { Database } from 'bun:sqlite';
import { logVerbose, getEventsByTypesInRange, type HitRateSkillRow, listFlowCalls, listHitRateEvents, listManualOnlyDocNames, listMetaDocNames, listRuleRoots, loadBashCommands, type MeasureQuery, TOOL_COMMAND_MAX, type TurnHitSummaryRow } from '@spyglass/storage';
import { extractRules, isBroadRule, matchSignature, type HitRule } from './rules';
import { buildGroups, judgeRuleMisses, type JudgeCommand, type JudgeCompaction, type JudgePrompt, type JudgeResult, type RuleHit, type TurnVerdict } from './judge';
import { buildFlow, type DocsFlowResult, type FlowCall, type FlowDocKind } from '../docs-health/flow';
import { classifyPromptOrigin, type PromptOrigin } from '../hook/prompt-origin';
import { directDocOfPrompt } from './direct-call';
import { buildDocsOverview, mergeDocsHealth, type DocsOverview } from '../docs-health/overview';
import { attachMissCandidates, computeMissCandidates } from './miss-service';
import type { MissCandidatesResult } from './miss-candidates';
import type { MeasureOp, MeasureResults } from '../hub-measure/service';

export const DOCS_HEALTH_CACHE_TTL_MS = 5 * 60 * 1000;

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
   * broad: 서명이 모두 한 단어인 규칙(isBroadRule) — 손볼 문서 수·순위에서 뺀다.
   * auto_invocable: false 면 자동 호출 대상이 아닌 문서(K2) — rule_hits 의 놓침을 세지 않는다.
   */
  rules: Array<HitRule & { broad: boolean; auto_invocable: boolean }>;
  rule_hits: Array<RuleHit & { broad: boolean; auto_invocable: boolean }>;
  rule_summary: JudgeResult['summary'] & {
    /** payload 를 풀어 원문을 본 Bash 행 수(응답 시간 진단용). */
    decoded_commands: number;
    /** 원문을 푼 프롬프트 행 수 — 출처(078)가 저장된 행은 풀지 않는다. */
    decoded_prompts: number;
    /** 압축 이벤트를 읽은 세션 수 — 규칙 스킬을 부른 세션만 읽는다. */
    compaction_sessions: number;
  };
}

/**
 * 문서 건강 계산 결과 — 규칙 기반 놓침(HR2) 필드 + 문서 건강 필드 + 설명 매칭 놓침 후보(HR3a, 5.1).
 * `miss` 는 GET /api/docs-health/docs/:docId/cases 가 쓰는 서버 안 값이다 — /api/docs-health 응답에서는 뺀다(원문 발췌가 들어 있다).
 * `flow` 는 연계 흐름(HR4) — GET /api/docs-health/flow·/flow/evidence 가 쓰고 /api/docs-health 응답에서는 뺀다.
 */
export type DocsHealthResult = RuleMissesResult & DocsOverview & { miss: MissCandidatesResult; flow: DocsFlowResult };

/** 문서 건강 한 번 계산(캐시 없음) — 동기 경로(getDocsHealth)와 Worker(docs-health/compute-worker)가 같이 쓴다. */
export function computeDocsHealth(db: Database, range: DocsHealthRange, now: number = Date.now()): DocsHealthResult {
  const judged = judgeRange(db, range, now);
  const merged = mergeDocsHealth(judged.result, buildDocsOverview(db, range, now));
  return { ...attachMissCandidates(merged, computeMissCandidates(db, range)), flow: computeDocsFlow(db, range, judged, merged.docs) };
}

/**
 * 연계 흐름(5.1 HR4) — 규칙 판정과 같은 묶음(judge buildGroups, K8)·같은 묶음별 판정(K11 손 실행)으로 센다.
 * 직접 호출(`/이름`)은 그 묶음 첫 프롬프트 시각의 호출로 본다. 종류는 카탈로그에 그 이름의 명령이 있으면 command, 아니면 skill.
 */
function computeDocsFlow(
  db: Database,
  range: DocsHealthRange,
  judged: { turns: TurnVerdict[]; manualOnly: Set<string>; prompts: JudgePrompt[]; result: RuleMissesResult },
  docs: ReadonlyArray<{ kind: string; name: string }>,
): DocsFlowResult {
  const { groups, byTurn } = buildGroups(judged.prompts);
  const commands = new Set(docs.filter((d) => d.kind === 'command').map((d) => d.name));
  const callsOf = new Map<object, FlowCall[]>(groups.map((g) => [g, []]));
  for (const p of judged.prompts) {
    if (!p.direct_doc) continue;
    const g = byTurn.get(`${p.session_id}\u0000${p.turn_id}`);
    const kind: FlowDocKind = commands.has(p.direct_doc) ? 'command' : 'skill';
    if (g) callsOf.get(g)!.push({ kind, name: p.direct_doc, timestamp: p.timestamp, tool_use_id: null, parent_tool_use_id: null });
  }
  for (const c of listFlowCalls(db, { fromTs: range.from, toTs: range.to, project: range.project })) {
    const g = byTurn.get(`${c.session_id}\u0000${c.turn_id}`);
    if (g) callsOf.get(g)!.push({ kind: c.kind, name: c.name, timestamp: c.timestamp, tool_use_id: c.tool_use_id, parent_tool_use_id: c.parent_tool_use_id });
  }
  return buildFlow({
    groups: groups.map((g) => ({ session_id: g.session_id, turn_id: g.turn_id, at: g.at, origin: g.origin, calls: callsOf.get(g)! })),
    // 자동 호출 대상이 아닌 문서(K2)의 놓침은 세지 않는다 — 개요·E4 와 같다.
    verdicts: judged.turns.filter((t) => t.doc !== '' && !(t.verdict === 'manual' && judged.manualOnly.has(t.doc))),
    ruledDocs: new Set(judged.result.rules.map((r) => r.doc)),
  });
}

const cache = new Map<string, { at: number; value: DocsHealthResult }>();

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
  computeTurnHits(range: DocsHealthRange, now: number): Promise<TurnHitSummaryRow[]>;
  /** 허브 실측용 집계(hub-measure/service) — 같은 Worker 를 쓴다. */
  measure?<O extends MeasureOp>(op: O, query: MeasureQuery): Promise<MeasureResults[O]>;
}

/** 지금 계산을 맡길 수 있는 실행기. 없거나 다시 띄우기 전이면 null. */
export function activeDocsHealthRunner(): DocsHealthRunner | null {
  return runner && runner.isUsable?.() !== false ? runner : null;
}

let runner: DocsHealthRunner | null = null;
/** 같은 키의 계산은 한 번만 — 끝나면 지운다. */
const inflight = new Map<string, Promise<void>>();
/** 값 없이 실패한 키 — 한 번 실패를 돌려준 뒤 지워, 다음 요청이 다시 계산을 띄운다. */
const failures = new Map<string, string>();
/** 직전 계산 시간(ms) — 계산 중 응답의 다시 읽기 간격 추정. */
let lastComputeMs: number | null = null;
const DEFAULT_RETRY_AFTER_MS = 1_500;

/** 실행기를 넣는다. null = 동기 계산(기본). */
export function setDocsHealthRunner(next: DocsHealthRunner | null): void {
  runner = next;
}

/** 턴 단위 히트 요약 행 — 실행기가 있으면 거기서만 판정하고, 실패하면 그대로 던진다. 유지보수의 턴 요약 스냅샷이 쓴다. */
export async function judgeTurnHits(db: Database, range: DocsHealthRange, now: number): Promise<TurnHitSummaryRow[]> {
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

function kick(active: DocsHealthRunner, cacheKey: string, range: DocsHealthRange, now: number): void {
  if (inflight.has(cacheKey)) return;
  const started = Date.now();
  const job = active
    .compute(range, now)
    .then((value) => {
      // 신선도는 계산을 띄운 요청 시각부터 센다(계산이 길어도 그 사이 바뀐 기록을 놓친 값이라 보수적으로).
      cache.set(cacheKey, { at: now, value });
      failures.delete(cacheKey);
      lastComputeMs = Date.now() - started;
    })
    .catch((err: unknown) => {
      failures.set(cacheKey, err instanceof Error ? err.message : String(err));
      logVerbose(`[docs-health] background compute failed: ${failures.get(cacheKey)}`);
    })
    .finally(() => {
      inflight.delete(cacheKey);
    });
  inflight.set(cacheKey, job);
}

/**
 * 문서 건강 상태 — 라우트·예열이 쓴다.
 *  - 캐시가 신선하면 ready(cached).
 *  - 비동기 실행기: 옛 값이 있으면 stale 로 바로 주고 배경에서 다시 계산, 없으면 계산을 띄우고 computing.
 *    값 없이 실패했으면 failed 를 한 번 돌려주고, 실행기가 다시 뜨기 전이면 계속 failed.
 *  - 실행기가 없으면 동기로 계산해 ready.
 */
export function getDocsHealthState(
  db: Database,
  cacheKey: string,
  range: DocsHealthRange,
  now = Date.now(),
): DocsHealthState {
  const hit = cache.get(cacheKey);
  if (hit && now - hit.at < DOCS_HEALTH_CACHE_TTL_MS) return { status: 'ready', value: hit.value, cached: true };
  if (!runner) {
    const { value, cached } = getDocsHealth(db, cacheKey, range, now);
    return { status: 'ready', value, cached };
  }
  const active = activeDocsHealthRunner();
  if (hit) {
    if (active) kick(active, cacheKey, range, now);
    return { status: 'stale', value: hit.value, retryAfterMs: retryAfterMs() };
  }
  const failed = failures.get(cacheKey);
  if (failed !== undefined && !inflight.has(cacheKey)) {
    failures.delete(cacheKey);
    return { status: 'failed', error: failed };
  }
  if (!active) return { status: 'failed', error: 'docs-health worker is not running' };
  kick(active, cacheKey, range, now);
  return { status: 'computing', retryAfterMs: retryAfterMs() };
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

/** 한 뿌리에서 읽을 규칙 파일 목록(있는 것만). */
function ruleFilesOf(root: string, source: 'projectSettings' | 'userSettings'): string[] {
  const base = source === 'userSettings' ? root : join(root, '.claude');
  const files = source === 'userSettings' ? [join(root, 'CLAUDE.md')] : [join(root, 'CLAUDE.md'), join(base, 'CLAUDE.md')];
  const rulesDir = join(base, 'rules');
  if (existsSync(rulesDir)) {
    for (const f of new Glob('**/*.md').scanSync({ cwd: rulesDir, followSymlinks: true, dot: true })) files.push(join(rulesDir, f));
  }
  return files.filter((f) => {
    try {
      return statSync(f).isFile();
    } catch {
      return false;
    }
  });
}

/** 카탈로그 뿌리들의 규칙 파일에서 규칙을 뽑고, 같은 (문서, 저장소) 는 서명을 합친다. */
export function collectRules(db: Database): HitRule[] {
  const knownDocNames = listMetaDocNames(db);
  const merged = new Map<string, HitRule>();
  for (const { source, root } of listRuleRoots(db)) {
    const repoRoot = source === 'userSettings' ? null : safeRealpath(root);
    if (source === 'projectSettings' && repoRoot === null) continue; // 사라진 프로젝트
    for (const file of ruleFilesOf(root, source)) {
      let text: string;
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const r of extractRules(text, { sourceFile: file, repoRoot, knownDocNames })) {
        const key = `${r.doc}\u0000${r.repo_root ?? ''}`;
        const prev = merged.get(key);
        if (!prev) merged.set(key, r);
        else for (const s of r.signatures) if (!prev.signatures.includes(s)) prev.signatures.push(s);
      }
    }
  }
  return [...merged.values()];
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

const ORIGINS: ReadonlySet<string> = new Set(['human', 'auto', 'unknown']);

/** 조회 시 계산. 캐시를 보지 않는다 — 라우트는 getDocsHealth 를 쓴다. */
export function computeRuleMisses(db: Database, range: DocsHealthRange, now: number = Date.now()): RuleMissesResult {
  return judgeRange(db, range, now).result;
}

/**
 * 묶음별 판정(5.1 E4 턴 단위 히트 요약) — 응답(computeRuleMisses)과 같은 판정에서 나온다(복제하지 않는다).
 * 자동 호출 대상이 아닌 문서(K2)의 놓침은 응답처럼 세지 않으므로 그 manual 행은 남기지 않는다.
 */
export function computeTurnHits(db: Database, range: DocsHealthRange, now: number = Date.now()): TurnHitSummaryRow[] {
  const { turns, manualOnly } = judgeRange(db, range, now);
  return turns
    .filter((t) => !(t.verdict === 'manual' && manualOnly.has(t.doc)))
    .map((t) => ({
      session_id: t.session_id, turn_id: t.turn_id, turn_at: t.at, origin: t.origin,
      doc: t.doc, kind: t.kind, verdict: t.verdict, excerpt: t.excerpt,
    }));
}

function judgeRange(
  db: Database,
  range: DocsHealthRange,
  now: number,
): { result: RuleMissesResult; turns: TurnVerdict[]; manualOnly: Set<string>; prompts: JudgePrompt[] } {
  const rules = collectRules(db);
  const manualOnly = listManualOnlyDocNames(db);
  const events = listHitRateEvents(db, { fromTs: range.from, toTs: range.to, project: range.project, sessionId: range.session });

  const prompts = events.prompts.map((p) => ({
    session_id: p.session_id,
    turn_id: p.turn_id,
    timestamp: p.timestamp,
    // DF3 가 저장한 값이 먼저. 미분류(NULL — 배경 채우기 전)는 같은 분류기(DF3 단일 출처)로 원문을 본다.
    // 원문을 못 읽으면 classifyPromptOrigin(null) = unknown(보류).
    origin: (p.stored_origin && ORIGINS.has(p.stored_origin) ? p.stored_origin : classifyPromptOrigin(p.text)) as PromptOrigin,
    direct_doc: directDocOfPrompt(p.slash_command, p.text),
  }));

  const signatures = rules.flatMap((r) => r.signatures);
  const visibleMatch = (cmd: string): boolean => signatures.some((s) => matchSignature(cmd, s) !== null);
  // 이미 아는 원문: tool_command(Migration 082) 또는 잘리지 않은 앞 80자. 상한(4,096자)에 닿은 원문은 뒤가 잘렸을 수 있어 모름.
  const knownCommand = (b: (typeof events.bash)[number]): string | null =>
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

  const compactionSessions = compactionSessionIds(events.skills, rules);
  const judged = judgeRuleMisses(
    { prompts, skills: events.skills, commands, compactions: loadCompactions(db, range, compactionSessions) },
    rules,
    { gitRootOf: makeGitRootOf(), homeDir: homedir() },
  );
  return { turns: judged.turns, manualOnly, prompts, result: {
    range: { from: range.from, to: range.to },
    rules: rules.map((r) => ({ ...r, broad: isBroadRule(r.signatures), auto_invocable: !manualOnly.has(r.doc) })),
    rule_hits: judged.docs.map((h) => {
      const flags = { broad: isBroadRule(h.signatures), auto_invocable: !manualOnly.has(h.doc) };
      // 모델이 부를 수 없게 만든 문서를 "놓쳤다" 고 하면 틀린 지적이다 — 놓침·근거를 비우고 불린 수만 둔다(K2).
      return flags.auto_invocable ? { ...h, ...flags } : { ...h, ...flags, manual_turns: 0, hit_rate: null, evidence: [] };
    }),
    rule_summary: {
      ...judged.summary,
      decoded_commands: toDecode.length,
      decoded_prompts: events.decoded_prompts,
      compaction_sessions: compactionSessions.length,
    },
  } };
}

/** 압축 한도 — 한 세션의 기간 안 압축은 많아야 수백 번이다. */
const COMPACTION_EVENT_LIMIT = 5_000;

/**
 * 압축 이벤트를 읽을 세션 — 규칙 문서 스킬을 부른 적 있는 세션만. 압축은 '지침 적용 중'
 * (앞서 부른 규칙 스킬 뒤 압축이 없었나, judge.ts) 판정에만 쓰므로 스킬을 부르지 않은 세션은 볼 필요가 없다.
 * 기간 전체 세션의 압축을 다 읽던 것을 좁힌다(콜드 계산 R1).
 */
export function compactionSessionIds(skills: ReadonlyArray<HitRateSkillRow>, rules: ReadonlyArray<HitRule>): string[] {
  if (rules.length === 0) return [];
  const docs = new Set(rules.map((r) => r.doc));
  return [...new Set(skills.filter((s) => docs.has(s.name)).map((s) => s.session_id))].sort();
}

/**
 * 기간 안 컨텍스트 압축 시각(고른 세션만) — 지침 적용 중 판정(judge.ts)에 쓴다.
 * 압축 한 번에 PreCompact·SessionStart(compact)·PostCompact 가 함께 오지만 시각만 쓰므로 묶지 않는다
 * (앞서 부른 시각과 명령 시각 사이에 하나라도 있으면 압축이 있었던 것). 출처는 queries/compaction.ts 와 같다.
 */
function loadCompactions(db: Database, range: DocsHealthRange, sessionIds: string[]): JudgeCompaction[] {
  const out: JudgeCompaction[] = [];
  for (const sessionId of sessionIds) {
    const events = getEventsByTypesInRange(db, {
      eventTypes: ['PreCompact', 'SessionStart', 'PostCompact'],
      fromTs: range.from,
      toTs: range.to,
      sessionId,
      limit: COMPACTION_EVENT_LIMIT,
    });
    for (const e of events) {
      if (e.event_type === 'SessionStart' && e.source !== 'compact') continue;
      out.push({ session_id: e.session_id, at: e.timestamp });
    }
  }
  return out;
}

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
  const hit = cache.get(cacheKey);
  if (hit && now - hit.at < DOCS_HEALTH_CACHE_TTL_MS) return { value: hit.value, cached: true };
  const value = computeDocsHealth(db, range, now);
  cache.set(cacheKey, { at: now, value });
  return { value, cached: false };
}
