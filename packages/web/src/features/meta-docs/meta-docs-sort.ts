/**
 * features/meta-docs/meta-docs-sort.ts — 카탈로그 정렬/표시필터/검색/카운트 순수 로직 (P4-02)
 *
 * 원본: assets/js/meta-docs-view.js (applySort/COMPARATORS/DEFAULT_DIR/SORTABLE_KEYS:1247-1337,
 *   applyDisplayFilter:1223, computeRowCounts:437, applySearchFilter:1014, shortenPath:1339, formatTokens:1354).
 *  - 전역 모듈 state(sort/sortDir/display/searchTerm) → 순수 전이(인자 주입). 컴포넌트가 컨트롤드로 소비.
 *  - collator 는 i18n-utils getCollator(window-safe) 재사용 — syslib/tool-stats 정렬과 통일.
 *  - null/orphan 끝자리 정책(source null / last_used_at null) + 동률 보조키(type→inv desc,
 *    invocations→last_used_at)를 dir-aware 부호로 1:1 보존(회귀 게이트, done_criteria "검색 필터 회귀 0").
 *  - applySearchFilter 의 DOM row.hidden 토글은 React 에서 파생 가시성으로 — visibleBySearch(name,term) 동치.
 *
 * @module features/meta-docs/meta-docs-sort
 */
import { getCollator } from '../../lib/i18n-utils';
// 빌트인·플러그인 판정 규칙의 단일 출처(서버 문서 건강 개요와 공용). 웹은 @spyglass/types 를 타입으로만 쓴다 —
//   index 가 Node 전용 설정 로더(node:fs·Bun.YAML)까지 끌어와 브라우저 번들에 넣을 수 없어, 의존성 없는 이 파일만 가져온다.
import { isExternalDocName } from '../../../../types/src/external-docs';

/**
 * 카탈로그 행(/api/meta-docs). id==null → orphan(호출만 존재), invocations==0 && id!=null → unused.
 * 서버 응답 passthrough — 정렬/필터에 쓰는 최소 필드만 선언, 나머지(deleted_at 등)는 index signature 로 보존.
 */
export interface MetaDocRow {
  id?: number | string | null;
  type?: string | null;
  name?: string | null;
  source?: string | null;
  source_root?: string | null;
  source_root_exists?: boolean | null;
  file_path?: string | null;
  /** 완료된 호출 수(실패 시도 제외 — 도구 탭·일별 요약과 같은 정의, ux-clarity 점검 M-5). */
  invocations?: number | null;
  /** 실패한 호출 수(PostToolUseFailure). 시도 수 = invocations + failures. */
  failures?: number | null;
  last_used_at?: number | null;
  total_tokens?: number | null;
  deleted_at?: number | string | null;
  description?: string | null;
  /**
   * 같은 이름 정의가 있는 경로들(서버 group=name). 허브·toy 처럼 스킬 폴더를 공유하면 둘 이상이다.
   * 호출 수는 이름 기준이라 경로마다 나누지 않는다 — 경로마다 한 행씩 두면 같은 호출이 두 번 세어졌다(M-2).
   */
  sources?: MetaDocLocation[] | null;
  [k: string]: unknown;
}

/** 정의 위치 1곳(group=name 응답의 sources[] 원소). */
export interface MetaDocLocation {
  id?: number | string | null;
  source?: string | null;
  source_root?: string | null;
  file_path?: string | null;
  deleted_at?: number | string | null;
  source_root_exists?: boolean | null;
}

export type MetaDocSortKey = 'type' | 'name' | 'source' | 'invocations' | 'last_used_at' | 'total_tokens' | 'rule_misses' | 'turns' | 'failures' | 'interrupts';
export type SortDir = 'asc' | 'desc';
export type DisplayFilter = 'all' | 'used' | 'unused' | 'orphan';

/**
 * 카탈로그 등록 여부 SSoT — meta_documents 에 정의가 있으면 id 가 부여된다(등록).
 *   id==null 은 orphan(정의 없이 호출 잔재만 존재 — 빌트인/외부/삭제된 정의의 호출).
 *   등록/orphan 판정은 applyDisplayFilter·computeRowCounts·랭킹(rankDocsByInvocations)이 공유한다
 *   — 호출 측에서 `r.id != null` 을 재작성하지 말고 이 술어를 거칠 것(판정 단일화).
 */
