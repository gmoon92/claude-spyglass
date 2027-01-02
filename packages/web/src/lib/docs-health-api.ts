/**
 * lib/docs-health-api.ts — GET /api/docs-health 응답 타입·정규화·읽기 훅 (5.0 문서 건강 화면, HR1·HR2·HR7)
 *
 * 책임:
 *  - parseDocsHealth: 응답 data 를 화면이 믿고 쓸 모양으로 바꾼다. 필드 이름은 서버 그대로(snake_case)다.
 *      · HR2 규칙 기반 놓침(range·rules·rule_hits·rule_summary)은 꼭 있어야 한다. 틀리면 null(읽지 못함).
 *      · 문서 건강 개요(docs·summary·ghost·cleanup)는 서버가 아직 안 줄 수 있다(feat/docs-health-merge 전) → overview=null.
 *        있는데 모양이 틀리면 null(읽지 못함). 행 하나가 틀리면 그 행만 버린다.
 *      · broad(한 단어 서명 규칙)·auto_invocable(K2 자동 호출 대상 여부)·guided_turns 가 없는 서버도 읽는다.
 *  - ruleRatio: 문서 하나의 규칙 결과를 % 로 보일지, 사례가 적어 '사례 n/10' 으로 보일지 정한다(기획 K5).
 *  - deriveDocsHealthState: 화면 상태 ①~⑦ 판정에 쓰는 값(규칙 없음·놓침 0·보류 수·데이터 없음 등).
 *  - fetchDocsHealth / useDocsHealth: 기간·프로젝트가 바뀔 때 읽는다. 상태는 loading(계산 중)·ready·unreadable(읽지 못함).
 *    "없음"(ready 인데 규칙·문서 0)과 "읽지 못함"을 다른 값으로 준다(CON-019).
 *
 * 화면 모양과 무관하다 — 문서 건강 화면(DocsHealthLayout, 디자인 컨펌 뒤)이 이 훅과 판정 값을 쓴다.
 *
 * 의존성: react(useState/useEffect/useCallback), fetch, types/docs-health(계산 제한 시간). 판정(놓침·보류·broad·needs_fix)은 서버 몫이다.
 *   서버 출처: server/src/routes/docs-health.ts, hit-rate/service.ts, hit-rate/judge.ts, docs-health/overview.ts.
 *
 * 호출 흐름: 문서 건강 화면 → useDocsHealth({ from, to, project }) → fetchDocsHealth → parseDocsHealth
 *   → 화면이 deriveDocsHealthState·ruleRatio 로 상태와 숫자를 고른다.
 */
import { DOCS_HEALTH_COMPUTE_TIMEOUT_MS } from '../../../types/src/docs-health';
import { unpackHealthDocs, type PackedDocs } from '../../../types/src/packed-strings';
import { putView, readView, viewKey } from '../stores/view-store';
import { latestRead } from './latest-read';
import { sharedRead } from './shared-read';
import { useCallback, useState } from 'react';
import { useScreenEffect } from './screen-visible';
import { useLocalDay } from './use-local-day';

// ── 상수 ──────────────────────────────────────────────────────────────────────
/**
 * 분모가 이 수 미만이면 % 대신 '사례 n/10' 을 보인다(기획 K5). 분모 = 불림 + 강한 신호 놓침(규칙 기반)
 * + 사람이 '맞음' 으로 판정한 놓침(5.1, 아직 데이터 없음). 사람 턴 20 은 5.1 판정 후보 기준이라 여기서 쓰지 않는다.
 */
export const RATE_MIN_CASES = 10;
/** 전체 프로젝트를 뜻하는 가상 키(api/fetchers GLOBAL_PROJECT_KEY 와 같은 값) — 쿼리를 붙이지 않는다. */
const GLOBAL_PROJECT_KEY = '__global__';
const DOCS_HEALTH_PATH = '/api/docs-health';
/** 규칙 판정은 조회 시 계산이라(ADR-009 5, 캐시 전 첫 조회는 수 초) 다른 API 보다 넉넉히 기다린다. */
const TIMEOUT_MS = 20_000;
/** 서버가 202 computing 에 다시 읽을 시간을 안 주면 쓰는 값과, 받아들이는 범위. */
const RETRY_DEFAULT_MS = 1500;
const RETRY_MIN_MS = 500;
const RETRY_MAX_MS = 5000;
/**
 * 계산 중(202)이 이만큼 이어지면 읽지 못함으로 바꾼다 — 서버 Worker 가 멈춰도 화면이 끝없이 돌지 않게.
 * 서버가 계산에 주는 첫 제한 시간과 같다(한 번 넘긴 종류의 계산에는 서버가 두 배를 준다). 더 짧으면 서버가 끝낼 계산을 화면이 먼저 포기한다. 개요·연계 흐름·문서 상세·레일이 같이 쓴다.
 */
export const COMPUTING_GIVE_UP_MS = DOCS_HEALTH_COMPUTE_TIMEOUT_MS;

