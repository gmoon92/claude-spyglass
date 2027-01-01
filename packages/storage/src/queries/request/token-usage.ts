/**
 * 토큰 사용량 — 대시보드 '요청·토큰'·24시간 토큰 카드의 단일 출처 (ux-clarity A6).
 *
 * @description
 *   정의(사용자 결정):
 *    - 요청 = 모델 API 호출 수. 토큰 = 입력 + 출력 + 캐시 쓰기 + 캐시 읽기(캐시 포함 전체).
 *    - 프록시를 거친 호출은 proxy_requests(API 호출 1건 = 1행, 실측)를 쓴다.
 *    - 프록시 기록이 없는 호출은 훅 행(requests)으로 추정하고 `estimated_*` 로 따로 알린다. 세션이 아니라 호출마다 정한다 —
 *      프록시를 도중에 켜거나 끈 세션에는 둘이 섞여 있다.
 *
 *   훅 추정 규칙(예전 집계가 틀린 이유를 피한다):
 *    - transcript 는 한 API 응답의 블록마다 같은 usage 를 반복해 적는다. 그래서 병렬 도구 행들이 같은 usage 를
 *      갖는다 → api_request_id(message id)가 같으면 한 번만 센다. 훅이 프록시 없이도 transcript 의 응답 id 를
 *      도구 행에 남긴다(server hook/persist.ts).
 *    - id 가 없는 행(그 수정 전에 쌓인 프록시 없는 세션 행)은 같은 세션 + 같은 usage 4값(입력·출력·캐시 쓰기·읽기)이면
 *      같은 응답으로 본다. 한 응답의 줄들은 usage 가 모두 같고(실제 transcript 240건 확인), 다른 응답이 4값까지 같을
 *      일은 사실상 없다. 토큰이 모두 0 인 행은 모델 호출이 아니라 세지 않는다.
 *    - prompt 행 usage 는 UserPromptSubmit 시점 transcript 의 마지막 assistant 값(= 직전 턴 마지막 호출)이라
 *      그 프롬프트의 값이 아니고, 직전 response 행과 겹친다 → 제외한다.
 *    - pre_tool(진행 중) 행은 usage 가 0 이라 제외한다.
 *    - 프록시 기록이 있는가: 번호가 있으면 번호로만 본다(훅의 usage 는 답이 끝나기 전 값일 수 있어 프록시와 다르다).
 *      번호가 없으면 같은 세션 + 같은 usage 4값으로 본다.
 *
 *   세는 곳: 호출마다 한 행인 표(api_calls)와 그 시간 합계에서 읽는다(usage/usage-rows.ts, Migration 094). 위 규칙은 그 표를 채울 때
 *   적용한다(usage/api-calls.ts). 여기서는 더하기만 하므로, 묻는 기간이 달라도 한 응답은 한 번만 든다.
 *
 *   호출 흐름:
 *    - server routes/dashboard.ts → summary.totalRequests·totalTokens·tokensEstimated
 *    - metrics calculators/burn-rate.ts → 좌하단 24시간 토큰 카드(시간 버킷)
 *    - metrics calculators/cache-trend.ts → 캐시 적중률 카드(getCacheUsageHourly — 같은 호출 목록의 입력·캐시 토큰)
 *    - storage aggregate-cache.ts getCacheStats → 오른쪽 캐시 패널(getCacheUsageTotals — 같은 호출 목록, 기간 합)
 *    - storage metrics/usage.ts → 모델 도넛·모델별 캐시 표(getTokenUsageByModel — 같은 호출 목록, 모델별 합)
 */

import type { Database } from 'bun:sqlite';
import { inScope, type ProjectScope } from '../project-scope';
import { usageWeight } from '../../domain/usage-weight';
import { covers as usageCovered, hourOf } from '../usage/api-calls';
import { projectAliasNumbers } from '../alias-numbers';
import { canonicalProjectNameExpr, projectNameIn } from '../project-alias';
import { rawKeptFrom, sessionUsageRows, usageRows, type UsageRow } from '../usage/usage-rows';