export function isRegistered(r: MetaDocRow): boolean {
  return r.id != null;
}
/**
 * 정의 파일이 없지만 빌트인·플러그인이 정의한 호출인가 — 플러그인 스킬·에이전트는 `플러그인:이름` 꼴이다.
 * 빌트인은 사용자 파일에 정의가 없어 카탈로그에 등록되지 않지만 정상 사용이다(ux-clarity 점검 M-12).
 * 등록 문서(id 있음)는 해당 없음. 목록에 없는 빌트인은 '미등록 호출' 로 보일 뿐 숫자가 틀어지지는 않는다.
 */
export function isExternalDefinition(r: MetaDocRow): boolean {
  // 규칙(빌트인 목록·플러그인 이름)은 @spyglass/types 단일 출처 — 문서 건강 개요(서버 헛도는 호출)와 같은 판정.
  return r.id == null && isExternalDocName(r.type == null ? null : String(r.type), r.name == null ? null : String(r.name));
}

/** 사용 — 등록 문서나 빌트인·플러그인 정의 중 완료 호출이 있는 것('사용' 배지·'사용만' 필터·호출 순위). */
export function isUsed(r: MetaDocRow): boolean {
  return (isRegistered(r) || isExternalDefinition(r)) && (r.invocations ?? 0) > 0;
}

/**
 * orphan(미등록 호출) 여부 — 정의 없는 호출 중 빌트인·플러그인 사용(isUsed)을 뺀 것.
 * 예전엔 Explore·플러그인 스킬까지 여기에 들어가 '지워졌거나 다른 위치에 있음' 으로 잘못 안내했다(M-12).
 */
export function isOrphan(r: MetaDocRow): boolean {
  return r.id == null && !isUsed(r);
}

/**
 * 정렬 가능 컬럼 SSoT — 표에 보이는 칸만(5.0.1 대조 #2: 종류·경로·토큰 칸을 빼고 불린 턴·실패 칸을 더함, 중단은 5.1 K12 로 다시 넣음).
 * type·source·invocations·total_tokens 비교 함수는 남겨 둔다(좌측 호출 순위 등 다른 호출처가 쓴다).
 */
export const SORTABLE_KEYS: ReadonlySet<MetaDocSortKey> = new Set<MetaDocSortKey>([
  'name', 'turns', 'rule_misses', 'failures', 'interrupts', 'last_used_at',
]);

/** 컬럼별 기본 정렬 방향 — 텍스트 asc, 숫자/시간 desc (view.js:1252). */
export const DEFAULT_DIR: Record<MetaDocSortKey, SortDir> = {
  type: 'asc',
  name: 'asc',
  source: 'asc',
  invocations: 'desc',
  last_used_at: 'desc',
  total_tokens: 'desc',
  rule_misses: 'desc',
  turns: 'desc',
  failures: 'desc',
  interrupts: 'desc',
};

/** 초기 정렬 — 불린 턴 많은 순(5.0.1 대조 #2). 문서 건강을 못 읽은 행은 호출 수로 대신 줄 세운다. */
export const DEFAULT_SORT: { key: MetaDocSortKey; dir: SortDir } = { key: 'turns', dir: 'desc' };

/** 문자열 비교 — 활성 i18n collator(i18n-utils SSoT 재사용). (view.js:1262) */
function cmpString(a: unknown, b: unknown): number {
  const sa = a == null ? '' : String(a);
  const sb = b == null ? '' : String(b);
  const collator = getCollator();
  return collator ? collator.compare(sa, sb) : sa.localeCompare(sb);
}
/** 숫자 비교(asc 기준). null/undefined → 0 (view.js:1269). */
function cmpNumber(a: number | null | undefined, b: number | null | undefined): number {
  return (a ?? 0) - (b ?? 0);
}

/**
 * 컬럼별 비교 함수 맵 — (a,b,dir) → asc 기준 부호. (view.js:1280)
 * "데이터 없는 행 항상 끝" 정책 컬럼(source/last_used_at)은 내부에서 dir-aware 부호(±1)를 반환해
 * dispatcher 의 factor 반전을 흡수한다(asc/desc 어느 쪽이든 끝 유지).
 */