// ── 타입(서버 필드 이름 그대로) ────────────────────────────────────────────────
/** 사용자 문서에서 뽑은 "스킬로만" 규칙(hit-rate/rules HitRule). */
export interface DocsHealthRule {
  doc: string;
  kind: string;
  signatures: string[];
  source_file: string;
  sentence: string;
  /** 이 저장소 안에서 실행된 명령만 센다(R3). null = 모든 저장소. */
  repo_root: string | null;
  /** 서명이 모두 한 단어인 규칙 — 놓침을 세지 않는다. 이 표지가 없는 서버면 false. */
  broad: boolean;
  /** 모델이 스스로 부를 수 있는 문서인가(K2). false 면 놓침을 세지 않는다. 이 표지가 없는 서버면 true. */
  auto_invocable: boolean;
}

/**
 * 내용이 같은 규칙을 하나로 — 서버는 저장소(워크트리 포함)마다 한 줄씩 준다. 문서·문장·찾는 명령이 모두 같은 것만 합치고
 * 저장소마다 다르게 적은 규칙은 그대로 둔다. 처음 나온 줄을 남긴다. 저장소 범위를 볼 때는 원래 목록을 쓴다.
 */
export function distinctRules(rules: readonly DocsHealthRule[]): DocsHealthRule[] {
  const byContent = new Map<string, DocsHealthRule>();
  for (const r of rules) {
    const key = JSON.stringify([r.kind, r.doc, r.sentence, [...r.signatures].sort()]);
    if (!byContent.has(key)) byContent.set(key, r);
  }
  return [...byContent.values()];
}

/** 놓친 턴 근거(hit-rate/judge RuleEvidence). command_excerpt 는 가리기 대상(CON-031). */
export interface RuleEvidence {
  session_id: string;
  turn_id: string;
  at: number;
  command_excerpt: string;
}

/** 규칙 문서 하나의 판정(hit-rate/judge RuleHit). "턴" 은 사람 턴 묶음. */
export interface RuleHit {
  doc: string;
  kind: string;
  signatures: string[];
  /** 불린 턴. guided_turns 를 포함한다. */
  called_turns: number;
  /** 불린 턴 중 앞서 불러 둔 지침이 아직 적용 중인 턴. 없는 서버면 0. */
  guided_turns: number;
  direct_turns: number;
  manual_turns: number;
  held_turns: number;
  /** called / (called + manual). 분모 0 이면 null. */
  hit_rate: number | null;
  broad: boolean;
  /** false 면 자동 호출 대상이 아닌 문서 — 서버가 manual 0 으로 준다. 없는 서버면 true. */
  auto_invocable: boolean;
  evidence: RuleEvidence[];
  /** 안 불린 턴이 있는 날과 그 수. 더하면 manual_turns 다. */
  missed_days: Array<{ date: string; n: number }>;
}

export interface RuleSummary {
  /** 사람 턴으로 시작한 묶음 수. */
  human_turns: number;
  /** 다른 세션 메시지·예약 실행으로 시작한 묶음 수 — 히트율 표본에는 들고 사람 턴 수에는 들지 않는다. 옛 서버면 0. */
  instructed_turns: number;
  auto_only_turns: number;
  /** 출처를 모르는 턴으로 시작한 묶음 수(보류). */
  unknown_turns: number;
  decoded_commands: number;
  /**
   * 서로 다른 판정 보류 묶음 수(서버 fix/docs-health-held-groups). 규칙별 held_turns 합 + unknown_turns 는
   * 한 묶음을 여러 번 셀 수 있어(출처 모름 묶음이 규칙 held 에도 들어감) 이 값이 있으면 이것만 쓴다. 옛 서버면 null.
   */
  held_groups?: number | null;
}

/** 문서 행에 붙은 규칙 결과(docs-health/overview DocRuleResult). */
export interface DocRuleResult {
  called_turns: number;
  manual_turns: number;
  held_turns: number;
  /** 세지 않은 것 가운데 압축되어 문서가 실려 있었는지 모르는 수. 없는 서버면 0. */
  compacted_turns: number;
  hit_rate: number | null;
  broad: boolean;
}

export interface DocLocation {
  /** 이 위치의 카탈로그 행 id. 옛 서버면 null. */
  id: number | null;
  project: string | null;
  source: string | null;
  file_path: string | null;
  /** 작업 복사본(워크트리·임시 폴더)의 위치. 옛 서버면 false. */
  work_copy: boolean;
}