/** 기간 합계. */
export interface TokenUsageTotals {
  /** 모델 API 호출 수(프록시 행 수 + 프록시에 없는 훅 응답 수). */
  requests: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  /** 입력 + 출력 + 캐시 쓰기 + 캐시 읽기. */
  tokens_total: number;
  /** 훅 추정으로 센 호출 수·토큰(프록시를 거치지 않은 호출 몫). */
  estimated_requests: number;
  estimated_tokens: number;
  /** 추정이 섞였으면 true — 화면에 '추정' 표시. */
  estimated: boolean;
}

/** 시간 버킷 1칸. hour_ts 는 ms(시 단위 내림). */
export interface TokenUsageHourRow {
  hour_ts: number;
  tokens: number;
  requests: number;
  estimated_tokens: number;
}

/** 캐시 적중률용 시간 버킷 1칸. hour_ts 는 ms(시 단위 내림). */
export interface CacheUsageHourRow {
  hour_ts: number;
  tokens_input: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  /** 이 시간의 호출 중 훅 추정(프록시 기록이 없는 호출)으로 센 수. */
  estimated_requests: number;
}

const HOUR_MS = 3_600_000;

/** 기간 안의 호출. 프로젝트 범위가 있으면 세션을 모르는 프록시 기록은 어느 프로젝트인지 몰라 뺀다(inScope). keptSums 는 usageRows. */
function collectCalls(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null, keptSums?: boolean): UsageRow[] {
  const calls = usageRows(db, fromTs, toTs, keptSums);
  return scope ? calls.filter((c) => inScope(scope, c.sessionId)) : calls;
}

/** fromTs 뒤에 쓰고 정리로 세션 행이 지워진 세션까지 넣은 범위 — 어느 프로젝트였는지는 합계에 복사해 둔 이름으로 안다. */
export function withGoneSessions(db: Database, scope: ProjectScope | null, fromTs = 0): ProjectScope | null {
  if (!scope) return null;
  const m = projectNameIn(db, 'project_name', scope.project);
  const gone = db.query(`SELECT DISTINCT session_id AS id FROM usage_by_session_hour
    WHERE hour >= ? AND hour < ? AND ${m.sql} AND session_id NOT IN (SELECT id FROM sessions)`)
    .all(hourOf(fromTs), rawKeptFrom(db), ...m.params) as Array<{ id: string }>;
  const ids = [...scope.sessionIds, ...gone.map((r) => r.id)];
  return { ...scope, sessionIds: new Set(ids), idsJson: JSON.stringify(ids) };
}

function callTotal(c: UsageRow): number {
  return c.input + c.output + c.cacheCreation + c.cacheRead;
}

/** 기간 합계(from/to 생략 = 전체). scope 가 있으면 그 프로젝트 세션의 호출만. */
export function getTokenUsageTotals(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): TokenUsageTotals {
  const t: TokenUsageTotals = {
    requests: 0, tokens_input: 0, tokens_output: 0, cache_creation_tokens: 0, cache_read_tokens: 0,
    tokens_total: 0, estimated_requests: 0, estimated_tokens: 0, estimated: false,
  };
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    const total = callTotal(c);
    t.requests += c.calls;
    t.tokens_input += c.input;
    t.tokens_output += c.output;
    t.cache_creation_tokens += c.cacheCreation;
    t.cache_read_tokens += c.cacheRead;
    t.tokens_total += total;
    if (c.estimated) { t.estimated_requests += c.calls; t.estimated_tokens += total; }
  }
  t.estimated = t.estimated_requests > 0;
  return t;
}

/** 모델별 합계 1행 — 모델 도넛·모델별 캐시 표. */
export interface TokenUsageByModelRow {
  model: string;
  requests: number;
  tokens_input: number;
  tokens_output: number;
  cache_creation_tokens: number;
  cache_read_tokens: number;
  /** 입력 + 출력 + 캐시 쓰기 + 캐시 읽기. */
  tokens_total: number;
  /** 사용량(usageWeight, 소수 첫째 자리). */
  weight: number;
}

