/**
 * lib/docs-health-cases-api.ts — 문서 건강 5.1 문서 패널 데이터(HR3a 판정·HR3b 넣을 말·HR6 효과·HR5 프로젝트 비교)
 *
 * 책임:
 *  - 문서 하나(doc_id = 문서 건강 개요 행 id, 주소 /docs/:docId)의 5.1 응답을 화면이 믿고 쓸 모양으로 바꾼다.
 *    필드 이름은 서버 그대로(snake_case). 모양이 틀리면 null(읽지 못함), 목록의 행 하나가 틀리면 그 행만 버린다.
 *  - caseRate: 히트율 분모(K1) = 불림 + 규칙 놓침 + 다시 부름(같은·다음 묶음에서 /이름) + 판정된 놓침.
 *    분모가 RATE_MIN_CASES(10) 미만이면 '사례 n/10'(K5). 오발·보류는 분모에 넣지 않는다. 색 판단은 하지 않는다(K10).
 *  - effectComparable: 고친 날 전후 양쪽 사람 턴이 min_turns 이상일 때만 숫자를 비교한다(K6).
 *  - 읽기·저장: 404 는 'unavailable'(이 기능이 없는 옛 서버 — 화면은 5.1 칸을 숨긴다), 그 밖의 실패는 'unreadable'.
 *    판정은 서버가 캐시하지 않으므로 저장이 성공하면 호출처가 cases 를 다시 읽기만 하면 된다.
 *
 * 계약(서버 담당): cases = 매칭(dev-server), verdicts = 판정 저장(메타), effect·projects = release CI.
 *   서버는 판정을 (turn_id, 문서 종류, 문서 이름)으로 저장하고 요청의 doc_id 를 그 키로 바꾼다 — 웹은 doc_id 만 보낸다.
 *
 * 의존성: react, fetch, ./docs-health-api(COMPUTING_GIVE_UP_MS·RATE_MIN_CASES·DocsHealthQuery). 화면과 무관하다.
 * 호출 흐름: 문서 건강 상세 패널(features/docs-health/judge) → useDocCases·fetchDocEffect·fetchDocProjects → parse*
 *   → caseRate·effectComparable 로 숫자를 고른다. 판정 단추 → saveVerdict(되돌리기 → deleteVerdict) → 다시 읽기.
 */
import { useEffect, useState } from 'react';
import { COMPUTING_GIVE_UP_MS, RATE_MIN_CASES, type DocsHealthQuery } from './docs-health-api';

const GLOBAL_PROJECT_KEY = '__global__';
const VERDICTS_PATH = '/api/docs-health/verdicts';
const TIMEOUT_MS = 20_000;
/** 그 턴에 대신 한 일은 이만큼만 보인다(기획 1절 개발자 카드). */
const INSTEAD_TOOLS_MAX = 3;
/** 판정할 만큼 쌓였다고 보는 사람 턴 수(기획 1절 상태 변형). 서버가 값을 주지 않으면 이 값. */
const HUMAN_TURNS_MIN_DEFAULT = 20;

/** 요약 발췌(원문 정리 뒤)에서 경로 자리를 뜻하는 언어 중립 표지 — 화면은 '경로' 말로 바꿔 그린다(판정 저장 계약). */
export const PATH_TOKEN = '{path}';

// ── 타입(서버 필드 이름 그대로) ────────────────────────────────────────────────
export type Verdict = 'yes' | 'no' | 'unknown';
/** 발췌 출처: 원문(raw), 원문이 정리된 뒤 턴 요약(summary, 80자), 둘 다 없음(null). */
export type ExcerptSource = 'raw' | 'summary' | null;

export type CaseSource = 'match' | 'broad-rule';