/** (종류, 이름) 하나에 한 행(docs-health/overview DocHealthRow). */
export interface DocHealthRow {
  id: number;
  kind: string;
  name: string;
  real_path: string | null;
  projects: string[];
  locations: DocLocation[];
  /** 내용이 서로 다른 벌 수(작업 복사본 제외). 모르면 null. */
  content_variants: number | null;
  /** 실제 파일이 같은 위치 수(작업 복사본 제외). 옛 서버면 null. */
  same_file_locations: number | null;
  has_description: boolean;
  calls: number;
  failures: number;
  /** 사용자 중단 수(5.1 K12). 고른 기간이 전부 중단 출처 시작 전이면 null — 0 이 아니라 '셀 수 없음'. */
  interrupts: number | null;
  turns: number;
  last_used_at: number | null;
  last_called_at: number | null;
  unused_days: number | null;
  first_seen_at: number | null;
  actual_models: Array<{ model: string; runs: number }>;
  rule: DocRuleResult | null;
  /** K2 자동 호출 대상인가. false = 사용자가 직접 부르는 문서(자동 히트율 대상 아님). 서버가 아직 안 주면 null. */
  auto_invocable: boolean | null;
  /** 5.1 제때 불림 구성(서버 K1, 판정 저장 docRate). 칸이 없는 옛 서버면 null — 0(사례 없음)과 구분한다. */
  rate: DocRate | null;
}

/**
 * 문서 번호 → 행. 접혀 안 보이는 사본의 번호(주소·링크·프로젝트로 좁힌 카탈로그 행)도 같은 문서로 찾는다.
 * 지워진 사본의 번호는 여기 없다 — docs-health-cases-api useOldDocName 이 서버에 묻는다.
 */
export function docRowsById(docs: readonly DocHealthRow[]): Map<number, DocHealthRow> {
  const byId = new Map<number, DocHealthRow>();
  for (const d of docs) for (const l of d.locations) if (l.id !== null) byId.set(l.id, d);
  for (const d of docs) byId.set(d.id, d);
  return byId;
}

/** 서버가 계산한 제때 불림 구성(필드 이름은 rate). 웹은 분모로 표기만 고른다(rateRatio). */
export interface DocRate {
  called: number;
  rule_miss: number;
  judged_miss: number;
  recall_miss: number;
  denominator: number;
}

export interface DocsHealthSummary {
  docs: number;
  called: number;
  unused: number;
  unused_90d: number;
  ghost_calls: number;
  /** 놓침이 있는 규칙 문서 수(broad 제외). 서버가 규칙 결과를 합치기 전이면 null. */
  needs_fix: number | null;
}

/** 카탈로그에 없는 이름으로 불린 호출(옛 이름). */
export interface GhostCall {
  kind: string;
  name: string;
  calls: number;
  last_used_at: number | null;
}

export type CleanupReason = 'unused-90d' | 'ghost';

/** 정리 후보 — 목록만 보인다(파일을 고치지 않는다). */
export interface CleanupCandidate {
  kind: string;
  name: string;
  /** 카탈로그 행 id. ghost 는 null. */
  id: number | null;
  reason: CleanupReason;
  last_called_at: number | null;
}

export interface CopyOnlyDoc {
  kind: string;
  name: string;
}

export interface DocsOverview {
  docs: DocHealthRow[];
  /** 중단 출처가 켜진 시각(ms, 서버 값). 화면은 날짜를 계산하지 않고 이 값을 머리 툴팁에 적는다. 없으면 null. */
  interrupts_since: number | null;
  summary: DocsHealthSummary;
  ghost: GhostCall[];
  cleanup: CleanupCandidate[];
  /** 작업 복사본에만 있는 문서(이름순) — docs 에 없다. 옛 서버면 빈 목록. */
  copy_only_docs: CopyOnlyDoc[];
  /** 문서마다 최근 30일에 어느 쪽인가. 기간이나 프로젝트를 골랐으면 null. 화면에서 다시 세지 않는다. */
  uses: DocUse[] | null;
}

export type DocUseState = 'used' | 'unused' | 'unsure' | 'gone';

export interface DocUse {
  kind: string;
  name: string;
  state: DocUseState;
  /** 마지막으로 사용된 날(YYYY-MM-DD). 기록이 없으면 null. */
  last_used: string | null;
  /** 이름만 바꾼 문서의 새 이름. */
  renamed_to: string | null;
}

export interface DocsHealth {
  /** 서버가 실제로 계산한 기간 — 기간을 안 주면 서버 기본(최근 30일)이므로 화면은 이 값을 적는다. */
  range: { from: number; to: number };
  rules: DocsHealthRule[];
  rule_hits: RuleHit[];
  rule_summary: RuleSummary;
  /** 서버가 규칙 파일을 다 읽지 못했다 — rules 에 없는 규칙을 「없음」 이라고 하지 않는다. */
  rules_unread: boolean;
  /** 문서 건강 개요. 서버가 아직 주지 않으면 null(읽지 못함이 아니다). */
  overview: DocsOverview | null;
  /** 가리기 별칭 번호 { project_name: n }(5.0.1 E5). 옛 서버면 없다 — 번호 없이 가린다. */
  project_alias_no?: Record<string, number>;
}