/**
 * 모델별 합계(호출 수 내림차순) — 기간 합과 같은 호출 목록이라 도넛·모델별 캐시 표·대시보드 숫자가 맞는다.
 * 모델을 모르는 호출과 `<synthetic>` 같은 꺾쇠 이름(실제 모델 호출이 아님)은 뺀다(예전 도넛과 같은 규칙).
 */
export function getTokenUsageByModel(
  db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null, keptSums?: boolean,
): TokenUsageByModelRow[] {
  const byModel = new Map<string, TokenUsageByModelRow>();
  for (const c of collectCalls(db, fromTs, toTs, scope, keptSums)) {
    if (!c.model || /^<.*>$/.test(c.model)) continue;
    let m = byModel.get(c.model);
    if (!m) {
      m = { model: c.model, requests: 0, tokens_input: 0, tokens_output: 0, cache_creation_tokens: 0, cache_read_tokens: 0, tokens_total: 0, weight: 0 };
      byModel.set(c.model, m);
    }
    m.requests += c.calls;
    m.tokens_input += c.input;
    m.tokens_output += c.output;
    m.cache_creation_tokens += c.cacheCreation;
    m.cache_read_tokens += c.cacheRead;
    m.tokens_total += callTotal(c);
  }
  for (const m of byModel.values()) {
    const weight = usageWeight({ input: m.tokens_input, output: m.tokens_output, cacheCreation: m.cache_creation_tokens, cacheRead: m.cache_read_tokens });
    m.weight = Math.round(weight * 10) / 10;
  }
  return [...byModel.values()].filter((m) => m.requests > 0).sort((a, b) => b.requests - a.requests || b.tokens_total - a.tokens_total);
}

/** 시간 버킷 합계(데이터 있는 시간만, 오름차순). 빈 시간 채우기는 호출처(metrics fillHourSlots) 몫. */
export function getTokenUsageHourly(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): TokenUsageHourRow[] {
  const byHour = new Map<number, TokenUsageHourRow>();
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    const h = Math.floor(c.timestamp / HOUR_MS) * HOUR_MS;
    const row = byHour.get(h) ?? { hour_ts: h, tokens: 0, requests: 0, estimated_tokens: 0 };
    const total = callTotal(c);
    row.tokens += total;
    row.requests += c.calls;
    if (c.estimated) row.estimated_tokens += total;
    byHour.set(h, row);
  }
  return [...byHour.values()].filter((h) => h.requests > 0).sort((a, b) => a.hour_ts - b.hour_ts);
}

/**
 * 캐시 적중률용 시간 버킷(데이터 있는 시간만, 오름차순) — getTokenUsageHourly 와 같은 호출 목록(프록시 실측 우선,
 * 프록시 기록이 없는 호출은 훅 추정·중복 제거, prompt 행 제외). 빈 시간 채우기·적중률 계산은 호출처(metrics cache-trend) 몫.
 */
export function getCacheUsageHourly(db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null): CacheUsageHourRow[] {
  const byHour = new Map<number, CacheUsageHourRow>();
  const calls = new Map<number, number>();
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    const h = Math.floor(c.timestamp / HOUR_MS) * HOUR_MS;
    const row = byHour.get(h) ?? { hour_ts: h, tokens_input: 0, cache_read_tokens: 0, cache_creation_tokens: 0, estimated_requests: 0 };
    calls.set(h, (calls.get(h) ?? 0) + c.calls);
    row.tokens_input += c.input;
    row.cache_read_tokens += c.cacheRead;
    row.cache_creation_tokens += c.cacheCreation;
    if (c.estimated) row.estimated_requests += c.calls;
    byHour.set(h, row);
  }
  return [...byHour.values()].filter((h) => calls.get(h.hour_ts)! > 0).sort((a, b) => a.hour_ts - b.hour_ts);
}

/** 캐시 적중률용 기간 합계. */
export interface CacheUsageTotals {
  tokens_input: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  /** 훅 추정(프록시 기록이 없는 호출)으로 센 호출이 섞였는가. */
  estimated: boolean;
}

