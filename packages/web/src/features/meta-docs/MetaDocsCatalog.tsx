/**
 * features/meta-docs/MetaDocsCatalog.tsx — Behavior Definitions 카탈로그 테이블 (P4-02)
 *
 * 원본: assets/js/meta-docs-view.js renderHtml/thHtml/rowHtml/pathCellHtml (view.js:647-834).
 *  - 6컬럼 정렬·리사이즈 테이블(type/name/source/invocations/last_used_at/total_tokens).
 *  - 정렬/표시필터/검색가시성은 meta-docs-sort.ts(순수) 위임 — 컴포넌트 인라인 재구현 금지(arch §2.1).
 *  - 컨트롤드 leaf: sort/display/searchTerm props. 정렬 클릭 → onSort(key)(호출처가 nextSort 로 전이).
 *    행 클릭 → onRowClick(row)(P4-03 flow 재중심 계약 — activeRow 단방향). store 무참조.
 *  - thead 셀 내부는 design-system SortHead 위임(view.js:717 renderSortHead 1:1). col-resize 는
 *    P4-03 셸이 useRef 로 부착(병존) — 본 컴포넌트는 마크업 계약만.
 *  - 검색: 원본 applySearchFilter 의 DOM row.hidden 토글(view.js:1019)을 hidden 속성으로 1:1 — re-fetch 없음.
 *  - SSoT 위임: 타입 배지 MetaDocTypeBadge(toolIconHtml 경유), 경로 단축 shortenPath, 토큰 formatTokens.
 *
 * 셀렉터 계약 유지: meta-docs-table / meta-doc-row / meta-doc-{orphan,unused,deleted} /
 *   data-meta-sort / data-type / data-name / aria-sort / sort-asc|desc / num / meta-doc-source-orphan.
 *
 * @module features/meta-docs/MetaDocsCatalog
 */
import { memo, useMemo, type ReactElement, type RefObject } from 'react';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { onActivateKey, rowKeyProps } from '../../lib/keyboard-a11y';
import { useTranslation } from 'react-i18next';
import { SortHead, type SortState } from '../../components/design-system/markers/SortHead';
import { SkeletonRows } from '../../components/Skeleton';
import { MetaDocTypeBadge } from './MetaDocTypeBadge';
import { modelChipLabel, modelClassOf } from '../../components/render/model-classify';
import type { AgentModelUse, AgentModels, AgentRunTokens, AgentTokens } from './subagent-models';
import type { DocHealthRow, DocRuleResult } from '../../lib/docs-health-api';
import { BroadRuleTag } from '../docs-health/parts';
import {
  applyDisplayFilter,
  applySort,
  visibleBySearch,
  shortenPath,
  formatTokens,
  isExternalDefinition,
  DEFAULT_SORT,
  type MetaDocRow,
  type MetaDocSortKey,
  type SortDir,
  type DisplayFilter,
} from './meta-docs-sort';