/** 목록이 쓰는 것만. 세는 동안 서버가 마지막 셈에서 남긴 것을 이 모양으로 준다. */
export type DocsList = Pick<DocsHealth, 'rule_hits'> & { overview: Pick<DocsOverview, 'docs' | 'uses'> | null };

// ── 정규화 ────────────────────────────────────────────────────────────────────
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown): number => (isNum(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (isNum(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);

/** 배열을 행 파서로 읽고 null 이 된 행은 버린다. */
function rows<T>(v: unknown, parse: (o: Obj) => T | null): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (const it of v) {
    if (!isObj(it)) continue;
    const row = parse(it);
    if (row !== null) out.push(row);
  }
  return out;
}

function parseRule(o: Obj): DocsHealthRule | null {
  if (typeof o.doc !== 'string' || o.doc === '') return null;
  return {
    doc: o.doc,
    kind: str(o.kind) || 'skill',
    signatures: strList(o.signatures),
    source_file: str(o.source_file),
    sentence: str(o.sentence),
    repo_root: strOrNull(o.repo_root),
    broad: o.broad === true,
    auto_invocable: o.auto_invocable !== false,
  };
}

function parseEvidence(o: Obj): RuleEvidence | null {
  if (typeof o.session_id !== 'string' || typeof o.turn_id !== 'string' || !isNum(o.at)) return null;
  return { session_id: o.session_id, turn_id: o.turn_id, at: o.at, command_excerpt: str(o.command_excerpt) };
}

function parseRuleHit(o: Obj): RuleHit | null {
  if (typeof o.doc !== 'string' || o.doc === '') return null;
  if (!isNum(o.called_turns) || !isNum(o.manual_turns)) return null;
  return {
    doc: o.doc,
    kind: str(o.kind) || 'skill',
    signatures: strList(o.signatures),
    called_turns: o.called_turns,
    guided_turns: num(o.guided_turns),
    direct_turns: num(o.direct_turns),
    manual_turns: o.manual_turns,
    held_turns: num(o.held_turns),
    hit_rate: numOrNull(o.hit_rate),
    broad: o.broad === true,
    auto_invocable: o.auto_invocable !== false,
    evidence: rows(o.evidence, parseEvidence),
    missed_days: rows(o.missed_days, (d) => (typeof d.date === 'string' && isNum(d.n) ? { date: d.date, n: d.n } : null)),
  };
}

function parseDocRule(v: unknown): DocRuleResult | null {
  if (!isObj(v) || !isNum(v.called_turns) || !isNum(v.manual_turns)) return null;
  return {
    called_turns: v.called_turns,
    manual_turns: v.manual_turns,
    held_turns: num(v.held_turns),
    compacted_turns: num(v.compacted_turns),
    hit_rate: numOrNull(v.hit_rate),
    broad: v.broad === true,
  };
}

function parseLocation(o: Obj): DocLocation {
  return { id: numOrNull(o.id), project: strOrNull(o.project), source: strOrNull(o.source), file_path: strOrNull(o.file_path), work_copy: o.work_copy === true };
}

function parseModel(o: Obj): { model: string; runs: number } | null {
  return typeof o.model === 'string' && o.model !== '' ? { model: o.model, runs: num(o.runs) } : null;
}

function parseDocRow(o: Obj): DocHealthRow | null {
  if (!isNum(o.id) || typeof o.name !== 'string' || o.name === '' || typeof o.kind !== 'string') return null;
  return {
    id: o.id,
    kind: o.kind,
    name: o.name,
    real_path: strOrNull(o.real_path),
    projects: strList(o.projects),
    locations: rows(o.locations, parseLocation),
    content_variants: numOrNull(o.content_variants),
    same_file_locations: numOrNull(o.same_file_locations),
    has_description: o.has_description === true,
    calls: num(o.calls),
    failures: num(o.failures),
    interrupts: numOrNull(o.interrupts),
    turns: num(o.turns),
    last_used_at: numOrNull(o.last_used_at),
    last_called_at: numOrNull(o.last_called_at),
    unused_days: numOrNull(o.unused_days),
    first_seen_at: numOrNull(o.first_seen_at),
    actual_models: rows(o.actual_models, parseModel),
    rule: parseDocRule(o.rule),
    auto_invocable: typeof o.auto_invocable === 'boolean' ? o.auto_invocable : null,
    rate: parseDocRate(o.rate),
  };
}

function parseDocRate(v: unknown): DocRate | null {
  if (!isObj(v) || !isNum(v.denominator)) return null;
  return { called: num(v.called), rule_miss: num(v.rule_miss), judged_miss: num(v.judged_miss), recall_miss: num(v.recall_miss), denominator: v.denominator };
}

function parseGhost(o: Obj): GhostCall | null {
  if (typeof o.name !== 'string' || o.name === '') return null;
  return { kind: str(o.kind), name: o.name, calls: num(o.calls), last_used_at: numOrNull(o.last_used_at) };
}

function parseCleanup(o: Obj): CleanupCandidate | null {
  if (typeof o.name !== 'string' || o.name === '') return null;
  if (o.reason !== 'unused-90d' && o.reason !== 'ghost') return null;
  return {
    kind: str(o.kind),
    name: o.name,
    id: numOrNull(o.id),
    reason: o.reason,
    last_called_at: numOrNull(o.last_called_at),
  };
}

function parseCopyOnly(o: Obj): CopyOnlyDoc | null {
  return typeof o.kind === 'string' && typeof o.name === 'string' ? { kind: o.kind, name: o.name } : null;
}

const USE_STATES: readonly string[] = ['used', 'unused', 'unsure', 'gone'] satisfies DocUseState[];

function parseUse(o: Obj): DocUse | null {
  if (typeof o.kind !== 'string' || typeof o.name !== 'string' || !USE_STATES.includes(o.state as string)) return null;
  const word = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  return { kind: o.kind, name: o.name, state: o.state as DocUseState, last_used: word(o.last_used), renamed_to: word(o.renamed_to) };
}

function parseSummary(o: Obj): DocsHealthSummary {
  return {
    docs: num(o.docs),
    called: num(o.called),
    unused: num(o.unused),
    unused_90d: num(o.unused_90d),
    ghost_calls: num(o.ghost_calls),
    needs_fix: numOrNull(o.needs_fix),
  };
}

const OVERVIEW_KEYS = ['docs', 'summary', 'ghost', 'cleanup'] as const;

/**
 * 문서 건강 개요. 네 필드가 모두 없으면 'absent'(옛 서버), docs·summary 가 틀리면 'invalid'.
 * ghost·cleanup 이 빠졌거나 배열이 아니면 빈 목록으로 읽는다(보조 목록).
 */
function parseOverview(r: Obj): DocsOverview | 'absent' | 'invalid' {
  if (OVERVIEW_KEYS.every((k) => !(k in r))) return 'absent';
  const docs = isObj(r.docs) && Array.isArray(r.docs.rows) ? unpackHealthDocs(r.docs as unknown as PackedDocs) : r.docs;
  if (!Array.isArray(docs) || !isObj(r.summary)) return 'invalid';
  return {
    docs: rows(docs, parseDocRow),
    interrupts_since: numOrNull(r.interrupts_since),
    summary: parseSummary(r.summary),
    ghost: rows(r.ghost, parseGhost),
    cleanup: rows(r.cleanup, parseCleanup),
    copy_only_docs: rows(r.copy_only_docs, parseCopyOnly),
    uses: Array.isArray(r.uses) ? rows(r.uses, parseUse) : null,
  };
}

/** 문서 파일의 전체 경로 — 링크면 실제 파일, 모르면 처음 찾은 자리. */
export function docPathOf(row: Pick<DocHealthRow, 'real_path' | 'locations'>): string | null {
  return row.real_path ?? row.locations.find((l) => l.file_path)?.file_path ?? null;
}

/** 세는 동안 받은 지난 목록. 없거나 모양이 틀리면 null. */
function parseList(raw: unknown): DocsList | null {
  if (!isObj(raw) || !Array.isArray(raw.uses)) return null;
  return { rule_hits: rows(raw.rule_hits, parseRuleHit), overview: { docs: rows(raw.docs, parseDocRow), uses: rows(raw.uses, parseUse) } };
}

/** 응답 data → DocsHealth. 모양이 틀리면 null(읽지 못함). */
export function parseDocsHealth(raw: unknown): DocsHealth | null {
  if (!isObj(raw)) return null;
  const range = raw.range;
  if (!isObj(range) || !isNum(range.from) || !isNum(range.to)) return null;
  if (!Array.isArray(raw.rules) || !Array.isArray(raw.rule_hits) || !isObj(raw.rule_summary)) return null;
  const overview = parseOverview(raw);
  if (overview === 'invalid') return null;
  const s = raw.rule_summary;
  const aliasNo = isObj(raw.project_alias_no)
    ? Object.fromEntries(Object.entries(raw.project_alias_no).filter((e): e is [string, number] => isNum(e[1])))
    : {};
  return {
    project_alias_no: aliasNo,
    range: { from: range.from, to: range.to },
    rules: rows(raw.rules, parseRule),
    rule_hits: rows(raw.rule_hits, parseRuleHit),
    rule_summary: {
      human_turns: num(s.human_turns),
      instructed_turns: num(s.instructed_turns),
      auto_only_turns: num(s.auto_only_turns),
      unknown_turns: num(s.unknown_turns),
      decoded_commands: num(s.decoded_commands),
      held_groups: typeof s.held_groups === 'number' && Number.isFinite(s.held_groups) ? s.held_groups : null,
    },
    rules_unread: raw.rules_unread === true,
    overview: overview === 'absent' ? null : overview,
  };
}

// ── 화면 판정 ─────────────────────────────────────────────────────────────────
export type RuleRatio =
  | { kind: 'none' }
  | { kind: 'empty' }
  | { kind: 'count'; called: number; total: number; needed: number }
  | { kind: 'rate'; rate: number; called: number; total: number };

/**
 * 규칙 결과 → % 또는 사례 수. 규칙 결과가 없으면 none, 분모(불린 턴 + 규칙 기반 놓침 턴)가 0 이면 empty('사례 없음',
 * K5 보강 2026-12-11), RATE_MIN_CASES 미만이면
 * count(화면은 '사례 {total}/{needed}'), 그 이상이면 rate.
 */
export function ruleRatio(rule: Pick<DocRuleResult, 'called_turns' | 'manual_turns'> | null | undefined): RuleRatio {
  if (!rule) return { kind: 'none' };
  const called = rule.called_turns;
  const total = called + rule.manual_turns;
  if (total <= 0) return { kind: 'empty' };
  if (total < RATE_MIN_CASES) return { kind: 'count', called, total, needed: RATE_MIN_CASES };
  return { kind: 'rate', rate: called / total, called, total };
}

export interface DocsHealthViewState {
  /** ① 사용자 문서에 "스킬로만" 규칙이 하나도 없다 — 규칙 놓침 대신 안내 문장과 불림·미사용만. */
  noRules: boolean;
  /** ② 규칙은 있는데 놓침이 0. */
  noMisses: boolean;
  /** 손볼 문서 수(놓침이 있는 규칙 문서, broad·자동 호출 대상 아님 제외). 서버 needs_fix 가 있으면 그 값. */
  needsFix: number;
  /** ④ 판정 보류 — 원문 만료·저장소 판정 불가로 보류한 턴 합(규칙 문서별 held_turns). */
  heldTurns: number;
  /** ④·⑦ 출처를 모르는 턴으로 시작한 묶음(데이터 바닥 전 기간 포함). */
  unknownTurns: number;
  /** 화면에 보이는 판정 보류 수 — 서버 held_groups, 없으면 heldTurns + unknownTurns. */
  heldTotal: number;
  /** ⑤ 헛도는 호출 수(옛 이름). 개요가 없으면 0. */
  ghostCalls: number;
  /** ⑥ 정리 후보 수. 개요가 없으면 0. */
  cleanupCount: number;
  /** 문서 건강 개요(docs·summary·ghost·cleanup)를 서버가 줬나. */
  overviewReady: boolean;
  /** 판정할 데이터가 없다 — 사람 턴 0 이고 문서도 0(시작하기 안내). */
  noData: boolean;
}

/** 놓침이 있는 규칙 결과. 작업 복사본에만 있는 문서는 열 수 없어 뺀다. */
export function missedRuleHits(d: DocsHealth): RuleHit[] {
  const copyOnly = new Set((d.overview?.copy_only_docs ?? []).map((c) => `${c.kind}:${c.name}`));
  return d.rule_hits.filter((h) => h.manual_turns > 0 && !copyOnly.has(`${h.kind}:${h.doc}`));
}

export function deriveDocsHealthState(d: DocsHealth): DocsHealthViewState {
  const ov = d.overview;
  const noRules = d.rules.length === 0;
  const missing = missedRuleHits(d);
  const needsFix = ov?.summary.needs_fix ?? missing.filter((h) => !h.broad && h.auto_invocable).length;
  const docCount = ov ? Math.max(ov.summary.docs, ov.docs.length) : 0;
  return {
    noRules,
    noMisses: !noRules && missing.length === 0,
    needsFix,
    heldTurns: d.rule_hits.reduce((sum, h) => sum + h.held_turns, 0),
    unknownTurns: d.rule_summary.unknown_turns,
    heldTotal: d.rule_summary.held_groups ?? d.rule_hits.reduce((sum, h) => sum + h.held_turns, 0) + d.rule_summary.unknown_turns,
    ghostCalls: ov ? Math.max(ov.summary.ghost_calls, ov.ghost.reduce((s, g) => s + g.calls, 0)) : 0,
    cleanupCount: ov?.cleanup.length ?? 0,
    overviewReady: ov !== null,
    noData: d.rule_summary.human_turns + d.rule_summary.instructed_turns === 0 && docCount === 0,
  };
}

/** 서버 제때 불림 구성 → 표기(K5). 분모는 서버 값 그대로(웹은 다시 세지 않는다). 칸 없음(옛 서버)이면 none. */
export function rateRatio(rate: DocRate | null | undefined): RuleRatio {
  if (!rate) return { kind: 'none' };
  const total = rate.denominator;
  if (total <= 0) return { kind: 'empty' };
  if (total < RATE_MIN_CASES) return { kind: 'count', called: rate.called, total, needed: RATE_MIN_CASES };
  return { kind: 'rate', rate: rate.called / total, called: rate.called, total };
}

// ── 읽기 ──────────────────────────────────────────────────────────────────────
export interface DocsHealthQuery {
  /** ms epoch. 없으면 서버 기본(최근 30일). */
  from?: number;
  to?: number;
  /** 선택 프로젝트. null·전역 키면 전체. */
  project?: string | null;
}

function buildUrl(q: DocsHealthQuery): string {
  const qs = new URLSearchParams();
  if (isNum(q.from)) qs.set('from', String(q.from));
  if (isNum(q.to)) qs.set('to', String(q.to));
  if (q.project && q.project !== GLOBAL_PROJECT_KEY) qs.set('project', q.project);
  qs.set('shape', 'packed'); // 문서 2천 행이 1.4MB 라 줄인 모양으로 받는다(parseOverview 가 푼다)
  return `${DOCS_HEALTH_PATH}?${qs.toString()}`;
}

/**
 * 한 번 읽은 결과. 서버는 계산을 Worker 로 돌리고 지난 값을 먼저 준다(stale-while-revalidate):
 *  - 202 `{status:'computing', retry_after_ms, list}` = 이 매개변수 값이 아직 없다(계산 시작함) → computing. list 는 지난 목록
 *  - 200 `{status:'stale', data}` = 지난 값, 서버가 다시 계산 중 → ready + stale
 *  - 200 `{status:'ready' | 없음, data}` = 지금 값(옛 서버는 status 가 없다) → ready
 * 실패(HTTP 오류·!success·모양 틀림·네트워크·abort·시간 초과)는 null.
 */
export type DocsHealthRead =
  | { kind: 'ready'; data: DocsHealth; stale: boolean; retryAfterMs: number }
  | { kind: 'computing'; retryAfterMs: number; list: DocsList | null };

export function retryAfter(v: unknown): number {
  if (!isNum(v) || v <= 0) return RETRY_DEFAULT_MS;
  return Math.min(RETRY_MAX_MS, Math.max(RETRY_MIN_MS, Math.round(v)));
}

export function readDocsHealth(q: DocsHealthQuery, signal?: AbortSignal): Promise<DocsHealthRead | null> {
  return sharedHealth(buildUrl(q), signal);
}

const sharedHealth = sharedRead<DocsHealthRead>(async (url, signal) => {
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(url, { signal: AbortSignal.any([signal, timeout]) });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; status?: unknown; data?: unknown; list?: unknown; retry_after_ms?: unknown };
    if (!json.success) return null;
    const retryAfterMs = retryAfter(json.retry_after_ms);
    if (res.status === 202 || json.status === 'computing') return { kind: 'computing', retryAfterMs, list: parseList(json.list) };
    const data = parseDocsHealth(json.data);
    return data ? { kind: 'ready', data, stale: json.status === 'stale', retryAfterMs } : null;
  } catch {
    return null;
  }
});