/**
 * 캐시 적중률용 기간 합계 — getCacheUsageHourly 와 같은 호출 목록을 기간 경계(ms) 그대로 합한다.
 * 오른쪽 캐시 패널과 왼쪽 캐시 카드가 같은 기간이면 같은 값을 내게 하는 출처(ux-clarity D-9·D-21·X3).
 */
export function getCacheUsageTotals(
  db: Database, fromTs?: number, toTs?: number, scope?: ProjectScope | null,
): CacheUsageTotals {
  const t: CacheUsageTotals = { tokens_input: 0, cache_read_tokens: 0, cache_creation_tokens: 0, estimated: false };
  let estimated = 0;
  for (const c of collectCalls(db, fromTs, toTs, scope)) {
    t.tokens_input += c.input;
    t.cache_read_tokens += c.cacheRead;
    t.cache_creation_tokens += c.cacheCreation;
    if (c.estimated) estimated += c.calls;
  }
  t.estimated = estimated > 0;
  return t;
}

/** 오늘 사용량과 평소 대비(GET /api/usage/today). */
export interface UsageToday {
  /** 오늘 자정(로컬)부터 지금까지 사용량(비용 무게, 소수 첫째 자리). */
  weight: number;
  /** 같은 범위의 토큰 4종 합(원 토큰 — 2차 글자). */
  tokens: number;
  /** 지난 14일 중 쓴 날의 "같은 시각까지 누적" 중앙값. 쓴 날이 7일 미만이면 null. */
  typical_weight: number | null;
  /** weight / typical_weight(소수 둘째 자리). typical 이 null 이거나 0 이면 null — 화면은 오늘 값만. */
  ratio: number | null;
  /** 지난 14일 중 쓴 날 수. */
  days_of_history: number;
  /** 계산 기준 시각(ms). */
  as_of: number;
  /** 오늘 시작(로컬 자정, ms). */
  day_start: number;
  /** 최근 14일 일별(오늘 포함, 오래된 순) — 홈 14일 막대. 쓰지 않은 날도 0 으로 칸이 있다. 오늘은 지금까지. */
  days: UsageDay[];
  /** 오늘 사용량이 큰 세션 3개(세션을 모르는 프록시 호출은 뺀다) — 홈 비싼 세션. */
  top_sessions: UsageTopSession[];
}

export interface UsageDay {
  day_start: number;
  weight: number;
  tokens: number;
  /** 그날 호출이 있었던 세션 수(세션을 모르는 호출은 세지 않는다). */
  sessions: number;
}

export interface UsageTopSession {
  session_id: string;
  weight: number;
  tokens: number;
  /** 정리로 세션 행이 지워진 세션만 — 합계에 복사해 둔 프로젝트 이름과 그 가리기 번호(getTopUsageSessions). */
  project_name?: string;
  project_alias_no?: number | null;
}

/** 홈 14일 막대 칸 수(오늘 포함). */
export const USAGE_CHART_DAYS = 14;
/** 홈 비싼 세션 수. */
const USAGE_TOP_SESSIONS = 3;

/**
 * 기간 안 사용량(비용 무게)이 큰 세션 — 홈 「비싼 세션」(5.2 4b-2, 컨펌 K3·B2). 기간 단추(오늘·7일·30일·전체·직접 지정)를 따른다.
 * 호출 목록은 다른 토큰 숫자와 같은 collectCalls, 무게는 오늘 사용량과 같은 usageWeight. 세션을 모르는 프록시 호출은 뺀다.
 * from/to 생략 = 전체. 원본이 지워진 기간의 합계까지 센다. 무게 큰 순, 같으면 세션 id 순(순서가 흔들리지 않게).
 */
export function getTopUsageSessions(
  db: Database,
  range: { fromTs?: number; toTs?: number } = {},
  limit: number = USAGE_TOP_SESSIONS,
  scope: ProjectScope | null = null,
): UsageTopSession[] {
  const top = [...sumBySession(collectCalls(db, range.fromTs, range.toTs, withGoneSessions(db, scope, range.fromTs), true)).entries()]
    .filter(([, v]) => v.weight > 0)
    .sort((a, b) => b[1].weight - a[1].weight || (a[0] < b[0] ? -1 : 1))
    .slice(0, limit)
    .map(([id, v]) => ({ session_id: id, weight: round(v.weight, 1), tokens: v.tokens }));
  return withCopiedProject(db, top);
}