const COMPARATORS: Record<MetaDocSortKey, (a: MetaDocRow, b: MetaDocRow, dir: SortDir) => number> = {
  type: (a, b) => {
    const primary = cmpString(a.type, b.type);
    if (primary !== 0) return primary;
    // 동률 시 invocations desc 보조 (view.js:1285).
    return -cmpNumber(a.invocations, b.invocations);
  },
  name: (a, b) => cmpString(a.name, b.name),
  source: (a, b, dir) => {
    const orphanA = a.source == null;
    const orphanB = b.source == null;
    if (orphanA && orphanB) return 0;
    if (orphanA || orphanB) {
      const sign = dir === 'desc' ? -1 : 1;
      return orphanA ? sign : -sign;
    }
    const primary = cmpString(a.source, b.source);
    if (primary !== 0) return primary;
    return cmpString(a.source_root ?? '', b.source_root ?? '');
  },
  invocations: (a, b) => {
    const primary = cmpNumber(a.invocations, b.invocations);
    if (primary !== 0) return primary;
    // 동률 시 last_used_at 보조 (view.js:1307).
    return cmpNumber(a.last_used_at, b.last_used_at);
  },
  last_used_at: (a, b, dir) => {
    const va = a.last_used_at;
    const vb = b.last_used_at;
    const nullA = va == null;
    const nullB = vb == null;
    if (nullA && nullB) return 0;
    if (nullA || nullB) {
      const sign = dir === 'desc' ? -1 : 1;
      return nullA ? sign : -sign;
    }
    return cmpNumber(va, vb);
  },
  total_tokens: (a, b) => cmpNumber(a.total_tokens, b.total_tokens),
  // 규칙 놓침(문서 건강 rule.manual_turns) — 규칙이 없는 행(null)은 방향과 관계없이 뒤로.
  rule_misses: (a, b, dir) => cmpNullLast(a.rule_misses, b.rule_misses, dir),
  // 불린 턴(문서 건강 turns) — 턴을 모르는 행(문서 건강 못 읽음·등록 안 된 호출)은 칸에 보이는 호출 수로 줄 세운다.
  turns: (a, b) => {
    const primary = cmpNumber(turnsOrCalls(a), turnsOrCalls(b));
    return primary !== 0 ? primary : cmpNumber(a.last_used_at, b.last_used_at);
  },
  failures: (a, b) => cmpNumber(a.failures as number | null | undefined, b.failures as number | null | undefined),
  // 중단(문서 건강 interrupts, 5.1 K12) — 출처 이전이라 셀 수 없는 행(null)은 방향과 관계없이 뒤로.
  interrupts: (a, b, dir) => cmpNullLast(a.interrupts as number | null | undefined, b.interrupts as number | null | undefined, dir),
};

/** 불린 턴 정렬 값 — 턴(number)이 있으면 턴, 없으면 호출 수. */
function turnsOrCalls(r: MetaDocRow): number {
  return typeof r.turns === 'number' ? r.turns : r.invocations ?? 0;
}

/** 숫자 비교 — 값 없는 행(null)은 방향과 관계없이 뒤로. */
function cmpNullLast(a: unknown, b: unknown, dir: SortDir): number {
  const va = typeof a === 'number' ? a : null;
  const vb = typeof b === 'number' ? b : null;
  if (va === null && vb === null) return 0;
  if (va === null || vb === null) {
    const sign = dir === 'desc' ? -1 : 1;
    return va === null ? sign : -sign;
  }
  return va - vb;
}

/**
 * 정렬 dispatcher — sort 키/dir 만 받아 새 배열 반환(원본 불변, slice). (view.js:1330)
 * COMPARATORS 미존재 키는 invocations 폴백.
 */
export function applySort(
  rows: ReadonlyArray<MetaDocRow>,
  sort: MetaDocSortKey | string,
  dir: SortDir = 'desc',
): MetaDocRow[] {
  const cmp = COMPARATORS[sort as MetaDocSortKey] ?? COMPARATORS.invocations;
  const factor = dir === 'asc' ? 1 : -1;
  return rows.slice().sort((a, b) => factor * cmp(a, b, dir));
}

