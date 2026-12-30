/**
 * features/meta-docs/MetaDocsCatalog.tsx — Behavior Definitions 카탈로그 테이블 (P4-02)
 *
 * 원본: assets/js/meta-docs-view.js renderHtml/thHtml/rowHtml/pathCellHtml (view.js:647-834).
 *  - 7칸 정렬·리사이즈 테이블 — 문서(종류 아이콘·이름·종류 글자)·불린 턴·규칙 놓침·실패·중단·최근 적용·실제 모델(5.0.1 대조 #2).
 *    '중단' 은 5.0.1 에 숨겼다가(DH-3 A) 5.1 K12 로 다시 넣었다 — 서버가 대화 본문의 중단 결과를 잇는다. 출처 이전 기간은
 *    '—' + 툴팁, 실제 0 은 흐린 0 으로 가른다(docs-health/interrupt-count.tsx).
 *    경로·토큰은 문서 건강 상세 패널 '문서 정보'로 옮겼다(가리기 대상 원문을 표에서 뺀다).
 *  - 정렬/표시필터/검색가시성은 meta-docs-sort.ts(순수) 위임 — 컴포넌트 인라인 재구현 금지(arch §2.1).
 *  - 컨트롤드 leaf: sort/display/searchTerm props. 정렬 클릭 → onSort(key)(호출처가 nextSort 로 전이).
 *    행 클릭 → onRowClick(row)(P4-03 flow 재중심 계약 — activeRow 단방향). store 무참조.
 *  - thead 셀 내부는 design-system SortHead 위임(view.js:717 renderSortHead 1:1). col-resize 는
 *    P4-03 셸이 useRef 로 부착(병존) — 본 컴포넌트는 마크업 계약만.
 *  - 검색: 원본 applySearchFilter 의 DOM row.hidden 토글(view.js:1019)을 hidden 속성으로 1:1 — re-fetch 없음.
 *  - 빈 값·0 은 모두 흐린 '—' 하나로 쓴다('-'·'0' 섞임 정리). 색은 쓰지 않는다(K10).
 *
 * 셀렉터 계약 유지: meta-docs-table / meta-doc-row / meta-doc-{orphan,unused,deleted} /
 *   data-meta-sort / data-type / data-name / aria-sort / sort-asc|desc / num / meta-doc-source-orphan.
 *
 * @module features/meta-docs/MetaDocsCatalog
 */
import { memo, useMemo, type ReactElement, type RefObject } from 'react';
import { onActivateKey, rowKeyProps } from '../../lib/keyboard-a11y';
import { copyTarget } from '../../lib/copy-target';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { useTranslation } from 'react-i18next';
import { SortHead, type SortState } from '../../components/design-system/markers/SortHead';
import { SkeletonText } from '../../components/Skeleton';
import { StableFrame } from '../../components/StableFrame';
import { modelChipLabel, modelClassOf } from '../../components/render/model-classify';
import type { AgentModelUse, AgentModels } from './subagent-models';
import { rateRatio, type DocHealthRow, type DocRuleResult } from '../../lib/docs-health-api';
import { BroadRuleTag, RatioText } from '../docs-health/parts';
import { InterruptValue, useInterruptsHeadTip } from '../docs-health/interrupt-count';
import { fmtDayTime } from '../../lib/formatters';
import { ShellIcon, type ShellIconName } from '../../app/shell/ShellIcon';
import {
  applyDisplayFilter,
  applySort,
  visibleBySearch,
  isExternalDefinition,
  DEFAULT_SORT,
  type MetaDocRow,
  type MetaDocSortKey,
  type SortDir,
  type DisplayFilter,
} from './meta-docs-sort';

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
  /** 줄 수가 달라지는 조건(기간·프로젝트·삭제 포함) — 조건마다 틀 높이를 따로 기억한다. */
  frameKey?: string;
  /** fetch 대기 중 여부 — 미로드 시 스켈레톤(빈 상태 오해 방지). */
  loading?: boolean;
  /** 에이전트 이름 → 실제로 돈 모델(F4, /api/stats/subagents). 없으면 칩을 그리지 않는다. */
  agentModels?: AgentModels | null;
  /**
   * 문서 건강 문서 행(/api/docs-health overview.docs) — 불린 턴·규칙 놓침·중단 칸이 문서 id 로 찾는다.
   * null = 아직 읽는 중·읽지 못함(그 칸은 '—', 카탈로그는 막지 않음).
   */
  healthDocs?: ReadonlyArray<DocHealthRow> | null;
  /** 중단 출처가 켜진 시각(ms, 서버 overview.interrupts_since) — 중단 열 머리 툴팁 날짜. 없으면 툴팁 없음(5.1 K12). */
  interruptsSince?: number | null;
}