/** 세션 행이 지워진 세션은 화면의 세션 목록에 없다 — 합계에 복사해 둔 프로젝트 이름을 붙인다. */
function withCopiedProject(db: Database, sessions: UsageTopSession[]): UsageTopSession[] {
  const copied = db.query(`SELECT ${canonicalProjectNameExpr(db, 'u.project_name')} AS name FROM usage_by_session_hour u
    WHERE session_id = ?1 AND project_name IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sessions WHERE id = ?1)
    ORDER BY hour DESC LIMIT 1`);
  let numbers: Map<string, number> | undefined;
  return sessions.map((s) => {
    const name = (copied.get(s.session_id) as { name: string } | null)?.name;
    if (!name) return s;
    numbers ??= projectAliasNumbers(db);
    return { ...s, project_name: name, project_alias_no: numbers.get(name) ?? null };
  });
}

/**
 * 세션별 사용량(비용 무게, 지워진 기간의 합계까지) — 세션 목록·상세 「사용량」 칸(5.2, 기획 D3 「1차 숫자는 비용 무게」).
 * 홈 「비싼 세션」 의 「전체」 값과 같다(같은 합계, usageWeight, 같은 반올림).
 * 넘긴 세션의 행만 한 번에 읽는다. 호출이 없는 세션은 0.
 */
export function getSessionUsageWeights(db: Database, sessionIds: Iterable<string>): Map<string, number> {
  const ids = [...sessionIds];
  const sums = sumBySession(sessionUsageRows(db, ids));
  const out = new Map<string, number>();
  for (const id of ids) out.set(id, round(sums.get(id)?.weight ?? 0, 1));
  return out;
}

interface SessionSum { calls: number; weight: number; tokens: number }

/** 호출 목록 → 세션별 무게·토큰 합. 세션을 모르는 프록시 호출은 뺀다. */
export function sumBySession(calls: UsageRow[]): Map<string, SessionSum> {
  const bySession = new Map<string, SessionSum>();
  for (const c of calls) {
    if (!c.sessionId) continue;
    const s = bySession.get(c.sessionId) ?? { calls: 0, weight: 0, tokens: 0 };
    s.calls += c.calls;
    s.weight += usageWeight(c);
    s.tokens += callTotal(c);
    bySession.set(c.sessionId, s);
  }
  for (const [id, s] of bySession) if (s.calls <= 0) bySession.delete(id);
  return bySession;
}


/** 평소를 재는 날의 수. 보는 날의 앞이고, 보는 날 자신은 들지 않는다. */
export const USUAL_DAYS = 14;
/** 쓴 날이 이보다 적으면 평소와 비교하지 않는다(ADR-002 CON-007). */
export const USAGE_TODAY_MIN_DAYS = 7;

/** 서버가 도는 Mac 의 로컬 자정(ms). 서버·화면·메뉴 막대가 같은 기기라 로컬 시간대가 사용자 시간대다. */
export function localDayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export const round = (n: number, digits: number): number => Math.round(n * 10 ** digits) / 10 ** digits;

/**
 * 오늘 사용량과 평소 대비 — 홈 "오늘" 카드·메뉴 막대 ③ "오늘 평소의 1.3배" 의 단일 출처(ADR-002 결정 3).
 *
 * 평소 = 지난 14일 중 쓴 날(그날 하루 사용량 > 0)들의 "자정부터 지금과 같은 시각까지" 누적 사용량의 중앙값.
 *   하루 전체 평균과 비교하면 아침에 열 때 늘 "평소보다 적음" 이 되므로 같은 시각까지만 잰다.
 *   평균이 아니라 중앙값 — 하루 크게 쓴 날 하나가 평소를 끌어올리지 않게.
 *   "지금과 같은 시각" 은 자정부터 지난 시간(ms)으로 잰다. 일광 절약 시간이 바뀌는 날은 한 시간 어긋난다.
 * 호출 목록은 다른 토큰 숫자와 같은 collectCalls(프록시 실측 + 훅 추정, 중복 제거)다. 하루마다 하루치와 「같은 시각까지」 를 따로 읽는다.
 * 원본이 정리된 날은 시간 합계로 센다. 「같은 시각까지」 의 마지막 한 시간만 지난 분만큼 나눈 어림이다.
 * 함께 주는 것: 최근 14일 일별(days, 홈 14일 막대), 오늘 사용량 큰 세션 3개(top_sessions, 홈 비싼 세션).
 * project 가 있으면 그 프로젝트 세션의 호출만 센다(홈 프로젝트 필터 — 세션을 모르는 프록시 호출은 빠진다).
 */
