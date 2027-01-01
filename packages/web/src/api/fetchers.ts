/**
 * api/fetchers.ts — assets/js/api.js render-coupled fetcher 의 데이터-역전 이식 (P3-03).
 *
 * @description
 *   원본 api.js 의 fetcher 들은 fetch 직후 render 함수를 **동기 호출**하는 9개 사이드이펙트를
 *   품고 있었다(dependency-safety.md §5 위험 #1, api.js:276~418):
 *     1. renderProjects(d.projects)        (fetchDashboard:276)
 *     2. setTypeData(...)                  (fetchDashboard:277)
 *     3. setSourceData('model', modelData) (fetchDashboard:287)
 *     4. drawDonut()                       (fetchDashboard:291)
 *     5. renderTypeLegend()                (fetchDashboard:292)
 *     6. setAllSessions + renderBrowserSessions (fetchAllSessions:348-349)
 *     7. renderCachePanel(json.data)       (fetchCacheStats:359)
 *     8. setAllSessions + renderBrowserSessions (fetchSessionsByProject:369-370)
 *     9. renderBurnRate/renderCacheHealth/renderToolCategoriesCard/renderLivePulse/
 *        renderAnomalyBadge                (fetchObservability:403-418)
 *   추가로 fetchDashboard/fetchRequests 는 document.getElementById DOM 쓰기와
 *   FEED_UPDATED CustomEvent dispatch(api.js:326) 도 수행했다.
 *
 *   본 모듈은 **fetch → 파싱/검증 → raw data 반환** 만 한다.
 *     - render·DOM·CustomEvent 사이드이펙트 0. 호출처(후속 React 계층)가 setState 담당.
 *     - store(zustand) 역참조 0 — range/pagination 은 **파라미터로 주입**(api/→stores/ 금지).
 *     - 파싱은 P1-07 Zod(api-schema.ts) 재사용. any 금지 — 반환 타입은 z.infer 로 구체화.
 *     - 실패(HTTP/스키마/abort)는 throw 없이 안전 폴백(null / []) — 원본 silent catch 1:1.
 *
 *   병존: 원본 assets/js/api.js 는 유지된다(소비처 main.js vanilla + 순수 range 유틸 5 소비처).
 *   본 모듈은 신규 React 계층 전용. 순수 range 유틸(getDateRange/buildQuery/setActiveRange)은
 *   api.js 에 그대로 두고 호출처가 그 결과(RangeParams)를 본 fetcher 에 주입한다.
 *
 * @see packages/web/assets/js/api.js (원본)
 * @see packages/web/src/schema/api-schema.ts (P1-07 Zod envelope 빌더)
 * @see packages/web/docs/react-migration/_panel/dependency-safety.md §5 위험 #1
 */

import { z } from 'zod';
import type { Session } from '@spyglass/types';
import { noteAnswer, noteBusy, type OnNote } from '../lib/reread-stale';
import { unpackSources } from '../../../types/src/packed-strings';
import {
  ApiListEnvelopeSchema,
  ApiObjectEnvelopeSchema,
  DashboardEnvelopeSchema,
  parseApiEnvelope,
  type DashboardData,
} from '../schema/api-schema';

const API = '';
const DEFAULT_TIMEOUT_MS = 8000;

// =============================================================================
// 공통 — range/pagination 파라미터 (store 무참조, 호출처 주입)
// =============================================================================

/**
 * 날짜 range 파라미터. 원본 buildQuery 가 getDateRange()로 읽던 모듈 상태를
 * 여기선 **인자로 주입**받아 store/모듈 역참조를 끊는다(데이터 역전 핵심).
 *   - {from,to} : 절대시각(ms epoch). 둘 다 있으면 쿼리에 부착.
 *   - {range:'all'} : metrics 엔드포인트용 명시 전체 기간(api.js getMetricRangeParams 1:1).
 *   - {} : 파라미터 없음('전체' — 서버 기본값).
 */
export type RangeParams = { from?: number; to?: number; range?: string };