// tip: 뜻이 숫자만으로 드러나지 않는 칸에만 단다. 실제 모델은 정렬하지 않는다(모델 이름 순서는 뜻이 없다).
const HEADERS: Array<{ key: MetaDocSortKey | null; label: string; cls: string; tip?: string }> = [
  { key: 'name', label: 'ui:docs-health.catalog.col-doc', cls: '' },
  // 제때 불림(5.1 기획 결정, 서버 필드 rate) — 문서 바로 다음 첫 숫자 열. 정렬은 하지 않는다(손볼 문서 먼저인 기본 순서 그대로).
  //   열 이름·툴팁은 상세 패널 칸과 같은 키(judge.rate.label·label-tip) — 화면 이름이 바뀌어도 한 곳만 고친다.
  { key: null, label: 'ui:docs-health.judge.rate.label', cls: 'num', tip: 'ui:docs-health.judge.rate.label-tip' },
  { key: 'turns', label: 'ui:docs-health.catalog.col-turns', cls: 'num', tip: 'ui:docs-health.catalog.col-turns-tip' },
  { key: 'rule_misses', label: 'ui:docs-health.catalog.col-misses', cls: 'num', tip: 'ui:docs-health.catalog.col-misses-tip' },
  { key: 'failures', label: 'ui:docs-health.catalog.col-failures', cls: 'num' },
  // '중단'(5.1 K12) — 머리 툴팁은 서버가 준 출처 시작 날짜라 고정 키가 아니다(렌더 때 useInterruptsHeadTip).
  { key: 'interrupts', label: 'ui:docs-health.catalog.col-interrupts', cls: 'num' },
  { key: 'last_used_at', label: 'ui:meta-docs-view.col-last-used', cls: 'meta-doc-col-last' },
  { key: null, label: 'ui:docs-health.catalog.col-model', cls: 'meta-doc-col-model', tip: 'ui:docs-health.catalog.col-model-tip' },
];

// 열 너비는 meta-docs.css(.meta-doc-col-*) — 문서 칸만 가변이다. 경로 칸이 빠져 1024 에서 패널을 열어도
//   이름이 잘리지 않는다(5.0.1 대조 #2, 예전엔 경로 칸을 숨겨야 이름이 풀렸다).
const COL_CLASSES = [
  'meta-doc-col-doc',
  'meta-doc-col-rate',
  'meta-doc-col-turns',
  'meta-doc-col-misses',
  'meta-doc-col-failures',
  'meta-doc-col-interrupts',
  'meta-doc-col-last',
  'meta-doc-col-model',
];

/** 처음 읽는 동안의 줄 — 화면 높이를 채운다(넘치는 줄은 StableFrame 이 자른다). */
const SKELETON_ROWS = Array.from({ length: 24 }, (_, i) => i);

/** 종류 글자 키 — 상세 패널 종류 꼬리표와 같은 말. 정적 키로 둬야 미사용 키 검사가 쓰임을 본다. */
const KIND_KEYS: Record<string, string> = {
  skill: 'ui:docs-health.kind.skill',
  agent: 'ui:docs-health.kind.agent',
  command: 'ui:docs-health.kind.command',
};

/** 종류 아이콘 — 시안 문서 칸(icons.svg agent·skill·terminal, 16px). 모르는 종류는 스킬 모양. */
const KIND_ICONS: Record<string, ShellIconName> = { skill: 'skill', agent: 'agent', command: 'terminal' };

/** 빈 값·0 — 흐린 '—' 하나(5.0.1 대조 #2). */
function Na({ tip }: { tip?: string }): ReactElement {
  return <span className="meta-doc-na" {...(tip ? { 'data-tip': tip } : {})}>—</span>;
}
/** 0 이면 '—', 아니면 숫자. */
function NumOrNa({ n }: { n: number }): ReactElement {
  return n > 0 ? <>{n.toLocaleString()}</> : <Na />;
}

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