export interface PendingCase {
  turn_id: string;
  session_id: string;
  at: number;
  /** 첫 겹친 말 주변 최대 160자(서버가 자름). 가리기 대상(입력 원문). 요약 발췌의 경로는 PATH_TOKEN 으로 온다. */
  excerpt: string | null;
  excerpt_source: ExcerptSource;
  /** 찾은 길 — match(설명 매칭, 발췌는 부탁) · broad-rule(넓은 규칙 K9 사례, 발췌는 명령). 칸이 없으면 match. */
  source: CaseSource;
  /** 겹침 점수 0~1. broad-rule 은 매칭을 하지 않아 null. */
  score: number | null;
  /** 프롬프트에 문서 이름이 그대로 나옴(가장 강한 신호). */
  name_hit: boolean;
  /** 프롬프트 원문의 부분 문자열 — 발췌 안에서 그대로 찾아 강조한다. 최대 5. */
  overlap: string[];
  instead_tools: string[];
}

export interface JudgedCase {
  turn_id: string;
  session_id: string;
  at: number;
  excerpt: string | null;
  excerpt_source: ExcerptSource;
  verdict: Verdict;
  judged_at: number;
}

export interface CaseRateParts {
  called: number;
  rule_miss: number;
  recall_miss: number;
  judged_miss: number;
  misfire: number;
  held: number;
}

export interface CaseSuggest {
  add_words: string[];
  counter_words: string[];
  missed_excerpts: string[];
  counter_excerpts: string[];
}

export interface DocCases {
  doc_id: number;
  /** K2 — false 면 후보·히트율 대신 직접 호출 수만(명령도 false 로 온다). */
  auto_invocable: boolean;
  /** 서버가 규칙 파일을 다 읽지 못한 값 — 규칙 놓침·판정 대기가 빠졌을 수 있다. */
  rules_unread: boolean;
  description_empty: boolean;
  human_turns: number;
  human_turns_min: number;
  direct_calls: number;
  pending: PendingCase[];
  judged: JudgedCase[];
  /** 히트율 구성. 서버가 칸을 주지 않으면(옛 서버) null — 화면은 0(사례 없음)과 구분해 '-' 를 보인다. */
  rate: CaseRateParts | null;
  suggest: CaseSuggest;
  /** 지금 설명 원문(복사문용). */
  description: string;
  /** 분모에서 뺀 수(개발자 표) — 자동 턴, 겹친 말이 없어 놓침으로 안 센 다시 부름. 옛 서버면 null. */
  excluded: CaseExcluded | null;
}

export interface CaseExcluded {
  auto_turns: number;
  recall_no_overlap: number;
}

export interface EffectSide {
  /** 늘 온다(진행 표시 '9/20'). */
  human_turns: number;
  /** 강한 신호 놓침(규칙 놓침 + 다시 부름). status 가 ready 가 아니면 null(가짜 숫자 금지). */
  miss: number | null;
  /** 판정 히트율·후보 수 — 판정·매칭 저장이 생기기 전과 ready 아님이면 null. */
  judged_rate: number | null;
  candidates_per_100: number | null;
}

/**
 * 효과 비교 상태(서버가 정한다 — 웹은 human_turns 로 다시 판단하지 않는다):
 * ready 비교 가능 · short 어느 쪽이든 사람 턴 부족(n = 전후 중 적은 쪽) · waiting 고친 지 창 길이가 안 지남(days_left) · trimmed 원본 정리로 전 창이 빔.
 */
export type EffectStatus = 'ready' | 'short' | 'waiting' | 'trimmed';

export interface DocEffect {
  status: EffectStatus;
  /** 가장 최근 고친 시점(내용 해시가 바뀐 첫 동기화 — 실제 저장보다 늦을 수 있다). */
  changed_at: number;
  window_days: number;
  min_turns: number;
  days_left: number | null;
  /** short 일 때 전후 사람 턴 중 적은 쪽('사람 턴 n/20'). 서버 값이 없으면 두 쪽 중 작은 값. */
  n: number | null;
  /** 서버가 고른 비교 프로젝트(원문 — 화면은 project_alias_no 로 가린다). */
  project: string | null;
  before: EffectSide;
  after: EffectSide;
  held: number;
  /** 창 안에서 같은 문서가 또 바뀐 횟수. */
  same_doc_changes: number;
  other_changed_docs: number;
  /** 같은 기간에 바뀐 다른 문서(최대 5) — 개발자 카드 경고. */
  other_changed: Array<{ kind: string; name: string }>;
}