/** fmtTime 동치 — 원본 formatters.fmtTime(로컬 'YYYY-MM-DD HH:MM'). 누락 → null(호출처 '—'). */
function fmtTime(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !isFinite(ms)) return null;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface MetaDocsCatalogProps {
  /** 카탈로그 행(서버 fetch 결과 — scope 필터/orphan 숨김 적용 후). */
  rows: MetaDocRow[];
  /** 정렬 상태(컨트롤드). 미지정 → invocations desc(원본 기본). */
  sort?: { key: MetaDocSortKey; dir: SortDir };
  /** 표시 필터(컨트롤드). 미지정 → all. */
  display?: DisplayFilter;
  /** 검색어(컨트롤드). 비매칭 행은 hidden(원본 applySearchFilter 동치). */
  searchTerm?: string;
  /** 빈 상태 분기 — project 선택값(매칭 실패 안내). */
  project?: string | null;
  /** 빈 상태 분기 — source_root 매칭 여부. */
  matched?: boolean;
  /** 정렬 헤더 클릭 통지(호출처가 nextSort 로 전이 후 sort prop 갱신). */
  onSort?: (key: MetaDocSortKey) => void;
  /** 행 클릭 통지(P4-03 flow 재중심 — orphan 은 호출처가 무시). */
  onRowClick?: (row: MetaDocRow) => void;
  /** 활성 flow 행 식별(data-flow-active 표시 — P4-03 단방향 계약). name 매칭. */
  activeRowName?: string | null;
  /** 카탈로그 <table> ref — 호출처(MetaDocsLayout)가 useColResize 로 컬럼 리사이즈 부착(병존). */
  tableRef?: RefObject<HTMLTableElement>;
  /** fetch 대기 중 여부 — 미로드 시 스켈레톤(빈 상태 오해 방지). */
  loading?: boolean;
  /** 에이전트 이름 → 실제로 돈 모델(F4, /api/stats/subagents). 없으면 칩을 그리지 않는다. */
  agentModels?: AgentModels | null;
  /** 에이전트 이름 → 하위 작업 실사용 토큰(/api/stats/subagents). 토큰 열 아래 한 줄로 따로 보인다(M-6). */
  agentTokens?: AgentTokens | null;
  /**
   * 문서 건강 문서 행(/api/docs-health overview.docs) — 규칙 놓침 열이 문서 id 로 rule 을 찾는다.
   * null = 아직 읽는 중·읽지 못함(열 값은 '-' 만, 카탈로그는 막지 않음).
   */
  healthDocs?: ReadonlyArray<DocHealthRow> | null;
}

// tip: 뜻이 숫자만으로 드러나지 않는 열에만 단다 — '호출' 은 완료만 센다는 것(M-5), '토큰' 은 호출을 만든
//   응답의 토큰이지 스킬·에이전트가 실행 중 쓴 토큰이 아니라는 것(M-6).
const HEADERS: Array<{ key: MetaDocSortKey; label: string; cls: string; tip?: string }> = [
  { key: 'type', label: 'ui:meta-docs-view.col-type', cls: '' },
  { key: 'name', label: 'ui:meta-docs-view.col-name', cls: '' },
  { key: 'source', label: 'ui:meta-docs-view.col-source', cls: 'meta-doc-col-source' },
  { key: 'invocations', label: 'ui:meta-docs-view.col-invocations', cls: 'num', tip: 'ui:meta-docs-view.col-invocations-tip' },
  { key: 'rule_misses', label: 'ui:docs-health.catalog.col-misses', cls: 'num', tip: 'ui:docs-health.catalog.col-misses-tip' },
  // 5.0.1 DH-3 — 시안 문서 표의 '중단'(사용자가 멈춘 호출). 문서 건강 overview.docs[].interrupts.
  { key: 'interrupts', label: 'ui:docs-health.catalog.col-interrupts', cls: 'num', tip: 'ui:docs-health.catalog.col-interrupts-tip' },
  { key: 'last_used_at', label: 'ui:meta-docs-view.col-last-used', cls: '' },
  { key: 'total_tokens', label: 'ui:meta-docs-view.col-total-tokens', cls: 'num', tip: 'ui:meta-docs-view.col-total-tokens-tip' },
];

// 열 너비는 meta-docs.css(.meta-doc-col-*) — 경로 열만 가변이고, 목록 영역이 좁으면(1024px 화면 등)
// 경로 열을 숨긴다(D7). 6열을 모두 고정 폭(합 876px)으로 두면 좁은 화면에서 최근 사용·누적 토큰이 잘렸다.
const COL_CLASSES = [
  'meta-doc-col-type',
  'meta-doc-col-name',
  'meta-doc-col-source',
  'meta-doc-col-calls',
  'meta-doc-col-misses',
  'meta-doc-col-interrupts',
  'meta-doc-col-last',
  'meta-doc-col-tokens',
];