/**
 * 실제 모델 칸 칩(F4) — 가장 많이 돈 모델 하나 + 다른 모델 수(+N). 예전엔 이름 옆에 붙었다(5.0.1 대조 #2 로 칸 분리).
 *  색·라벨은 요청 표 모델 칩(model-classify)과 같다. 툴팁에 모델별 실행 수를 모두 적는다.
 */
/** 칩 라벨 — 요청 표와 같은 라벨(모르는 패밀리도 '불명' 이 아니라 추정 이름·ID). */
function agentModelLabel(model: string): string {
  return modelChipLabel(model, modelClassOf(model));
}

/**
 * 불린 턴 칸 — 문서 건강의 사람 턴 수. 등록 문서가 아닌 호출(빌트인·미등록)은 턴을 세지 않아 호출 수를 흐리게 두고
 * 툴팁으로 단위가 다름을 밝힌다. 등록 문서인데 문서 건강을 아직 못 읽었으면 '—'.
 */
function TurnsCell({ turns, calls, registered }: { turns: number | null; calls: number; registered: boolean }): ReactElement {
  const { t } = useTranslation();
  if (turns != null) return <NumOrNa n={turns} />;
  if (registered || calls === 0) return <Na />;
  return <span className="meta-doc-na" data-tip={t('ui:docs-health.catalog.turns-calls-tip', { count: calls })}>{calls.toLocaleString()}</span>;
}

/** 실패 칸 — 실패한 호출 수(시도 = 완료 + 실패). 0 이면 '—'(M-5). */
function FailuresCell({ failures, invocations }: { failures: number; invocations: number }): ReactElement {
  const { t } = useTranslation();
  if (failures <= 0) return <Na />;
  return (
    <span className="meta-doc-failures" data-tip={t('ui:meta-docs-view.failures-tip', { count: failures, attempts: invocations + failures })}>
      {failures.toLocaleString()}
    </span>
  );
}

/** 모델이 부르는 문서 종류 — 이 밖(CLAUDE.md·rules 등)은 제때 불림을 세지 않는다. */
const CALLABLE_KINDS = new Set(['skill', 'agent', 'command']);

/**
 * 제때 불림 칸(5.1) — 서버 docs[].rate 를 그대로 표기만 고른다(K5, 색 없음 K10).
 * 문서 건강을 아직 못 읽었거나 옛 서버(rate 없음)면 '—'. 부르는 문서가 아니면 '—' + 툴팁, K2·명령은 '직접 부름'.
 */
function RateCell({ type, registered, doc }: { type: string; registered: boolean; doc: DocHealthRow | null | undefined }): ReactElement {
  const { t } = useTranslation();
  if (!CALLABLE_KINDS.has(type)) return <Na tip={t('ui:docs-health.catalog.rate-not-callable')} />;
  // 옛 이름(미등록 호출) — 설명이 없어 놓침을 셀 수 없다.
  if (!registered) return <Na tip={t('ui:docs-health.catalog.rate-unregistered')} />;
  if (!doc) return <Na />;
  if (type === 'command' || doc.auto_invocable === false) {
    return <span className="meta-doc-rate-manual dhd-faint">{t('ui:docs-health.catalog.rate-manual')}</span>;
  }
  if (!doc.rate) return <Na />;
  return <RatioText r={rateRatio(doc.rate)} />;
}

/**
 * 규칙 놓침 칸 — 규칙이 있으면 손으로 한 사람 턴 수(넓은 규칙이면 꼬리표), 규칙이 없으면 '—' 와 툴팁 "규칙 없음".
 * 문서 건강을 아직 못 읽었으면(rules=null) '—'. 0 도 '—'. 색은 쓰지 않는다(K10).
 */