export interface ProjectCompareRow {
  /** 프로젝트 이름(원문 — 화면은 project_alias_no 로 가린다). 프로젝트를 모르는 대화의 것은 '' 이다. */
  project: string;
  called: number;
  rule_miss: number;
  recall_miss: number;
  judged_miss: number;
  /** 기간 안 그 프로젝트의 사람 턴 수(분모가 작으면 K5 '사례 n/10' 판단에 쓴다). */
  human_turns: number;
  /** 그 프로젝트에 걸리는 규칙(그 저장소 규칙 또는 사용자 전역 규칙)이 있나. null = 규칙 파일을 읽지 못해 모름. */
  has_rule: boolean | null;
}

// ── 정규화 ────────────────────────────────────────────────────────────────────
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown): number => (isNum(v) ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const strList = (v: unknown, max = Infinity): string[] =>
  (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x !== '') : []).slice(0, max);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const source = (v: unknown): ExcerptSource => (v === 'raw' || v === 'summary' ? v : null);
const isVerdict = (v: unknown): v is Verdict => v === 'yes' || v === 'no' || v === 'unknown';

function rows<T>(v: unknown, one: (r: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(v)) return [];
  const out: T[] = [];
  for (const r of v) {
    const x = isObj(r) ? one(r) : null;
    if (x) out.push(x);
  }
  return out;
}

function pendingOf(r: Record<string, unknown>): PendingCase | null {
  if (typeof r.turn_id !== 'string' || !r.turn_id) return null;
  return {
    turn_id: r.turn_id,
    session_id: str(r.session_id),
    at: num(r.at),
    excerpt: strOrNull(r.excerpt),
    excerpt_source: source(r.excerpt_source),
    source: r.source === 'broad-rule' ? 'broad-rule' : 'match',
    score: r.source === 'broad-rule' || !isNum(r.score) ? null : r.score,
    name_hit: bool(r.name_hit, false),
    overlap: strList(r.overlap, 5),
    instead_tools: strList(r.instead_tools, INSTEAD_TOOLS_MAX),
  };
}

function judgedOf(r: Record<string, unknown>): JudgedCase | null {
  if (typeof r.turn_id !== 'string' || !r.turn_id || !isVerdict(r.verdict)) return null;
  return {
    turn_id: r.turn_id,
    session_id: str(r.session_id),
    at: num(r.at),
    excerpt: strOrNull(r.excerpt),
    excerpt_source: source(r.excerpt_source),
    verdict: r.verdict,
    judged_at: num(r.judged_at),
  };
}

export function parseDocCases(raw: unknown): DocCases | null {
  if (!isObj(raw) || !isNum(raw.doc_id)) return null;
  // rate 칸이 없으면 옛 서버(null), 있는데 객체가 아니면 모양 틀림.
  if (raw.rate !== undefined && raw.rate !== null && !isObj(raw.rate)) return null;
  const rate = isObj(raw.rate) ? raw.rate : null;
  const sg = isObj(raw.suggest) ? raw.suggest : {};
  return {
    doc_id: raw.doc_id,
    auto_invocable: bool(raw.auto_invocable, true),
    rules_unread: bool(raw.rules_unread, false),
    description_empty: bool(raw.description_empty, false),
    human_turns: num(raw.human_turns),
    human_turns_min: isNum(raw.human_turns_min) && raw.human_turns_min > 0 ? raw.human_turns_min : HUMAN_TURNS_MIN_DEFAULT,
    direct_calls: num(raw.direct_calls),
    pending: rows(raw.pending, pendingOf),
    judged: rows(raw.judged, judgedOf),
    rate: rate ? {
      called: num(rate.called),
      rule_miss: num(rate.rule_miss),
      recall_miss: num(rate.recall_miss),
      judged_miss: num(rate.judged_miss),
      misfire: num(rate.misfire),
      held: num(rate.held),
    } : null,
    suggest: {
      add_words: strList(sg.add_words, 5),
      counter_words: strList(sg.counter_words, 5),
      missed_excerpts: strList(sg.missed_excerpts, 3),
      counter_excerpts: strList(sg.counter_excerpts, 2),
    },
    description: str(raw.description),
    excluded: isObj(raw.excluded) ? { auto_turns: num(raw.excluded.auto_turns), recall_no_overlap: num(raw.excluded.recall_no_overlap) } : null,
  };
}