/** URLSearchParams 직렬화 — 모듈/store 상태를 읽지 않는 순수 헬퍼(buildQuery 와 달리 무상태). */
function withQuery(base: string, params: Record<string, string | number | undefined>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === '') continue;
    usp.set(k, String(v));
  }
  const qs = usp.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * fetch + envelope Zod 파싱 → ParseResult.ok ? data : fallback. throw·DOM·render 없음.
 *
 * 스키마 인자는 z.ZodTypeAny(Zod 자신이 제네릭 소비처에 쓰는 타입) — passthrough envelope 의
 * input/output variance 와 충돌하지 않는다(z.ZodType<{data:...}> 로 좁히면 TS2345).
 * 런타임 검증은 parseApiEnvelope 가 보장하므로, 검증 통과한 `.data` 를 호출처가 지정한
 * 데이터 타입 T 로 노출한다(반환 타입은 T|F 로 구체화 — any 누출 없음).
 *
 * @param schema ApiListEnvelopeSchema/ApiObjectEnvelopeSchema/DashboardEnvelopeSchema (P1-07)
 * @param fallback HTTP/스키마/abort 실패 시 폴백(null 또는 [])
 */
async function fetchParsed<T, F>(
  url: string,
  schema: z.ZodTypeAny,
  fallback: F,
  signal?: AbortSignal,
  onNote?: OnNote,
): Promise<T | F> {
  return (await fetchParsedResult<T, F>(url, schema, fallback, signal, onNote)).data;
}

/**
 * fetchParsed 와 같되 실패 여부를 함께 돌려준다(ops #15) — 실패(HTTP·형식·네트워크·타임아웃)와
 * 실제 0건을 화면이 구분해 "불러오기 실패 [다시 시도]" 를 보이게 한다.
 */
async function fetchParsedResult<T, F>(
  url: string,
  schema: z.ZodTypeAny,
  fallback: F,
  signal?: AbortSignal,
  onNote?: OnNote,
): Promise<{ data: T | F; failed: boolean; total?: number }> {
  try {
    const res = await fetch(url, { signal: withTimeout(signal) });
    if (!res.ok) {
      await noteBusy(res, onNote);
      return { data: fallback, failed: true };
    }
    const json: unknown = await res.json();
    const parsed = parseApiEnvelope<{ data: T; meta?: { total?: unknown } | null }>(schema as z.ZodType<{ data: T }>, json);
    if (parsed.ok) noteAnswer(json, onNote);
    const total = parsed.ok ? parsed.data?.meta?.total : undefined;
    return parsed.ok && parsed.data ? { data: parsed.data.data, failed: false, ...(typeof total === 'number' ? { total } : {}) } : { data: fallback, failed: true };
  } catch {
    return { data: fallback, failed: true };
  }
}

/**
 * 호출처 signal 과 8초 타임아웃을 **결합**한 AbortSignal 을 만든다.
 *   과거 `signal ?? AbortSignal.timeout(...)` 는 호출처가 signal 을 주면(BrowseLayout 의 모든 fetch
 *   가 그렇다) 타임아웃이 사라져, 서버가 매달리면 그 요청이 무한 대기하고 묶인 Promise.all 이 영영
 *   끝나지 않았다(좌측 스켈레톤 영구 유지 = "멈춤"). signal 유무와 무관하게 타임아웃을 항상 적용한다.
 */