function RuleMissesCell({ id, rules }: { id: number | null; rules: ReadonlyMap<number, DocRuleResult | null> | null }): ReactElement {
  const { t } = useTranslation();
  if (rules === null) return <Na />;
  const rule = id != null ? rules.get(id) ?? null : null;
  if (rule === null) return <Na tip={t('ui:docs-health.catalog.no-rule')} />;
  if (rule.manual_turns === 0 && !rule.broad) return <Na />;
  return (
    <>
      {rule.manual_turns.toLocaleString()}
      {rule.broad ? <BroadRuleTag /> : null}
    </>
  );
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
  frameKey,
  matched = false,
  onSort,
  onRowClick,
  activeRowName = null,
  tableRef,
  loading = false,
  agentModels = null,
  healthDocs = null,
  interruptsSince = null,
}: MetaDocsCatalogProps): ReactElement {
  const { t } = useTranslation();
  const [masked] = usePrivacyMask();
  // 고른 기간이 전부 출처 이전이면 서버가 모든 행의 중단을 null 로 준다 — 머리 툴팁에 "앞서 비어 있음" 을 붙인다.
  const interruptsAllBefore = healthDocs != null && healthDocs.length > 0 && healthDocs.every((d) => d.interrupts === null);
  const interruptsHeadTip = useInterruptsHeadTip(interruptsSince, interruptsAllBefore);
  // 문서 id → 규칙 결과·불린 턴. 정렬(rule_misses·turns)과 칸이 같이 쓴다.
  const rules = useMemo(
    () => (healthDocs ? new Map(healthDocs.map((d) => [d.id, d.rule] as const)) : null),
    [healthDocs],
  );
  const docById = useMemo(
    () => (healthDocs ? new Map(healthDocs.map((d) => [d.id, d] as const)) : null),
    [healthDocs],
  );
  const turnsById = useMemo(
    () => (healthDocs ? new Map(healthDocs.map((d) => [d.id, d.turns] as const)) : null),
    [healthDocs],
  );
  const interruptsById = useMemo(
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
        turns: typeof r.id === 'number' ? turnsById?.get(r.id) ?? null : null,
        interrupts: typeof r.id === 'number' ? interruptsById?.get(r.id) ?? null : null,
      }))
      : filtered;
    return applySort(withMisses, sort.key, sort.dir);
  }, [rows, display, sort.key, sort.dir, rules, turnsById, interruptsById]);

  // 머리 줄은 상태와 관계없이 그대로 두고 본문만 바꾼다. 표시 필터로 0줄이 된 것은 읽는 중이 아니다.
  const pending = loading && rows.length === 0;
  // 빈 상태 — 프로젝트 미매칭/미동기화 (view.js:665-673).
  const unmatched = project && !matched;

  return (
    <StableFrame id={`catalog|${frameKey ?? project ?? ''}|${display}`} pending={pending}>
    <table className="meta-docs-table" ref={tableRef} aria-busy={pending}>
      <colgroup>
        {COL_CLASSES.map((c) => (
          <col key={c} className={c} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {HEADERS.map((h) => {
            if (h.key === null) {
              return (
                <th key={h.label} className={h.cls || undefined} role="columnheader" {...(h.tip ? { 'data-tip': t(h.tip) } : {})}>
                  {t(h.label)}
                </th>
              );
            }
            const key = h.key;
            const cls = `${h.cls} sortable ${sortHeaderCls(sort, key)}`.trim();
            const tip = key === 'interrupts' ? interruptsHeadTip : h.tip ? t(h.tip) : undefined;
            return (
              <th
                key={key}
                {...(tip ? { 'data-tip': tip } : {})}
                data-meta-sort={key}
                className={cls}
                tabIndex={0}
                role="columnheader"
                aria-sort={ariaSortValue(sort, key)}
                onClick={onSort ? () => onSort(key) : undefined}
                onKeyDown={onSort ? onActivateKey<HTMLTableCellElement>(() => onSort(key)) : undefined}
              >
                <SortHead label={t(h.label)} sort={sortStateFor(sort, key)} sortKey={key} />
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {pending ? SKELETON_ROWS.map((i) => (
          <tr key={`sk:${i}`} className="meta-doc-row is-static" aria-hidden="true">
            <td className="meta-doc-col-doc">
              <span className="meta-doc-doc-cell">
                <span className="meta-doc-kind-icon" />
                <span className="meta-doc-doc-text">
                  <span className="meta-doc-name"><SkeletonText width={160} /></span>
                  <span className="meta-doc-doc-sub"><small className="meta-doc-kind"><SkeletonText width={48} /></small></span>
                </span>
              </span>
            </td>
            {HEADERS.slice(1).map((h) => (
              <td key={h.label} className={h.cls || undefined}><SkeletonText width={32} /></td>
            ))}
          </tr>
        )) : null}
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
          const lastUsed = typeof r.last_used_at === 'number' && isFinite(r.last_used_at) ? fmtDayTime(r.last_used_at) : null;
          const kindKey = KIND_KEYS[String(r.type ?? '').toLowerCase()];
          const models = r.type === 'agent' ? agentModels?.get(String(r.name ?? '')) ?? null : null;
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
            <tr
              key={rowKey}
              className={`${cls}${r.id == null ? ' is-static' : ''}${clickable ? ' is-clickable' : ''}`}
              data-type={String(r.type ?? '')}
              data-name={String(r.name ?? '')}
              {...copyTarget({ path: r.file_path }, masked)}
              {...(hidden ? { hidden: true } : {})}
              {...(isActive ? { 'data-flow-active': '1' } : {})}
              onClick={clickable ? () => onRowClick(r) : undefined}
              {...(clickable
                ? { ...rowKeyProps<HTMLTableRowElement>(() => onRowClick(r)), 'aria-selected': isActive }
                : {})}
            >
              <td className="meta-doc-col-doc">
                <span className="meta-doc-doc-cell">
                  {/* 미등록 호출은 노란 배경 대신 점 하나(5.0.1 대조 #2) — 주의 색을 넓게 칠하지 않는다(K10). */}
                  {orphan ? <span className="meta-doc-orphan-dot" aria-hidden="true" /> : null}
                  <ShellIcon name={KIND_ICONS[String(r.type ?? '').toLowerCase()] ?? 'skill'} className="meta-doc-kind-icon" />
                  <span className="meta-doc-doc-text">
                    {/* 설명 툴팁은 이름 칸에만(5.0.1 D1) — 행 어디서나 같은 설명이 뜨지 않게. */}
                    <span className="meta-doc-name" data-tip={tip || String(r.name ?? '')} data-tip-title={tip ? String(r.name ?? '') : undefined}>{String(r.name ?? '')}</span>
                    <span className="meta-doc-doc-sub">
                      <small className="meta-doc-kind">{kindKey ? t(kindKey) : String(r.type ?? '')}</small>
                      {external ? (
                        <span className="meta-doc-source-external" data-tip={t('ui:meta-docs-view.external-tooltip')} tabIndex={0}>
                          {t('ui:meta-docs-view.external-path-label')}
                        </span>
                      ) : orphan ? (
                        <span className="meta-doc-source-orphan" data-tip={t('ui:meta-docs-view.orphan-tooltip')} tabIndex={0}>
                          {t('ui:meta-docs-view.orphan-path-label')}
                        </span>
                      ) : null}
                    </span>
                  </span>
                </span>
              </td>
              <td className="num">
                <RateCell type={String(r.type ?? '').toLowerCase()} registered={r.id != null} doc={docById && typeof r.id === 'number' ? docById.get(r.id) : null} />
              </td>
              <td className="num">
                <TurnsCell turns={typeof r.turns === 'number' ? r.turns : null} calls={inv} registered={r.id != null} />
              </td>
              <td className="num">
                <RuleMissesCell id={typeof r.id === 'number' ? r.id : null} rules={rules} />
              </td>
              <td className="num">
                <FailuresCell failures={r.failures ?? 0} invocations={inv} />
              </td>
              <td className="num">
                {/* 문서 건강을 못 읽었거나 등록 문서가 아니면 다른 칸처럼 '—'. 읽었으면 출처 규칙(5.1 K12). */}
                {interruptsById && typeof r.id === 'number' && interruptsById.has(r.id)
                  ? <InterruptValue value={interruptsById.get(r.id) ?? null} faintClass="meta-doc-na" />
                  : <Na />}
              </td>
              <td className="data-num meta-doc-col-last">{lastUsed ?? <Na />}</td>
              <td className="meta-doc-col-model">
                {models && models.length > 0 ? (
                  <AgentModelChip uses={models} />
                ) : (
                  <Na tip={r.type === 'agent' ? undefined : t('ui:docs-health.detail.facts.model-session')} />
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
    {!pending && sorted.length === 0 ? (
      <div className="state-empty">
        <span className="state-empty-title">
          {unmatched ? t('ui:meta-docs-view.empty-project-title', { project }) : t('ui:meta-docs-view.empty-global-title')}
        </span>
        <span className="state-empty-hint">
          {t(unmatched ? 'ui:meta-docs-view.empty-project-hint' : 'ui:meta-docs-view.empty-global-hint')}
        </span>
      </div>
    ) : null}
    </StableFrame>
  );
});