const numOrNull = (v: unknown): number | null => (isNum(v) ? v : null);
const EFFECT_STATUSES: readonly EffectStatus[] = ['ready', 'short', 'waiting', 'trimmed'];

function sideOf(v: unknown, ready: boolean): EffectSide | null {
  if (!isObj(v)) return null;
  return {
    human_turns: num(v.human_turns),
    miss: ready ? numOrNull(v.miss) : null,
    judged_rate: ready ? numOrNull(v.judged_rate) : null,
    candidates_per_100: ready ? numOrNull(v.candidates_per_100) : null,
  };
}

/** 고친 날(changed_at)이 없으면 null — 고친 적이 없는 문서라 카드를 숨긴다. 모르는 status 도 null. */
export function parseDocEffect(raw: unknown): DocEffect | null {
  if (!isObj(raw) || !isNum(raw.changed_at)) return null;
  const status = EFFECT_STATUSES.find((x) => x === raw.status);
  if (!status) return null;
  const ready = status === 'ready';
  const before = sideOf(raw.before, ready);
  const after = sideOf(raw.after, ready);
  if (!before || !after) return null;
  return {
    status,
    changed_at: raw.changed_at,
    window_days: isNum(raw.window_days) && raw.window_days > 0 ? raw.window_days : 14,
    min_turns: isNum(raw.min_turns) && raw.min_turns > 0 ? raw.min_turns : HUMAN_TURNS_MIN_DEFAULT,
    days_left: status === 'waiting' ? numOrNull(raw.days_left) : null,
    n: status === 'short' ? (numOrNull(raw.n) ?? Math.min(before.human_turns, after.human_turns)) : null,
    project: strOrNull(raw.project),
    before,
    after,
    held: num(raw.held),
    same_doc_changes: num(raw.same_doc_changes),
    other_changed_docs: num(raw.other_changed_docs),
    other_changed: rows(raw.other_changed, (r) => (typeof r.name === 'string' && r.name ? { kind: str(r.kind), name: r.name } : null)).slice(0, 5),
  };
}

export function parseDocProjects(raw: unknown): ProjectCompareRow[] | null {
  if (!isObj(raw) || !Array.isArray(raw.rows)) return null;
  return rows(raw.rows, (r) => (typeof r.project === 'string'
    ? {
        project: r.project,
        called: num(r.called),
        rule_miss: num(r.rule_miss),
        recall_miss: num(r.recall_miss),
        judged_miss: num(r.judged_miss),
        human_turns: num(r.human_turns),
        has_rule: r.has_rule === null ? null : bool(r.has_rule, false),
      }
    : null));
}

// ── 화면 판정 ─────────────────────────────────────────────────────────────────
/** none = 구성 칸 없음(옛 서버, '-'), empty = 분모 0('사례 없음', K5 보강), count = 1~9('사례 n/10'), rate = %. */
export type CaseRatio =
  | { kind: 'none' }
  | { kind: 'empty' }
  | { kind: 'count'; called: number; total: number; needed: number }
  | { kind: 'rate'; rate: number; called: number; total: number };