function withTimeout(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// =============================================================================
// 항목 스키마 (P1-07 envelope 빌더 재사용 — passthrough 로 후방호환, any 금지)
// =============================================================================

/** REST 요청 행(최소 계약). 원본 anomaly-bloated-sys ADR-003: bloated_sys/agent_spike 는 서버가 채움 → passthrough 보존. */
const RequestRowSchema = z.object({ id: z.string() }).passthrough();
export type RequestRow = z.infer<typeof RequestRowSchema>;

/**
 * 세션 행 — 도메인 Session(@spyglass/types) 으로 흘러갈 최소 필드. passthrough 로 나머지 보존.
 * /api/sessions · /api/projects/:name/sessions 응답 행의 1급 키는 `id`(server sessions 테이블 PK).
 *   과거 스키마는 `session_id` 를 필수로 요구했으나 응답에 그 키가 없어 z.array 검증이 전건 실패 →
 *   fetchAllSessions/fetchSessionsByProject 가 항상 빈 배열로 폴백, 좌측 세션 리스트가 'No data' 였다.
 *   서버 실제 계약(id)에 맞춰 필수 키를 `id` 로 정정한다(session_id 는 SSE 이벤트 전용 키).
 */
const SessionRowSchema = z.object({ id: z.string() }).passthrough();
type SessionRow = z.infer<typeof SessionRowSchema>;

/** /api/stats/cache data. */
const CacheStatsSchema = z.object({ hit_rate: z.number().optional() }).passthrough();
export type CacheStats = z.infer<typeof CacheStatsSchema>;

/** /api/proxy-requests 행(api.js ProxyRequestRow typedef 1:1 최소). */
const ProxyRequestRowSchema = z
  .object({ id: z.string(), timestamp: z.number() })
  .passthrough();
export type ProxyRequestRow = z.infer<typeof ProxyRequestRowSchema>;

/** /api/proxy-requests/stats data(api.js ProxyStats typedef 1:1 최소). */
const ProxyStatsSchema = z
  .object({ total_requests: z.number().optional(), total_tokens: z.number().optional() })
  .passthrough();
export type ProxyStats = z.infer<typeof ProxyStatsSchema>;

/** 활성 세션 행 — Live Pulse 집계용 last_activity_at 만 필요. */
const ActiveSessionRowSchema = z.object({ last_activity_at: z.number().optional() }).passthrough();
export type ActiveSessionRow = z.infer<typeof ActiveSessionRowSchema>;

const RequestListEnvelope = ApiListEnvelopeSchema(RequestRowSchema);
const SessionListEnvelope = ApiListEnvelopeSchema(SessionRowSchema);
const CacheStatsEnvelope = ApiObjectEnvelopeSchema(CacheStatsSchema);
const ProxyListEnvelope = ApiListEnvelopeSchema(ProxyRequestRowSchema);
const ProxyStatsEnvelope = ApiObjectEnvelopeSchema(ProxyStatsSchema);
const ActiveListEnvelope = ApiListEnvelopeSchema(ActiveSessionRowSchema);

// =============================================================================
// 1. Dashboard — raw DashboardData 반환 (원본 render 5종 제거: :276,277,287,291,292)
// =============================================================================

/**
 * GET /api/dashboard — raw DashboardData 반환.
 * 원본(api.js:240)이 하던 DOM stat 쓰기 + renderProjects/setTypeData/drawDonut/renderTypeLegend +
 * fetchModelUsage(donut) + fetchObservability 트리거는 **전부 제거**. 호출처가 setState 로 처리하고,
 * model-usage·observability 후속 fetch 도 호출처가 오케스트레이션한다.
 * @param range from/to 주입(원본 buildQuery(getDateRange()) 대체)
 */
export async function fetchDashboard(
  range: RangeParams = {},
  signal?: AbortSignal,
  project?: string | null,
  onNote?: OnNote,
): Promise<DashboardData | null> {
  // project — 지표·요청 유형을 그 프로젝트로 좁힌다(projects 표는 늘 전체). null 이면 모든 프로젝트.
  const url = withQuery(`${API}/api/dashboard`, { from: range.from, to: range.to, project: project ?? undefined });
  return fetchParsed<DashboardData, null>(url, DashboardEnvelopeSchema, null, signal, onNote);
}

/** 프로젝트 행(/api/projects — /api/dashboard projects 와 같은 모양). 필드는 Sidebar ProjectLike 가 좁힌다. */
const ProjectListEnvelope = ApiListEnvelopeSchema(z.object({ project_name: z.string() }).passthrough());

/**
 * 세션 화면 프로젝트 목록(5.2 홈·세션 분리) — 홈 숫자 묶음(/api/dashboard)을 부르지 않는다.
 * 실패면 빈 배열(fetchDashboard 와 같은 안전 폴백).
 */
export async function fetchProjects(range: RangeParams = {}, signal?: AbortSignal): Promise<Array<{ project_name: string }>> {
  const url = withQuery(`${API}/api/projects`, { from: range.from, to: range.to });
  return fetchParsed<Array<{ project_name: string }>, Array<{ project_name: string }>>(url, ProjectListEnvelope, [], signal);
}

// =============================================================================
// 2. Requests — raw 행 배열 반환 (원본 FEED_UPDATED dispatch + DOM 쓰기 제거: :326,332,336)
// =============================================================================

/** fetchRequests 파라미터. reqOffset 모듈 상태는 호출처(store)가 관리 → 인자 주입. */
export interface FetchRequestsParams {
  /** 'all' 또는 type 키(by-type 엔드포인트). 원본 reqFilter(api.js:147). */
  filter?: string;
  /** 페이지 크기. 원본 REQ_PAGE=200(api.js:149). */
  limit?: number;
  /** 페이지 오프셋. 원본 reqOffset(api.js:148, 모듈 상태였음). */
  offset?: number;
  range?: RangeParams;
  /** 그 프로젝트 세션의 요청만(프로젝트 선택 전체 적용). null/미지정 = 모든 프로젝트. */
  project?: string | null;
}

/**
 * GET /api/requests | /api/requests/by-type/:type — raw 행 배열 반환.
 * 원본(api.js:304)의 anomalyMap 계산 + FEED_UPDATED CustomEvent dispatch +
 * loadMoreBtn/requestsBody DOM 쓰기는 **제거**. anomaly 매핑·페이지네이션은 호출처 책임.
 */
export async function fetchRequests(params: FetchRequestsParams = {}, signal?: AbortSignal): Promise<RequestRow[]> {
  const { filter = 'all', limit = 200, offset = 0, range = {} } = params;
  const base =
    filter === 'all'
      ? `${API}/api/requests`
      : `${API}/api/requests/by-type/${encodeURIComponent(filter)}`;
  const url = withQuery(base, { limit, offset, from: range.from, to: range.to });
  return fetchParsed<RequestRow[], RequestRow[]>(url, RequestListEnvelope, [], signal);
}

/** fetchRequests 와 같되 실패 여부를 함께(ops #15). 대시보드 최근 요청 표가 쓴다. */
export async function fetchRequestsResult(
  params: FetchRequestsParams = {},
  signal?: AbortSignal,
): Promise<{ rows: RequestRow[]; failed: boolean }> {
  const { filter = 'all', limit = 200, offset = 0, range = {}, project } = params;
  const base =
    filter === 'all'
      ? `${API}/api/requests`
      : `${API}/api/requests/by-type/${encodeURIComponent(filter)}`;
  const url = withQuery(base, { limit, offset, from: range.from, to: range.to, project: project ?? undefined });
  const r = await fetchParsedResult<RequestRow[], RequestRow[]>(url, RequestListEnvelope, [], signal);
  return { rows: r.data, failed: r.failed };
}

// =============================================================================
// 3. Sessions — raw Session[] 반환 (원본 setAllSessions + renderBrowserSessions 제거: :348-349,369-370)
// =============================================================================

/**
 * GET /api/sessions — raw 세션 배열 반환. payload=0 — 제목은 first_human_prompt 로 그리므로 첫 프롬프트 원문은 받지 않는다.
 * 원본(api.js:344)의 setAllSessions(left-panel store)+renderBrowserSessions 는 **제거**.
 */
export async function fetchAllSessions(range: RangeParams = {}, limit = 500, signal?: AbortSignal): Promise<Session[]> {
  const url = withQuery(`${API}/api/sessions`, { limit, from: range.from, to: range.to, payload: 0 });
  const rows = await fetchParsed<SessionRow[], SessionRow[]>(url, SessionListEnvelope, [], signal);
  // SessionRowSchema 는 passthrough — 호출처가 Session 으로 소비. 좁히기 캐스팅(any 미사용).
  return rows as unknown as Session[];
}

/** fetchAllSessions 와 같되 실패 여부(ops #15)와 기간 안 모든 세션 수(total — 받은 줄은 limit 까지)를 함께. 좌측 세션 목록이 쓴다. */
export async function fetchAllSessionsResult(
  range: RangeParams = {},
  limit = 500,
  signal?: AbortSignal,
): Promise<{ rows: Session[]; failed: boolean; total?: number }> {
  const url = withQuery(`${API}/api/sessions`, { limit, from: range.from, to: range.to, payload: 0 });
  const r = await fetchParsedResult<SessionRow[], SessionRow[]>(url, SessionListEnvelope, [], signal);
  return { rows: r.data as unknown as Session[], failed: r.failed, total: r.total };
}

/**
 * GET /api/projects/:name/sessions — 해당 프로젝트 세션만. 돌려주는 모양은 fetchAllSessionsResult 와 같다.
 * 원본(api.js:364)의 getAllSessions().filter merge + setAllSessions + renderBrowserSessions 는
 * **제거** — merge 는 store(호출처) 책임. 본 fetcher 는 프로젝트 결과만 반환.
 */
export async function fetchSessionsByProject(
  projectName: string,
  limit = 200,
  signal?: AbortSignal,
  range: RangeParams = {},
): Promise<{ rows: Session[]; failed: boolean; total?: number }> {
  // range: 날짜 필터 기간(ops #26 — 전체 목록과 같은 기간으로 프로젝트 세션을 따로 읽는다).
  const url = withQuery(`${API}/api/projects/${encodeURIComponent(projectName)}/sessions`, {
    limit,
    from: range.from,
    to: range.to,
    payload: 0,
  });
  const r = await fetchParsedResult<SessionRow[], SessionRow[]>(url, SessionListEnvelope, [], signal);
  return { rows: r.data as unknown as Session[], failed: r.failed, total: r.total };
}

// =============================================================================
// 4. Cache stats — raw CacheStats|null (원본 renderCachePanel 제거: :359)
// =============================================================================

/** GET /api/stats/cache — raw data 반환. 원본(api.js:354) renderCachePanel 제거. */
export async function fetchCacheStats(
  range: RangeParams = {},
  signal?: AbortSignal,
  project?: string | null,
  onNote?: OnNote,
): Promise<CacheStats | null> {
  const url = withQuery(`${API}/api/stats/cache`, { from: range.from, to: range.to, project: project ?? undefined });
  return fetchParsed<CacheStats, null>(url, CacheStatsEnvelope, null, signal, onNote);
}

// =============================================================================
// 5. Observability — 4 payload 묶음 raw 반환 (원본 render 5종 제거: :403-418)
// =============================================================================

/** 옵저빌리티 4 엔드포인트 raw payload 묶음. 원본은 즉시 render; 여기선 데이터만. */
export interface ObservabilityData {
  burnRate: unknown;
  cacheTrend: unknown;
  toolCategories: unknown[];
  activeSessions: ActiveSessionRow[];
}

/** 개별 엔드포인트 안전 fetch — 실패 시 null(원본 safeJson api.js:378 1:1). */
async function safeJsonData(url: string, signal?: AbortSignal): Promise<unknown> {
  try {
    const res = await fetch(url, { signal: withTimeout(signal) });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: unknown };
    return j?.data ?? null;
  } catch {
    return null;
  }
}