/** GET /api/docs-health → DocsHealth(지난 값 포함). 계산 중이거나 실패면 null — 값이 없다. */
export async function fetchDocsHealth(q: DocsHealthQuery, signal?: AbortSignal): Promise<DocsHealth | null> {
  const r = await readDocsHealth(q, signal);
  return r?.kind === 'ready' ? r.data : null;
}

export type DocsHealthStatus = 'loading' | 'ready' | 'unreadable';

export interface DocsHealthState {
  /** loading = 이 기간·프로젝트의 첫 응답 전(계산 중), unreadable = 읽지 못함(다시 시도 대상). */
  status: DocsHealthStatus;
  /** ready 일 때만 값이 있다. */
  data: DocsHealth | null;
  /**
   * 세는 동안(loading) 먼저 보일 지난 목록. 다른 값은 없으니 목록에만 쓴다. 아직 모르면 없고, 없는 것을 알았으면 null 이다.
   * null 은 두 번째 물음에도 세는 중일 때 준다. 첫 셈이 금방 끝나면 제 차례로 세우는 것이 낫다.
   */
  early?: DocsList | null;
  /** refresh() 로 다시 읽는 중이거나 서버가 지난 값을 주고 다시 계산하는 중 — 보던 값은 그대로 둔다. */
  refreshing: boolean;
  /** 마지막 읽기가 실패했는데 보던 값(data)을 두고 있다. */
  failed?: boolean;
  /** 이 값의 열쇠 — 센 시각(components/AsOf)을 찾는다. */
  view?: string;
  /** 같은 기간·프로젝트로 다시 읽기([다시 시도]). */
  refresh: () => void;
}