/** K1 분모와 K5 '사례 n/10'. 문서 건강 5.0 의 ruleRatio 와 같은 모양이다(같은 글자 부품으로 그린다). */
export function caseRate(p: (Pick<CaseRateParts, 'called' | 'rule_miss' | 'recall_miss' | 'judged_miss'> & Partial<CaseRateParts>) | null): CaseRatio {
  if (!p) return { kind: 'none' };
  const total = p.called + p.rule_miss + p.recall_miss + p.judged_miss;
  if (total <= 0) return { kind: 'empty' };
  if (total < RATE_MIN_CASES) return { kind: 'count', called: p.called, total, needed: RATE_MIN_CASES };
  return { kind: 'rate', rate: p.called / total, called: p.called, total };
}

/** K6 — 비교는 서버가 ready 라고 할 때만(양쪽 사람 턴 min_turns 이상, 창이 다 지남, 원본이 남아 있음). */
export function effectComparable(e: DocEffect): boolean {
  return e.status === 'ready';
}

// ── 읽기·저장 ─────────────────────────────────────────────────────────────────
export type DocRead<T> =
  | { kind: 'ready'; data: T }
  | { kind: 'unavailable' }
  | { kind: 'unreadable' };

function docUrl(docId: number, tail: string, q: DocsHealthQuery): string {
  const qs = new URLSearchParams();
  if (isNum(q.from)) qs.set('from', String(q.from));
  if (isNum(q.to)) qs.set('to', String(q.to));
  if (q.project && q.project !== GLOBAL_PROJECT_KEY) qs.set('project', q.project);
  const s = qs.toString();
  return `/api/docs-health/docs/${docId}/${tail}${s ? `?${s}` : ''}`;
}

/**
 * 서버가 계산 중(202 computing — 문서 건강 계산을 같이 쓰는 cases·projects)일 때 retry_after_ms 가 없으면 쓰는 간격.
 * COMPUTING_GIVE_UP_MS 넘게 기다리면 읽지 못함(개요·연계 흐름과 같은 규칙).
 */
const RETRY_DEFAULT_MS = 1_500;

type DocReadOnce<T> = DocRead<T> | { kind: 'stale'; data: T; retryAfterMs: number } | { kind: 'computing'; retryAfterMs: number };

async function readDocOnce<T>(url: string, parse: (raw: unknown) => T | null, signal?: AbortSignal): Promise<DocReadOnce<T>> {
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (res.status === 404) return { kind: 'unavailable' };
    if (!res.ok) return { kind: 'unreadable' };
    const json = (await res.json()) as { success?: boolean; status?: unknown; data?: unknown; retry_after_ms?: unknown };
    if (!json.success) return { kind: 'unreadable' };
    // 202 도 res.ok 다 — data 없는 본문을 풀어 '읽지 못함' 으로 끝내면 카드가 조용히 빠진다(bug-02, 5.1 부터).
    const retryAfterMs = isNum(json.retry_after_ms) && json.retry_after_ms > 0 ? json.retry_after_ms : RETRY_DEFAULT_MS;
    if (res.status === 202 || json.status === 'computing') return { kind: 'computing', retryAfterMs };
    const data = parse(json.data);
    if (!data) return { kind: 'unreadable' };
    return json.status === 'stale' ? { kind: 'stale', data, retryAfterMs } : { kind: 'ready', data };
  } catch {
    return { kind: 'unreadable' };
  }
}