/**
 * /api/metrics/{burn-rate,cache-trend,tool-categories} + /api/sessions/active 병렬 호출.
 * 원본(api.js:388)의 renderBurnRate/renderCacheHealth/renderToolCategoriesCard/renderLivePulse/
 * renderAnomalyBadge 5개 render 는 **제거** — raw payload 묶음만 반환. Live Pulse 집계(last_event_ts)·
 * anomaly 판정은 호출처가 raw 에서 파생.
 * @param rangeExtra metrics 라우터용 range(원본 getDateRange→{} | {range:'all'} 분기 결과를 주입)
 */
export async function fetchObservability(rangeExtra: RangeParams = {}, signal?: AbortSignal): Promise<ObservabilityData> {
  const q = { from: rangeExtra.from, to: rangeExtra.to, range: rangeExtra.range };
  const [burnRate, cacheTrend, toolCategoriesRaw, activeRaw] = await Promise.all([
    safeJsonData(withQuery(`${API}/api/metrics/burn-rate`, q), signal),
    safeJsonData(withQuery(`${API}/api/metrics/cache-trend`, q), signal),
    safeJsonData(withQuery(`${API}/api/metrics/tool-categories`, q), signal),
    safeJsonData(`${API}/api/sessions/active`, signal),
  ]);

  const activeParsed = ActiveListEnvelope.safeParse({ data: activeRaw });
  return {
    burnRate,
    cacheTrend,
    toolCategories: Array.isArray(toolCategoriesRaw) ? toolCategoriesRaw : [],
    activeSessions: activeParsed.success ? activeParsed.data.data : [],
  };
}