/** 정렬 토글 전이 — applyFilterChange('sort') 동치(순수). (view.js:1049-1058) */
export function nextSort(
  current: { key: MetaDocSortKey; dir: SortDir },
  key: MetaDocSortKey | string,
): { key: MetaDocSortKey; dir: SortDir } {
  if (!SORTABLE_KEYS.has(key as MetaDocSortKey)) return current;
  const k = key as MetaDocSortKey;
  if (current.key === k) return { key: k, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key: k, dir: DEFAULT_DIR[k] ?? 'desc' };
}

/**
 * 표시 필터 — 행 부분집합 선택(단일 책임). (view.js:1223)
 *  - all    : 모든 행 = 사용 + 미사용 + 미등록 호출(요약 배지 세 개의 합과 같다).
 *             예전엔 orphan 을 노이즈로 보고 뺐지만, 그러면 '전체' 가 배지 합보다 적어 어긋났다(ux-clarity A9 후속).
 *  - used   : isUsed — 등록 문서·빌트인·플러그인 중 호출 있음('사용' 배지와 같은 행)
 *  - unused : id!=null && invocations===0
 *  - orphan : isOrphan — 정의 없는 호출 중 빌트인·플러그인이 아닌 것(미등록 호출만 볼 때)
 * 배지(computeRowCounts)와 필터가 같은 술어를 쓴다 — 배지 숫자 = 그 배지를 누른 뒤 행 수.
 */
export function applyDisplayFilter(rows: ReadonlyArray<MetaDocRow>, display: DisplayFilter): MetaDocRow[] {
  if (display === 'used') return rows.filter(isUsed);
  if (display === 'unused') return rows.filter((r) => isRegistered(r) && (r.invocations ?? 0) === 0);
  if (display === 'orphan') return rows.filter(isOrphan);
  // '전체' = 사용 + 미사용 + 미등록 호출(배지 세 개의 합). 예전엔 미등록을 빼서 '전체' 표가 배지 합보다 적었다
  //   (ux-clarity A9 후속 — 메인 크롬 확인: 배지 23·60·13 인데 '전체' 70행).
  return rows.slice();
}

/**
 * rows → {used,unused,orphan} 카운트(summary 카드 SSoT). (view.js:437)
 * 세 묶음은 겹치지 않는다 — used 는 등록 문서 중 호출 있는 것만(미등록 호출은 orphan 에만).
 *   예전엔 used 가 미등록 호출까지 세어 '사용' 배지가 '전체' 표의 사용 행보다 많았다(ux-clarity A9 후속).
 */
export function computeRowCounts(rows: ReadonlyArray<MetaDocRow>): { used: number; unused: number; orphan: number } {
  return {
    used: rows.filter(isUsed).length,
    unused: rows.filter((r) => isRegistered(r) && (r.invocations ?? 0) === 0).length,
    orphan: rows.filter(isOrphan).length,
  };
}

/**
 * 검색 가시성 — 이름 부분일치, 대소문자/공백 무시(원본 DOM row.hidden 토글 동치). (view.js:1014-1019)
 * 빈 term 이면 항상 true(전체 표시). React 에서 derived visibility 로 사용.
 */
export function visibleBySearch(name: string | null | undefined, term: string): boolean {
  const t = (term ?? '').trim().toLowerCase();
  if (t.length === 0) return true;
  return String(name ?? '').toLowerCase().includes(t);
}

/**
 * 경로 단축 — 홈(/Users/<이름>/·/home/<이름>/)을 ~/ 로 + 60자 초과 가운데 …. (view.js:1339)
 * 경로는 서버가 있는 기계의 것이라 보는 브라우저(UA)와 운영체제가 다를 수 있다 — 두 꼴을 모두 줄인다.
 * 사용자 이름이 화면에 남지 않게 하는 것이 목적이다(문서 건강 상세 시안 대조 #5).
 */
export function shortenPath(p: string | null | undefined): string {
  if (!p) return '';
  const m = /^(.*?)\/(?:Users|home)\/[^/]+(\/.*)?$/.exec(p);
  if (m && m[1] === '') return '~' + (m[2] ?? '');
  return p.length > 60 ? p.slice(0, 28) + '…' + p.slice(-30) : p;
}

/** 누적 토큰 포맷 — 0 / N.Nk / N.NM. (view.js:1354) */
export function formatTokens(n: number | null | undefined): string {
  if (!n) return '0';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'k';
  return String(n);
}
