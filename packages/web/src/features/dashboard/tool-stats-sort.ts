/**
 * features/dashboard/tool-stats-sort.ts — 프로젝트 도구 통계 정렬/포맷 순수 로직 (P3-09)
 *
 * 원본: assets/js/tool-stats.js (ADR-007/004).
 *  - 정렬 SSoT(SORTABLE_KEYS/DEFAULT_DIR/COMPARATORS/applySort/applySortChange) + fmtDur 추출.
 *  - 원본은 모듈 전역 _sortKey/_sortDir 를 mutate 했으나, 본 모듈은 (key,dir) 입력 → 새 (key,dir)
 *    반환하는 순수 전이로 분리(상태는 컴포넌트/스토어 소유 — 전역 mutate 폐기).
 *  - collator 는 i18n-utils.js getCollator(window-safe) 재사용 — chart/syslib 정렬과 통일.
 *
 * @module features/dashboard/tool-stats-sort
 */
import { getCollator } from '../../lib/i18n-utils';

/** 도구 통계 행(getProjectToolStats 결과). */
export interface ToolStatRow {
  tool_name?: string;
  avg_duration_ms?: number;
  /** 실행 시간 중앙값·P95(ms) — 서버 getProjectToolStats(M-7). 없으면 평균으로 대신한다. */
  p50_duration_ms?: number;
  p95_duration_ms?: number;
  call_count?: number;
  total_tokens?: number;
  pct_of_total_tokens?: number;
  error_count?: number;
  confidence_error_count?: number;
  confidence_low_count?: number;
  has_low_confidence?: boolean;
  [k: string]: unknown;
}

export type ToolStatsSortKey = 'tool' | 'fail_rate' | 'avg' | 'p95' | 'calls' | 'tokens' | 'pct' | 'errors';
export type SortDir = 'asc' | 'desc';

export const SORTABLE_KEYS: ReadonlySet<ToolStatsSortKey> = new Set([
  'tool',
  'fail_rate',
  'p95',
  'avg',
  'calls',
  'tokens',
  'pct',
  'errors',
]);

/** 컬럼별 기본 정렬 방향(텍스트 asc / 숫자 desc). */
export const DEFAULT_DIR: Record<ToolStatsSortKey, SortDir> = {
  tool: 'asc',
  fail_rate: 'desc',
  p95: 'desc',
  avg: 'desc',
  calls: 'desc',
  tokens: 'desc',
  pct: 'desc',
  errors: 'desc',
};

/** 기본 정렬 — 실패율 높은 순(5.0.1 DH-4, 시안 "실패율 높은 순"). 같으면 호출 많은 순(COMPARATORS.fail_rate). */
export const DEFAULT_SORT: { key: ToolStatsSortKey; dir: SortDir } = { key: 'fail_rate', dir: 'desc' };

/**
 * 실패율 = 실패 / (완료 + 실패). call_count 는 완료 호출만 센다(실패는 error_count 로 따로 — 서버 tool-failure.ts)
 * 그래서 시도 수(완료 + 실패)로 나눠야 100% 를 넘지 않는다. 시도가 없으면 0.
 */
export function failRate(r: Pick<ToolStatRow, 'call_count' | 'error_count'>): number {
  const errors = r.error_count || 0;
  const attempts = (r.call_count || 0) + errors;
  return attempts > 0 ? errors / attempts : 0;
}

/** 표에 보이는 P95(ms). 재지 않는 도구(Skill·Agent)는 0. */
export function displayP95Ms(r: ToolStatRow): number {
  return isDurationMeasured(r.tool_name) ? r.p95_duration_ms || 0 : 0;
}

function cmpString(a: unknown, b: unknown): number {
  const sa = a == null ? '' : String(a);
  const sb = b == null ? '' : String(b);
  const collator = getCollator();
  return collator ? collator.compare(sa, sb) : sa.localeCompare(sb);
}
function cmpNumber(a: number | undefined, b: number | undefined): number {
  return (a ?? 0) - (b ?? 0);
}