// =============================================================================
// 6. Proxy — 원본이 이미 raw 반환(api.js:423,434). 이식 동일성 유지(any 금지 강화).
// =============================================================================

/** GET /api/proxy-requests?limit= — raw 행 배열(원본 api.js:423, 이미 사이드이펙트 없음). */
export async function fetchProxyRequests(limit = 50, signal?: AbortSignal): Promise<ProxyRequestRow[]> {
  const url = `${API}/api/proxy-requests?limit=${limit}`;
  return fetchParsed<ProxyRequestRow[], ProxyRequestRow[]>(url, ProxyListEnvelope, [], signal);
}

/** GET /api/proxy-requests/stats?since= — raw data|null(원본 api.js:434). */
export async function fetchProxyStats(since?: number, signal?: AbortSignal): Promise<ProxyStats | null> {
  const sinceMs = since ?? Date.now() - 24 * 60 * 60 * 1000;
  const url = `${API}/api/proxy-requests/stats?since=${sinceMs}`;
  return fetchParsed<ProxyStats, null>(url, ProxyStatsEnvelope, null, signal);
}

// =============================================================================
// 7. Meta docs — /api/meta-docs 카탈로그 raw rows (P4-07 데이터 population 결선)
// =============================================================================
//
// 원본: assets/js/meta-docs-view.js loadMetaDocsLibrary(:460-515) 의 fetch 부분.
//   원본은 fetch 직후 pushLeftCounts/renderHtml/applyDisplayFilter 등 DOM·카운트 사이드이펙트를
//   동기 호출했다. 본 fetcher 는 fetch→파싱→raw rows 만 반환(P3-03 fetchers 동형 — render 0).
//   query 키 이름은 원본 1:1 보존: range 는 fromTs/toTs(:462-464), project 매칭 시 project(:502).
//     - 본 fetcher 는 단일 호출(probe/본 fetch 2단계 + source_root 매칭은 호출처 책임으로 단순화).
//       카탈로그 population 의 최소 계약(project 필터 + range)만 담당한다.