/** 컬럼 정렬 상태 → SortHead SortState(idle/asc/desc). (view.js:733) */
function sortStateFor(sort: { key: MetaDocSortKey; dir: SortDir }, key: MetaDocSortKey): SortState {
  if (sort.key !== key) return 'idle';
  return sort.dir === 'asc' ? 'asc' : 'desc';
}
/** th active 클래스(view.js:739). */
function sortHeaderCls(sort: { key: MetaDocSortKey; dir: SortDir }, key: MetaDocSortKey): string {
  if (sort.key !== key) return '';
  return sort.dir === 'asc' ? 'sort-asc' : 'sort-desc';
}
/** aria-sort 값(view.js:744). */
function ariaSortValue(
  sort: { key: MetaDocSortKey; dir: SortDir },
  key: MetaDocSortKey,
): 'none' | 'ascending' | 'descending' {
  if (sort.key !== key) return 'none';
  return sort.dir === 'asc' ? 'ascending' : 'descending';
}

/** 경로 셀 — file_path 우선, 없으면 source_root, 둘 다 없으면 —. (view.js:830) */
function PathCell({ row }: { row: MetaDocRow }): ReactElement {
  const { t } = useTranslation();
  const pa = usePrivacyAlias();
  const path = row.file_path || row.source_root || null;
  if (!path) return <span className="meta-doc-na">—</span>;
  // 가리기(4.17 E5): 경로·다른 위치 목록 툴팁 모두 '경로 가림'. '+N' 수는 원문이 아니라 그대로 둔다.
  if (pa.masked) return <span className="meta-doc-source-root"><span className="privacy-alias">{pa.path('')}</span></span>;
  // 같은 이름이 다른 경로에도 정의돼 있으면(허브·toy 공유 스킬) '+N' 으로 알린다 — 행은 이름당 하나다(M-2).
  const others = (row.sources ?? [])
    .map((l) => l.file_path || l.source_root || '')
    .filter((p) => p !== '' && p !== path);
  return (
    <>
      <span className="meta-doc-source-root" data-tip={String(path)}>
        {shortenPath(String(path))}
      </span>
      {others.length > 0 ? (
        <span
          className="meta-doc-other-locations"
          data-tip={t('ui:meta-docs-view.other-locations-tip', {
            count: others.length,
            list: others.map((p) => shortenPath(p)).join(', '),
          })}
        >
          {`+${others.length}`}
        </span>
      ) : null}
    </>
  );
}

/**
 * 에이전트 행 이름 옆 실제 모델 칩(F4) — 가장 많이 돈 모델 하나 + 다른 모델 수(+N).
 *  색·라벨은 요청 표 모델 칩(model-classify)과 같다. 툴팁에 모델별 실행 수를 모두 적는다.
 */
/** 칩 라벨 — 요청 표와 같은 라벨(모르는 패밀리도 '불명' 이 아니라 추정 이름·ID). */
function agentModelLabel(model: string): string {
  return modelChipLabel(model, modelClassOf(model));
}

/** 에이전트 하위 작업 실사용 토큰 한 줄 — 호출 생성 토큰과 단위가 달라 같은 숫자 칸에 섞지 않는다(M-6). */
function AgentRunTokensLine({ usage }: { usage: AgentRunTokens }): ReactElement {
  const { t } = useTranslation();
  return (
    <span
      className="meta-doc-agent-run-tokens"
      data-tip={t('ui:meta-docs-view.agent-run-tokens-tip', {
        total: formatTokens(usage.total),
        input: formatTokens(usage.input),
        output: formatTokens(usage.output),
        cacheWrite: formatTokens(usage.cacheWrite),
        cacheRead: formatTokens(usage.cacheRead),
        runs: usage.runs,
      })}
    >
      {t('ui:meta-docs-view.agent-run-tokens', { tokens: formatTokens(usage.total) })}
    </span>
  );
}

