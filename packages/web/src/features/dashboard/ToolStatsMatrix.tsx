/**
 * features/dashboard/ToolStatsMatrix.tsx — 프로젝트 도구별 성능 매트릭스 (P3-09)
 *
 * 원본: assets/js/tool-stats.js renderMatrix (#metaToolStatsBody innerHTML, 6 사이트).
 *  - 1행 1도구, 7컬럼(도구·실패율·실패·호출·보통 실행 시간·P95·토큰 — 5.0.1 DH-4 시안 열). 헤더 클릭 정렬(컨트롤드),
 *    기본은 실패율 높은 순. 예전 기여도 열은 토큰 칸 아래 작은 % 로 남겼다.
 *  - F10(5.0.1): MCP 도구가 있으면 기본 도구 + MCP 서버별 묶음 행(도구 수·호출·실패 합)으로 나눈다(tool-stats-group.ts).
 *    묶음 안 행 순서는 정렬 결과 그대로. MCP 도구가 없으면 묶음 없이 예전 표.
 *  - 본 컴포넌트는 동일 마크업(ts-mx-*)을 JSX 로 렌더. 산술/정렬은 tool-stats-view.ts /
 *    tool-stats-sort.ts(순수). 정렬 상태는 prop(컨트롤드 — 원본 모듈 전역 폐기, 데이터 역전).
 *  - 도구 아이콘(renderers.toolIconHtml)·정렬 헤더(renderSortHead) 는 아직 .js(P5-01/P2-03 소유)라
 *    renderIcon/renderHead 슬롯으로 주입(병존). 미주입이면 텍스트 폴백.
 *
 * 셀렉터 계약 유지: ts-mx/ts-mx-head/ts-mx-row/ts-mx-cell/ts-mx-num, data-ts-sort, aria-sort, data-ts-group, data-ts-more.
 *  - 5.0.1 T1~T3(시안): Agent·Skill 은 '문서 호출' 묶음, 묶음마다 10줄 + 더 보기, 한 줄 행(막대·알약·행 색 점 없음).
 *
 * @module features/dashboard/ToolStatsMatrix
 */
import { LoadFailed } from '../../components/LoadFailed';
import { useState, type ReactElement, type ReactNode } from 'react';
import { onActivateKey } from '../../lib/keyboard-a11y';
import { useTranslation } from 'react-i18next';
import { fmtToken } from '../../lib/formatters';
import { SkeletonText } from '../../components/Skeleton';
import { ToolNameLabel } from '../../components/render/ToolNameLabel';
import { computeMatrixView, type MatrixRowView } from './tool-stats-view';
import { DOC_CALLS_GROUP_KEY, groupToolStats } from './tool-stats-group';
import { Chevron } from '../../components/design-system/icons';
import {
  applySort,
  fmtDur,
  sortState,
  ariaSortValue,
  type ToolStatRow,
  type ToolStatsSortKey,
  type SortDir,
} from './tool-stats-sort';

export interface ToolStatsMatrixProps {
  stats: ToolStatRow[] | null;
  sort?: { key: ToolStatsSortKey; dir: SortDir };
  /** 헤더 클릭 → 정렬 전이(호출처가 nextSort 적용). */
  onSort?: (key: ToolStatsSortKey) => void;
  /** 도구 아이콘 슬롯(원본 toolIconHtml). 미주입 시 폴백 없음(텍스트만). */
  renderIcon?: (toolName: string) => ReactNode;
  /** fetch 대기 중 여부 — true 면 빈 상태("데이터 없음") 대신 스켈레톤(로딩 오해 방지). */
  loading?: boolean;
  /** 읽지 못함 — 0건('데이터가 없습니다')과 구분해 '불러오기 실패 + 다시 시도'(CON-019). */
  failed?: boolean;
  onRetry?: () => void;
  /** 값을 센 시각(components/AsOf). */
  asOf?: ReactNode;
}

/** 열 머리 — label 은 언어리소스 키, 뜻 툴팁은 `${label}-title`(ux-clarity D5). */
const HEADERS: Array<{ key: ToolStatsSortKey; label: string; cls: string }> = [
  { key: 'tool', label: 'ui:tool-stats.col-tool', cls: 'ts-mx-tool' },
  { key: 'fail_rate', label: 'ui:tool-stats.col-fail-rate', cls: 'ts-mx-num' },
  { key: 'errors', label: 'ui:tool-stats.col-errors', cls: 'ts-mx-err' },
  { key: 'calls', label: 'ui:tool-stats.col-calls', cls: 'ts-mx-num' },
  { key: 'avg', label: 'ui:tool-stats.col-avg', cls: 'ts-mx-num' },
  { key: 'p95', label: 'ui:tool-stats.col-p95', cls: 'ts-mx-num' },
  { key: 'tokens', label: 'ui:tool-stats.col-tokens', cls: 'ts-mx-num' },
];