/**
 * Skill·Agent 는 실행 시간을 재지 않는다 — 기록된 값은 호출을 시작한 순간까지라(Agent(Explore) 12ms, 실제로는 수 분)
 * 뜻이 없다(ux-clarity 점검 M-7). 라벨은 서버 PROJECT_TOOL_LABEL_EXPR 규칙(Agent(<type>)·Skill(<name>)).
 */
export function isDurationMeasured(toolName: string | null | undefined): boolean {
  const n = String(toolName ?? '');
  return !(n === 'Skill' || n === 'Agent' || n.startsWith('Skill(') || n.startsWith('Agent('));
}

/** 표에 보이는 실행 시간(중앙값, 없으면 평균). 재지 않는 도구는 0 — 정렬에서 기록 없음과 같이 맨 끝. */
export function displayDurationMs(r: ToolStatRow): number {
  if (!isDurationMeasured(r.tool_name)) return 0;
  return r.p50_duration_ms || r.avg_duration_ms || 0;
}

const COMPARATORS: Record<ToolStatsSortKey, (a: ToolStatRow, b: ToolStatRow) => number> = {
  tool: (a, b) => cmpString(a.tool_name, b.tool_name),
  // 같은 실패율이면 호출 많은 쪽을 큰 것으로 — 실패 0 인 도구가 많을 때 많이 쓴 도구가 위에 온다.
  fail_rate: (a, b) => failRate(a) - failRate(b) || cmpNumber(a.call_count, b.call_count),
  avg: (a, b) => displayDurationMs(a) - displayDurationMs(b),
  p95: (a, b) => displayP95Ms(a) - displayP95Ms(b),
  calls: (a, b) => cmpNumber(a.call_count, b.call_count),
  tokens: (a, b) => cmpNumber(a.total_tokens, b.total_tokens),
  pct: (a, b) => cmpNumber(a.pct_of_total_tokens, b.pct_of_total_tokens),
  errors: (a, b) => cmpNumber(a.error_count, b.error_count),
};

/** 정렬 dispatcher — 원본 _rows 불변 유지(slice). 미존재 키 → tokens 폴백. */
export function applySort(
  rows: ReadonlyArray<ToolStatRow>,
  key: ToolStatsSortKey,
  dir: SortDir = 'desc',
): ToolStatRow[] {
  const cmp = COMPARATORS[key] ?? COMPARATORS.tokens;
  const factor = dir === 'asc' ? 1 : -1;
  return rows.slice().sort((a, b) => factor * cmp(a, b));
}

/**
 * 정렬 토글 — 같은 키 재클릭 → 방향 토글, 다른 키 → 컬럼 기본 방향.
 * (원본 applySortChange 동치 — 순수 전이, 무효 키는 현재 상태 유지)
 */
export function nextSort(
  current: { key: ToolStatsSortKey; dir: SortDir },
  key: ToolStatsSortKey,
): { key: ToolStatsSortKey; dir: SortDir } {
  if (!SORTABLE_KEYS.has(key)) return current;
  if (current.key === key) {
    return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  }
  return { key, dir: DEFAULT_DIR[key] ?? 'desc' };
}

/** 응답시간 포맷(원본 fmtDur). 0/누락 → '—'. */
export function fmtDur(ms: number | null | undefined): string {
  if (!ms || ms === 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`;
}

/** 헤더 정렬 상태 표지(idle/asc/desc) + aria-sort 값. */
export function sortState(
  current: { key: ToolStatsSortKey; dir: SortDir },
  key: ToolStatsSortKey,
): 'idle' | 'asc' | 'desc' {
  if (current.key !== key) return 'idle';
  return current.dir === 'asc' ? 'asc' : 'desc';
}
export function ariaSortValue(
  current: { key: ToolStatsSortKey; dir: SortDir },
  key: ToolStatsSortKey,
): 'none' | 'ascending' | 'descending' {
  if (current.key !== key) return 'none';
  return current.dir === 'asc' ? 'ascending' : 'descending';
}