/** 메타 문서 카탈로그 행(/api/meta-docs) — 정렬/필터에 필요한 최소 필드, 나머지 passthrough. */
const MetaDocRowSchema = z.object({}).passthrough();
type MetaDocRowRaw = z.infer<typeof MetaDocRowSchema>;
/** sources 는 줄인 모양(shape=packed) — 푼 뒤에 돌려준다. */
const MetaDocListEnvelope = ApiListEnvelopeSchema(MetaDocRowSchema).transform((e) => {
  const strings = (e as { meta?: { strings?: string[] } }).meta?.strings;
  if (!strings) return e;
  return { ...e, data: e.data.map((r) => ({ ...r, sources: unpackSources(strings, r.sources as Parameters<typeof unpackSources>[1]) })) };
});

/** GLOBAL_PROJECT_KEY(left-panel.js:17) — 가상 'user(global)' 행. project 쿼리 미부착 신호. */
const GLOBAL_PROJECT_KEY = '__global__';

/** fetchMetaDocs 파라미터. project null/global → 전체 카탈로그(project 쿼리 생략). */
export interface FetchMetaDocsParams {
  /** 선택 프로젝트(매칭 시 ?project= 부착). null/GLOBAL_PROJECT_KEY → 전체. */
  project?: string | null;
  /** 날짜 range — 원본 fromTs/toTs 키로 직렬화(meta-docs-view.js:462-464). */
  range?: RangeParams;
  signal?: AbortSignal;
}

/**
 * GET /api/meta-docs — 카탈로그 raw rows 반환.
 * 원본(meta-docs-view.js:510)의 pushLeftCounts/renderHtml/applySort/applyDisplayFilter render·DOM
 * 사이드이펙트는 **제거** — 정렬/표시필터/검색/카운트는 호출처(MetaDocsCatalog + meta-docs-sort) 책임.
 */
export async function fetchMetaDocs(
  // includeDeleted: '삭제된 정의도 표시' 체크박스 — true 면 soft-deleted 행 포함(?includeDeleted=1, ux-clarity A9).
  params: FetchMetaDocsParams & { includeDeleted?: boolean } = {},
): Promise<MetaDocRowRaw[]> {
  const { project = null, range = {}, signal, includeDeleted = false } = params;
  const useProject = project != null && project !== GLOBAL_PROJECT_KEY;
  // group=name — 이름당 1행(정의 위치는 sources[] 로 접힘). 경로마다 1행이면 허브·toy 가 같이 쓰는 스킬이
  //   두 줄로 나와 배지·랭킹에 두 번 들어갔다(ux-clarity 점검 M-2·M-14, commit 36·36).
  const url = withQuery(`${API}/api/meta-docs`, {
    group: 'name',
    shape: 'packed',
    project: useProject ? project : undefined,
    fromTs: range.from,
    toTs: range.to,
    includeDeleted: includeDeleted ? 1 : undefined,
  });
  return fetchParsed<MetaDocRowRaw[], MetaDocRowRaw[]>(url, MetaDocListEnvelope, [], signal);
}