export function getUsageToday(db: Database, now: number = Date.now(), project: ProjectScope | null = null): UsageToday {
  const dayStart = localDayStart(now);
  const elapsed = now - dayStart;
  // 날짜는 Date 로 하루씩 거슬러 간다(일광 절약 시간 날도 로컬 자정이 맞게).
  const startOf = (daysAgo: number): number => {
    const d = new Date(dayStart);
    d.setDate(d.getDate() - daysAgo);
    return d.getTime();
  };
  const scope = withGoneSessions(db, project, startOf(USUAL_DAYS));
  const between = usageReader(db, startOf(USUAL_DAYS), now, scope);
  const keptFrom = rawKeptFrom(db);
  /** 그날 자정부터 지금과 같은 시각까지의 무게. */
  const untilNow = (start: number): number => {
    const end = start + elapsed;
    const lastHour = hourOf(end);
    if (lastHour >= keptFrom) return sumWeight(between(start, end));
    return sumWeight(between(start, lastHour - 1)) + sumWeight(between(lastHour, lastHour + HOUR_MS - 1)) * (end - lastHour) / HOUR_MS;
  };

  const past = Array.from({ length: USUAL_DAYS }, (_, i) => {
    const start = startOf(i + 1);
    return { ...sumDay(start, between(start, startOf(i) - 1)), untilNow: untilNow(start) };
  });
  const used = past.filter((d) => d.weight > 0);
  const typical = used.length >= USAGE_TODAY_MIN_DAYS ? round(median(used.map((d) => d.untilNow)), 1) : null;

  const today = between(dayStart, now);
  const { weight, tokens, sessions } = sumDay(dayStart, today);
  const day = (d: UsageDay): UsageDay => ({ day_start: d.day_start, weight: round(d.weight, 1), tokens: d.tokens, sessions: d.sessions });
  return {
    weight: round(weight, 1),
    tokens,
    typical_weight: typical,
    ratio: typical ? round(weight / typical, 2) : null,
    days_of_history: used.length,
    as_of: now,
    day_start: dayStart,
    days: [...past.slice(0, USAGE_CHART_DAYS - 1).reverse(), { day_start: dayStart, weight, tokens, sessions }].map(day),
    top_sessions: [...sumBySession(today).entries()]
      .sort((a, b) => b[1].weight - a[1].weight)
      .slice(0, USAGE_TOP_SESSIONS)
      .map(([id, v]) => ({ session_id: id, weight: round(v.weight, 1), tokens: v.tokens })),
  };
}

export interface TypicalDay {
  /** 오늘 쓴 양(비용 무게). */
  weight: number;
  /** 평소 하루에 쓴 양. 쓴 날이 7일이 안 되면 null. */
  typical_day: number | null;
  /** 가장 오래된 기록의 시각. */
  first_at: number | null;
}

/**
 * 오늘 쓴 양과 평소 하루 — 평소 하루는 오늘의 앞 14일 가운데 쓴 날의 하루치 중앙값이고, 오늘은 넣지 않는다.
 * getUsageToday 의 ratio 는 「같은 시각까지」 견주어 새벽에는 평소 값이 0 에 가깝다. 많이 쓴 날을 가려내는 데는 하루치를 쓴다.
 */