/**
 * 문서 건강 읽기 훅 — 기간·프로젝트가 바뀌면 이전 값을 버리고 다시 읽는다(다른 기간 숫자가 섞이지 않게).
 * 쿼리는 값으로 비교한다(매 렌더 새 객체를 넘겨도 다시 읽지 않는다). 조건이 바뀌면 앞의 요청을 끊는다.
 * 답이 오기 전에 화면을 떠나면 그 답은 받아 두고(lib/latest-read), 다시 묻기는 하지 않는다.
 * 서버가 같은 매개변수를 5분 캐시하므로 주기 재조회는 두지 않는다.
 * 서버가 계산 중(202)이면 계산 중을 유지하며 retry_after_ms 마다 다시 읽고, 지난 값(stale)이면 값을 보이며 다시 읽는다.
 * 계산 중이 COMPUTING_GIVE_UP_MS 를 넘으면 읽지 못함, 지난 값은 그때 다시 읽기만 멈춘다.
 */
/**
 * 기간·프로젝트별 마지막 값 — 뒤로 가기·탭 왕복으로 화면이 다시 붙을 때 처음부터 '계산 중'을 보이지 않고
 * 지난 값을 바로 보이며 뒤에서 다시 읽는다(디자이너 직접 대조 #3). 다른 기간 값은 섞지 않는다(키가 다르다).
 */