/** 실패 수 — 완료 호출 옆에 따로(시도 = 완료 + 실패). 0 이면 그리지 않는다(M-5). */
function FailuresBadge({ failures, invocations }: { failures: number; invocations: number }): ReactElement {
  const { t } = useTranslation();
  return (
    <span
      className="meta-doc-failures"
      data-tip={t('ui:meta-docs-view.failures-tip', { count: failures, attempts: invocations + failures })}
    >
      {t('ui:meta-docs-view.failures-label', { count: failures })}
    </span>
  );
}

/**
 * 규칙 놓침 칸 — 규칙이 있으면 손으로 한 사람 턴 수(넓은 규칙이면 꼬리표), 규칙이 없으면 흐린 '-' 와 "규칙 없음".
 * 문서 건강을 아직 못 읽었으면(rules=null) '-' 만. 색은 쓰지 않는다(K10).
 */
function RuleMissesCell({ id, rules }: { id: number | null; rules: ReadonlyMap<number, DocRuleResult | null> | null }): ReactElement {
  const { t } = useTranslation();
  if (rules === null) return <span className="meta-doc-na">-</span>;
  const rule = id != null ? rules.get(id) ?? null : null;
  if (rule === null) return <span className="meta-doc-na" data-tip={t('ui:docs-health.catalog.no-rule')}>-</span>;
  return (
    <>
      {rule.manual_turns.toLocaleString()}
      {rule.broad ? <BroadRuleTag /> : null}
    </>
  );
}

/** 중단 칸 — 문서 건강을 못 읽었으면 '-', 0 은 흐리게(시안 문서 표). */
function InterruptsCell({ id, interrupts }: { id: number | null; interrupts: ReadonlyMap<number, number> | null }): ReactElement {
  if (interrupts === null) return <span className="meta-doc-na">-</span>;
  const n = id != null ? interrupts.get(id) ?? 0 : 0;
  return n > 0 ? <>{n.toLocaleString()}</> : <span className="meta-doc-na">0</span>;
}

function AgentModelChip({ uses }: { uses: ReadonlyArray<AgentModelUse> }): ReactElement | null {
  const { t } = useTranslation();
  const top = uses[0];
  if (!top) return null;
  const cls = modelClassOf(top.model);
  const list = uses
    .map((u) => t('ui:meta-docs-view.agent-model-runs', { model: agentModelLabel(u.model), count: u.runs }))
    .join(' · ');
  return (
    <span className="meta-doc-agent-model" data-tip={t('ui:meta-docs-view.agent-models-tip', { list })}>
      <span className={`model-chip model-chip-${cls} model-chip-mini ds-chip`} data-tone={cls}>
        {agentModelLabel(top.model)}
      </span>
      {uses.length > 1 ? <span className="meta-doc-agent-model-more">{`+${uses.length - 1}`}</span> : null}
    </span>
  );
}