export function getTypicalDay(db: Database, now: number): TypicalDay {
  const { weight, days } = getUsageToday(db, now);
  // 14일 막대에는 오늘이 들어 앞선 날이 열사흘뿐이다.
  const next = new Date(days[0]!.day_start);
  const first = next.setDate(next.getDate() - 1);
  const end = days[0]!.day_start - 1;
  const oldest = sumDay(first, usageReader(db, first, end)(first, end)).weight;
  const used = [oldest, ...days.slice(0, -1).map((d) => d.weight)].filter((w) => w > 0);
  const { t } = db.query(`SELECT MIN(t) AS t FROM (
    SELECT MIN(hour) AS t FROM usage_by_session_hour UNION ALL SELECT MIN(timestamp) FROM proxy_requests UNION ALL SELECT MIN(timestamp) FROM requests)`)
    .get() as { t: number | null };
  return { weight, typical_day: used.length >= USAGE_TODAY_MIN_DAYS ? median(used) : null, first_at: t };
}

/**
 * [since, until] 안의 짧은 기간을 여러 번 읽는 함수(원본이 정리된 날은 시간 합계로) — 홈 14일 막대와 주간 요약이 같은 값을 내게 같이 쓴다.
 * 표를 아직 채우지 않았으면 원본을 한 번만 읽어 나눠 쓴다.
 */
export function usageReader(db: Database, since: number, until: number, scope: ProjectScope | null = null): (from: number, to: number) => UsageRow[] {
  const source = usageCovered(db, since) ? null : collectCalls(db, since, until, scope);
  return (from, to) => source?.filter((c) => c.timestamp >= from && c.timestamp <= to) ?? collectCalls(db, from, to, scope, true);
}

const sumWeight = (calls: UsageRow[]): number => calls.reduce((n, c) => n + usageWeight(c), 0);

export function sumDay(day_start: number, calls: UsageRow[]): UsageDay {
  return { day_start, weight: sumWeight(calls), tokens: calls.reduce((n, c) => n + callTotal(c), 0), sessions: sumBySession(calls).size };
}

/** 정리로 세션 행이 지워진 세션에 남은 합계. */
export interface CleanedSessionTotals {
  calls: number;
  usage_weight: number;
  /** 호출이 가장 많은 모델. */
  model: string | null;
  /** 합계에 남은 첫·마지막 시간(정각). */
  first_at: number;
  last_at: number;
  project_name?: string;
  project_alias_no?: number | null;
}

interface CleanedRow { model: string; first_at: number; last_at: number; calls: number; i: number; o: number; cc: number; cr: number }

/**
 * 원본이 정리된 세션의 상세가 「남은 것」을 보이게 시간 합계(usage_by_session_hour)를 모은다. 남은 합계가 없으면 null.
 * 무게는 홈 「비싼 세션」과 같은 usageWeight. 세션 행이 있는 세션에는 부르지 않는다(원본에서 센다).
 */
export function getCleanedSessionTotals(db: Database, sessionId: string): CleanedSessionTotals | null {
  const rows = db.query(`SELECT model, MIN(hour) AS first_at, MAX(hour) AS last_at, SUM(calls) AS calls, SUM(tokens_input) AS i,
      SUM(tokens_output) AS o, SUM(cache_creation_tokens) AS cc, SUM(cache_read_tokens) AS cr
    FROM usage_by_session_hour WHERE session_id = ? GROUP BY model`).all(sessionId) as CleanedRow[];
  const calls = rows.reduce((n, r) => n + r.calls, 0);
  if (calls <= 0) return null;
  const weight = rows.reduce((n, r) => n + usageWeight({ input: r.i, output: r.o, cacheCreation: r.cc, cacheRead: r.cr }), 0);
  const [named] = withCopiedProject(db, [{ session_id: sessionId, weight: 0, tokens: 0 }]);
  return {
    calls,
    usage_weight: round(weight, 1),
    model: [...rows].sort((a, b) => b.calls - a.calls)[0]!.model || null,
    first_at: Math.min(...rows.map((r) => r.first_at)),
    last_at: Math.max(...rows.map((r) => r.last_at)),
    ...(named?.project_name ? { project_name: named.project_name, project_alias_no: named.project_alias_no } : {}),
  };
}