const DEFAULT_SORT = { key: 'fail_rate' as ToolStatsSortKey, dir: 'desc' as SortDir };
/** 묶음(또는 평평한 표)마다 처음 보이는 줄 수 — 넘치면 [n개 더 보기](5.0.1 T2, 다음 묶음이 화면 아래로 밀리지 않게). */
const ROWS_SHOWN = 10;
const FLAT_KEY = '__flat';
/** 처음 읽는 동안의 줄 수 — 표가 화면 아래까지 차 보이는 만큼(아래에 다른 칸이 없어 값이 와도 밀리는 것이 없다). */
const SKELETON_ROWS = 16;

export function ToolStatsMatrix({
  stats,
  sort = DEFAULT_SORT,
  onSort,
  renderIcon,
  loading = false,
  failed = false,
  onRetry,
  asOf,
}: ToolStatsMatrixProps): ReactElement {
  const { t } = useTranslation();
  // F10 묶음 펼침 — 첫 묶음(보통 기본 도구)만 펼친 채 시작한다(시안 groupOpen {0:true}). 누른 묶음은 그 반대로.
  //   묶음 목록은 아래 조기 반환 뒤에야 알 수 있어, 상태에는 "누른 묶음" 만 들고 첫 묶음 기본값과 합쳐 판정한다.
  const [toggled, setToggled] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = (key: string): void => setToggled((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  // T2: 10줄 넘는 묶음 중 [더 보기] 로 다 펼친 묶음.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleMore = (key: string): void => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  // 머리 줄과 바깥 틀은 상태와 관계없이 그대로 두고 본문만 바꾼다 — 값이 올 때 표가 떼었다 붙지 않는다.
  const pending = loading && stats === null;
  const rows = stats ?? [];

  const sorted = applySort(rows, sort.key, sort.dir);
  // 막대 길이는 표 전체 기준(묶음을 나눠도 같은 길이 척도) — computeMatrixView 가 전체 행으로 max 를 잡는다.
  const view = computeMatrixView(sorted);
  // F10: MCP 도구가 있으면 기본 도구 + 서버별 묶음. 없으면 null(평평한 표).
  const groups = groupToolStats(sorted);

  // 열 순서(5.0.1 DH-4, 시안): 도구 · 실패율 · 실패 · 호출 · 보통 실행 시간 · P95 · 토큰.
  // 한 줄 행(5.0.1 T3, 시안): 막대·토큰 % 아래 줄·빨간 알약·행 색 점(도구 아이콘) 없이 숫자만, 색은 실패율 칸에만.
  //   토큰 몫(%)은 토큰 칸 툴팁으로 남긴다.
  const rowEl = (r: MatrixRowView, row: ToolStatRow | undefined, key: string): ReactElement => (
    <div className="ts-mx-row" key={key}>
      <div className="ts-mx-cell ts-mx-tool">
        <span className="ts-mx-tool-name" data-tip={r.toolName}>
          <ToolNameLabel name={r.toolName} />
          {r.hasLowConf ? (
            <sup className="confidence-low-mark" data-tip={t(r.confTipKey)}>
              *
            </sup>
          ) : null}
        </span>
      </div>
      <div className={`ts-mx-cell ts-mx-num${r.errorCount ? ' ts-mx-fail' : ' ts-mx-faint'}`}>
        <span className="ts-mx-val">{`${(r.failRate * 100).toFixed(1)}%`}</span>
      </div>
      <div className={`ts-mx-cell ts-mx-err${r.errorCount ? '' : ' ts-mx-faint'}`}>
        <span className="ts-mx-val">{r.errorCount}</span>
      </div>
      <div className="ts-mx-cell ts-mx-num">
        <span className="ts-mx-val">{r.callCount}</span>
      </div>
      <div
        className="ts-mx-cell ts-mx-num"
        {...(r.durNotMeasured
          ? { 'data-duration-not-measured': 'true', 'data-tip': t('ui:tool-stats.duration-not-measured') }
          : r.durUnavailable
            ? { 'data-duration-unavailable': 'true', 'data-tip': t('ui:tool-stats.duration-unavailable') }
            : {})}
      >
        <span className="ts-mx-val">{r.durNotMeasured ? '—' : fmtDur(r.durMs)}</span>
      </div>
      <div className="ts-mx-cell ts-mx-num">
        <span className="ts-mx-val">{r.durNotMeasured || r.p95Ms <= 0 ? '—' : fmtDur(r.p95Ms)}</span>
      </div>
      <div className="ts-mx-cell ts-mx-num" data-tip={`${r.tokPct.toFixed(1)}%`}>
        <span className="ts-mx-val">{fmtToken(row?.total_tokens ?? 0)}</span>
      </div>
    </div>
  );

  /** 줄 목록 + 10줄 넘으면 [n개 더 보기]/[접기]. */
  const limited = (key: string, items: ReactElement[]): ReactElement[] => {
    if (items.length <= ROWS_SHOWN) return items;
    const all = expanded.has(key);
    const hidden = items.length - ROWS_SHOWN;
    return [
      ...(all ? items : items.slice(0, ROWS_SHOWN)),
      <button type="button" className="ts-mx-more" data-ts-more={key} key={`${key}:more`} aria-expanded={all} onClick={() => toggleMore(key)}>
        {all ? t('ui:tool-stats.group.less') : t('ui:tool-stats.group.more', { count: hidden })}
      </button>,
    ];
  };

  return (
    <div className="ts-mx">
      {/* 높이가 늘 같은 줄 — 센 시각이나 실패 표시가 생겨도 표가 밀리지 않는다. */}
      <div className="ts-mx-note">
        {asOf}
        {failed && rows.length > 0 ? <LoadFailed onRetry={onRetry} /> : null}
      </div>
      <div className="ts-mx-head">
        {HEADERS.map((h) => {
          const state = sortState(sort, h.key);
          const dirCls = state === 'idle' ? '' : state === 'asc' ? 'sort-asc' : 'sort-desc';
          const cls = `ts-mx-cell ${h.cls} sortable ${dirCls}`.trim();
          const label = t(h.label);
          return (
            <div
              key={h.key}
              data-ts-sort={h.key}
              data-tip={t(`${h.label}-title`)}
              className={cls}
              tabIndex={0}
              role="columnheader"
              aria-sort={ariaSortValue(sort, h.key)}
              onClick={onSort ? () => onSort(h.key) : undefined}
              onKeyDown={onSort ? onActivateKey<HTMLDivElement>(() => onSort(h.key)) : undefined}
            >
              {label}
            </div>
          );
        })}
      </div>
      <div className="ts-mx-body" aria-busy={pending}>
        {pending ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div className="ts-mx-row" key={i} aria-hidden="true">
            {HEADERS.map((h, col) => (
              <div className={`ts-mx-cell ${h.cls}`} key={h.key}>
                <span className="ts-mx-val"><SkeletonText width={col === 0 ? '60%' : 40} /></span>
              </div>
            ))}
          </div>
        )) : rows.length === 0 ? (
          <div className="state-empty">
            {failed ? <LoadFailed onRetry={onRetry} /> : <span className="state-empty-title">{t('ui:tool-stats.no-data')}</span>}
          </div>
        ) : groups === null
          ? limited(FLAT_KEY, view.rows.map((r, i) => rowEl(r, sorted[i], String(i))))
          : groups.map((g, gi) => {
              const open = (gi === 0) !== toggled.has(g.key);
              return (
                <div className="ts-mx-group" key={g.key}>
                  <button
                    type="button"
                    className="ts-mx-group-row"
                    data-ts-group={g.key}
                    aria-expanded={open}
                    onClick={() => toggleGroup(g.key)}
                  >
                    <Chevron dir={open ? 'down' : 'right'} />
                    {g.server ? renderIcon?.(g.rows[0]?.tool_name ?? '') : null}
                    <b className="ts-mx-group-name">
                      {g.server ?? (g.key === DOC_CALLS_GROUP_KEY ? t('ui:tool-stats.group.doc-calls') : t('ui:tool-stats.group.builtin'))}
                    </b>
                    {g.server ? <span className="ts-mx-group-tag">{t('ui:tool-stats.group.mcp-tag')}</span> : null}
                    <span className="ts-mx-group-meta">
                      <span className="data-num">{t('ui:tool-stats.group.tools', { count: g.rows.length })}</span>
                      <span className="data-num">{t('ui:tool-stats.group.calls', { count: g.calls })}</span>
                      <span className={`data-num${g.errors ? ' ts-mx-group-err' : ''}`}>{t('ui:tool-stats.group.errors', { count: g.errors })}</span>
                    </span>
                  </button>
                  {open ? limited(g.key, g.rows.map((row) => {
                    const idx = sorted.indexOf(row);
                    return rowEl(view.rows[idx], row, `${g.key}:${idx}`);
                  })) : null}
                </div>
              );
            })}
      </div>
    </div>
  );
}