// memo: 검색 키 입력 등 부모(MetaDocsLayout) 재렌더 시, props(rows/sort/display/searchTerm/콜백)가
//   불변이면 카탈로그 재렌더를 건너뛴다. onSort/onRowClick 은 호출처가 useCallback 으로 안정화한다(C3).
export const MetaDocsCatalog = memo(function MetaDocsCatalog({
  rows,
  sort = DEFAULT_SORT,
  display = 'all',
  searchTerm = '',
  project = null,
  matched = false,
  onSort,
  onRowClick,
  activeRowName = null,
  tableRef,
  loading = false,
  agentModels = null,
  agentTokens = null,
  healthDocs = null,
}: MetaDocsCatalogProps): ReactElement {
  const { t } = useTranslation();
  // 문서 id → 규칙 결과·중단 수. 정렬(rule_misses·interrupts)과 칸이 같이 쓴다.
  const rules = useMemo(
    () => (healthDocs ? new Map(healthDocs.map((d) => [d.id, d.rule] as const)) : null),
    [healthDocs],
  );
  const interrupts = useMemo(
    () => (healthDocs ? new Map(healthDocs.map((d) => [d.id, d.interrupts] as const)) : null),
    [healthDocs],
  );
  // 표시필터 → 정렬(순수 lib). 원본 loadMetaDocsLibrary 순서(view.js:521-522) 동치.
  //   useMemo deps 에서 searchTerm 을 **제외**한다: 검색은 행 hidden 토글(visibleBySearch)일 뿐
  //   정렬 집합을 바꾸지 않으므로, 키 입력마다 O(n log n) applySort(+Intl.Collator 생성)를 재실행할
  //   이유가 없다. rows/display/sort 가 불변이면 동일 sorted ref 를 재사용한다.
  const sorted = useMemo(() => {
    const filtered = applyDisplayFilter(rows, display);
    const withMisses = rules
      ? filtered.map((r) => ({
        ...r,
        rule_misses: typeof r.id === 'number' ? rules.get(r.id)?.manual_turns ?? null : null,
        interrupts: typeof r.id === 'number' ? interrupts?.get(r.id) ?? null : null,
      }))
      : filtered;
    return applySort(withMisses, sort.key, sort.dir);
  }, [rows, display, sort.key, sort.dir, rules, interrupts]);

  // 로딩 중(아직 데이터 없음) → 스켈레톤. "데이터 없음" 빈 상태가 fetch 대기 중 뜨는 오해를 막는다.
  if (loading && sorted.length === 0) {
    return <SkeletonRows rows={8} className="meta-docs-catalog-skeleton" />;
  }

  // 빈 상태 — 프로젝트 미매칭/미동기화 (view.js:665-673).
  if (sorted.length === 0) {
    const empty =
      project && !matched ? (
        <div className="state-empty">
          <span className="state-empty-title">
            {t('ui:meta-docs-view.empty-project-title', { project })}
          </span>
          <span className="state-empty-hint">{t('ui:meta-docs-view.empty-project-hint')}</span>
        </div>
      ) : (
        <div className="state-empty">
          <span className="state-empty-title">{t('ui:meta-docs-view.empty-global-title')}</span>
          <span className="state-empty-hint">{t('ui:meta-docs-view.empty-global-hint')}</span>
        </div>
      );
    return <>{empty}</>;
  }

  return (
    <table className="meta-docs-table" ref={tableRef}>
      <colgroup>
        {COL_CLASSES.map((c) => (
          <col key={c} className={c} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {HEADERS.map((h) => {
            const cls = `${h.cls} sortable ${sortHeaderCls(sort, h.key)}`.trim();
            return (
              <th
                key={h.key}
                {...(h.tip ? { 'data-tip': t(h.tip) } : {})}
                data-meta-sort={h.key}
                className={cls}
                tabIndex={0}
                role="columnheader"
                aria-sort={ariaSortValue(sort, h.key)}
                onClick={onSort ? () => onSort(h.key) : undefined}
                onKeyDown={onSort ? onActivateKey<HTMLTableCellElement>(() => onSort(h.key)) : undefined}
              >
                <SortHead label={t(h.label)} sort={sortStateFor(sort, h.key)} sortKey={h.key} />
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r, idx) => {
          // 정의 없는 호출 — 빌트인·플러그인(정상 사용, M-12)과 진짜 미등록을 나눠 표시한다.
          const external = isExternalDefinition(r);
          const orphan = r.id == null && !external;
          const deleted = r.deleted_at != null;
          const unused = r.id != null && (r.invocations ?? 0) === 0;
          const cls = ['meta-doc-row', orphan ? 'meta-doc-orphan' : '', deleted ? 'meta-doc-deleted' : '', unused ? 'meta-doc-unused' : '']
            .filter(Boolean)
            .join(' ');
          const inv = r.invocations ?? 0;
          const lastUsedStr = fmtTime(r.last_used_at);
          const tokens = formatTokens(r.total_tokens ?? 0);
          const hidden = !visibleBySearch(r.name, searchTerm);
          const isActive = activeRowName != null && r.name === activeRowName;
          // orphan 은 flow 재중심 불가(view.js:969) → 클릭 통지하되 호출처가 무시.
          const rowKey = r.id != null ? `id:${r.id}` : `orphan:${r.name}:${idx}`;
          // 문서 파일이 없는 행(빌트인·플러그인·미등록 호출, id 없음)은 상세가 없다 — 누를 수 없음을 보이고(기본 커서·초점 없음)
          //   이유를 툴팁으로(검증 관찰 1, 개발 대장 결정 5.0.1).
          const clickable = onRowClick != null && r.id != null;
          const tip = r.id == null
            ? [r.description ? String(r.description) : '', t('ui:meta-docs-view.no-detail-tip')].filter(Boolean).join(' ')
            : r.description ? String(r.description) : '';
          return (
            // 설명 툴팁은 이름 칸에만(5.0.1 D1) — 행 전체에 걸면 [data-tip]{cursor:help} 로 누를 수 있는 행 커서가 물음표가 됐다.
            <tr
              key={rowKey}
              className={`${cls}${r.id == null ? ' is-static' : ''}${clickable ? ' is-clickable' : ''}`}
              data-type={String(r.type ?? '')}
              data-name={String(r.name ?? '')}
              {...(hidden ? { hidden: true } : {})}
              {...(isActive ? { 'data-flow-active': '1' } : {})}
              onClick={clickable ? () => onRowClick(r) : undefined}
              {...(clickable
                ? { ...rowKeyProps<HTMLTableRowElement>(() => onRowClick(r)), 'aria-selected': isActive }
                : {})}
            >
              <td>
                <MetaDocTypeBadge type={r.type} />
              </td>
              <td>
                <span className="meta-doc-name" {...(tip ? { 'data-tip': tip } : {})}>{String(r.name ?? '')}</span>
                {r.type === 'agent' && agentModels?.get(String(r.name ?? '')) ? (
                  <AgentModelChip uses={agentModels.get(String(r.name ?? '')) ?? []} />
                ) : null}
              </td>
              <td className="meta-doc-col-source">
                {external ? (
                  <span
                    className="meta-doc-source-external"
                    data-tip={t('ui:meta-docs-view.external-tooltip')}
                    tabIndex={0}
                  >
                    {t('ui:meta-docs-view.external-path-label')}
                  </span>
                ) : orphan ? (
                  <span
                    className="meta-doc-source-orphan"
                    data-tip={t('ui:meta-docs-view.orphan-tooltip')}
                    tabIndex={0}
                  >
                    {t('ui:meta-docs-view.orphan-path-label')}
                  </span>
                ) : (
                  <PathCell row={r} />
                )}
              </td>
              <td className="num">
                {inv.toLocaleString()}
                {(r.failures ?? 0) > 0 ? <FailuresBadge failures={r.failures ?? 0} invocations={inv} /> : null}
              </td>
              <td className="num">
                <RuleMissesCell id={typeof r.id === 'number' ? r.id : null} rules={rules} />
              </td>
              <td className="num">
                <InterruptsCell id={typeof r.id === 'number' ? r.id : null} interrupts={interrupts} />
              </td>
              <td>{lastUsedStr ?? <span className="meta-doc-na">—</span>}</td>
              <td className="num">
                {tokens}
                {r.type === 'agent' && agentTokens?.get(String(r.name ?? '')) ? (
                  <AgentRunTokensLine usage={agentTokens.get(String(r.name ?? ''))!} />
                ) : r.type === 'agent' ? (
                  // 하위 작업 토큰이 늦게 오거나 없어도 같은 높이를 미리 잡는다 — 늦게 붙으면 표가 밀렸다(직접 대조 #7).
                  <span className="meta-doc-agent-run-tokens is-placeholder" aria-hidden="true">{'\u00a0'}</span>
                ) : null}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
});