const lastOf = (view: string): DocsHealth | undefined => readView(view)?.value as DocsHealth | undefined;

/** @param rangeName 기간의 이름(app/compute-range rangeKey) — from·to 의 ms 는 화면을 열 때마다 달라 지난 값을 찾지 못한다. */
export function useDocsHealth(query: DocsHealthQuery, rangeName?: string): DocsHealthState {
  // 값으로 비교할 원시값 — 전역 키는 전체(null)와 같은 요청이다.
  const from = isNum(query.from) ? query.from : undefined;
  const to = isNum(query.to) ? query.to : undefined;
  const project = query.project && query.project !== GLOBAL_PROJECT_KEY ? query.project : null;
  const key = buildUrl({ from, to, project });
  const view = viewKey('docs-health', rangeName ?? `${from}-${to}`, project);

  const initial = (k: string): { key: string; status: DocsHealthStatus; data: DocsHealth | null; refreshing: boolean; failed?: boolean; early?: DocsList | null } => {
    const cached = lastOf(view);
    return cached ? { key: k, status: 'ready', data: cached, refreshing: true } : { key: k, status: 'loading', data: null, refreshing: false };
  };
  const [state, setState] = useState(() => initial(key));
  const [nonce, setNonce] = useState(0);
  // 시작을 고르지 않은 기간은 날짜로 30일이라, 자정이 지나면 같은 요청의 답이 달라진다.
  const today = useLocalDay();
  const day = from === undefined ? today : 0;

  useScreenEffect(() => {
    // 같은 쿼리로 다시 읽기(refresh)면 보던 값을 두고 refreshing, 쿼리가 바뀌었거나 값이 없으면 계산 중.
    setState((prev) =>
      prev.key === key && prev.status === 'ready'
        ? { ...prev, refreshing: true, failed: false }
        : initial(key),
    );
    let here = true;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asked = 0;
    const read = (): void => {
      asked++;
      void latestRead('docs-health', view, (signal) => readDocsHealth({ from, to, project }, signal)).then((r) => {
        if (r?.kind === 'ready') putView(view, r.data);
        if (!here) return;
        const overdue = Date.now() - started >= COMPUTING_GIVE_UP_MS;
        if (r?.kind === 'computing') {
          if (overdue) {
            // refresh 중이었다면 보던 값을 두고 다시 읽기만 멈춘다. 처음 읽기였으면 읽지 못함.
            setState((prev) => (prev.key === key && prev.status === 'ready'
              ? { ...prev, refreshing: false, failed: true }
              : { key, status: 'unreadable', data: null, refreshing: false }));
            return;
          }
          if (r.list || asked > 1) setState((prev) => (prev.key === key && prev.status === 'loading' && !prev.early ? { ...prev, early: r.list } : prev));
          timer = setTimeout(read, r.retryAfterMs);
          return;
        }
        if (r?.kind === 'ready') {
          const again = r.stale && !overdue;
          setState({ key, status: 'ready', data: r.data, refreshing: again });
          if (again) timer = setTimeout(read, r.retryAfterMs);
          return;
        }
        // 다시 읽다 실패하면 보던 값을 둔다. 한 번도 못 받은 때만 읽지 못함.
        setState((prev) => (prev.key === key && prev.status === 'ready'
          ? { ...prev, refreshing: false, failed: true }
          : { key, status: 'unreadable', data: null, refreshing: false }));
      });
    };
    read();
    return () => { here = false; if (timer !== undefined) clearTimeout(timer); };
    // key 는 from·to·project 에서 나온다 — 셋이 같으면 다시 읽지 않는다.
  }, [key, nonce, day]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  // 쿼리가 막 바뀐 렌더(effect 전)에도 이전 기간·프로젝트 값을 보이지 않는다. 숨은 동안 온 첫 값은 다시 보이는 첫 그림부터 보인다.
  const cached = state.key !== key || state.data === null ? lastOf(view) : undefined;
  if (state.key !== key || cached) {
    return cached ? { status: 'ready', data: cached, refreshing: true, view, refresh } : { status: 'loading', data: null, refreshing: false, view, refresh };
  }
  return { status: state.status, data: state.data, early: state.early, refreshing: state.refreshing, failed: state.failed, view, refresh };
}