/** ms 기다린다. 취소되면 false. */
function waitFor(ms: number, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 한 번 읽고, 계산 중이면 다 될 때까지(한도 안에서) 다시 읽는다 — 호출처는 계산 중을 보지 않는다(로딩으로 남는다).
 * 지난 값(stale)은 그대로 돌려준다. onNote 이 true 를 돌려주면 새 값까지 더 읽고, 못 읽으면 지난 값으로 끝낸다.
 */
async function readDoc<T>(url: string, parse: (raw: unknown) => T | null, signal?: AbortSignal, onNote?: (data: T) => boolean): Promise<DocRead<T>> {
  const started = Date.now();
  let last: DocRead<T> | null = null;
  for (;;) {
    const r = await readDocOnce(url, parse, signal);
    if (r.kind === 'stale') {
      last = { kind: 'ready', data: r.data };
      if (!onNote?.(r.data)) return last;
    } else if (r.kind !== 'computing') return r.kind === 'ready' ? r : last ?? r;
    if (Date.now() - started > COMPUTING_GIVE_UP_MS || !(await waitFor(r.retryAfterMs, signal))) return last ?? { kind: 'unreadable' };
  }
}

/** onUnread 를 주면 규칙을 다 읽지 못한 값은 그리로 먼저 주고, 다 읽은 값이 올 때까지 다시 읽는다. */
export function fetchDocCases(
  docId: number,
  q: DocsHealthQuery,
  signal?: AbortSignal,
  onUnread?: (data: DocCases) => void,
): Promise<DocRead<DocCases>> {
  return readDoc(docUrl(docId, 'cases', q), parseDocCases, signal, onUnread && ((data) => {
    if (data.rules_unread) onUnread(data);
    return data.rules_unread;
  }));
}

/**
 * 효과는 기간과 무관하다(고친 날 전후 고정 창) — 프로젝트만 붙인다(없으면 서버가 고른다).
 * 고친 적 없는 문서(changed_at null)는 ready + data null 로, 읽지 못함과 나눈다.
 */
export async function fetchDocEffect(docId: number, project: string | null, signal?: AbortSignal): Promise<DocRead<DocEffect | null>> {
  return readDoc(docUrl(docId, 'effect', { project }), (raw) => (isObj(raw) ? { v: parseDocEffect(raw) } : null), signal)
    .then((r) => (r.kind === 'ready' ? { kind: 'ready', data: r.data.v } : r));
}

export function fetchDocProjects(
  docId: number,
  q: DocsHealthQuery,
  signal?: AbortSignal,
  onNote?: (rows: ProjectCompareRow[]) => void,
): Promise<DocRead<ProjectCompareRow[]>> {
  return readDoc(docUrl(docId, 'projects', q), parseDocProjects, signal, onNote && ((rows) => { onNote(rows); return true; }));
}

/**
 * 개요 목록에 없는 번호가 어느 문서였나 — 지워진 사본의 번호로 연 옛 주소. 물을 번호가 없으면(null) 묻지 않는다.
 * 답을 기다리는 동안은 undefined, 모르는 번호이거나 못 읽었으면 null.
 */
export function useOldDocName(docId: number | null): { kind: string; name: string } | null | undefined {
  const [answer, setAnswer] = useState<{ docId: number; doc: { kind: string; name: string } | null } | null>(null);
  useEffect(() => {
    if (docId === null) return;
    const ctrl = new AbortController();
    void readDoc(
      docUrl(docId, 'name', {}),
      (raw) => (isObj(raw) && typeof raw.kind === 'string' && typeof raw.name === 'string' ? { kind: raw.kind, name: raw.name } : null),
      ctrl.signal,
    ).then((r) => {
      if (!ctrl.signal.aborted) setAnswer({ docId, doc: r.kind === 'ready' ? r.data : null });
    });
    return () => ctrl.abort();
  }, [docId]);
  return docId !== null && answer?.docId === docId ? answer.doc : undefined;
}

async function write(url: string, init: RequestInit): Promise<boolean> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return false;
    // 다른 /api 와 같은 봉투 — 성공은 success(POST data = verdict·judged_at, DELETE data = deleted, 없던 판정도 200).
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch {
    return false;
  }
}

/** 판정 저장(같은 턴·문서면 덮어씀 — K4 바꾸기). 성공하면 true. */
export function saveVerdict(body: { turn_id: string; doc_id: number; verdict: Verdict }): Promise<boolean> {
  return write(VERDICTS_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

/** 판정 지우기(되돌리기). 없던 판정이어도 서버는 성공으로 답한다. */
export function deleteVerdict(turnId: string, docId: number): Promise<boolean> {
  const qs = new URLSearchParams({ turn_id: turnId, doc_id: String(docId) });
  return write(`${VERDICTS_PATH}?${qs.toString()}`, { method: 'DELETE' });
}
