/**
 * features/dashboard/ToolStatsMatrix.tsx — 프로젝트 도구별 성능 매트릭스 (P3-09)
 *
 * 원본: assets/js/tool-stats.js renderMatrix (#metaToolStatsBody innerHTML, 6 사이트).
 *  - 1행 1도구, 6컬럼(Tool/Avg/Calls/Tokens/%/Err). 헤더 클릭 정렬(컨트롤드).
 *  - F10(5.0.1): MCP 도구가 있으면 기본 도구 + MCP 서버별 묶음 행(도구 수·호출·실패 합)으로 나눈다(tool-stats-group.ts).
 *    묶음 안 행 순서는 정렬 결과 그대로. MCP 도구가 없으면 묶음 없이 예전 표.
 *  - 본 컴포넌트는 동일 마크업(ts-mx-*)을 JSX 로 렌더. 산술/정렬은 tool-stats-view.ts /
 *    tool-stats-sort.ts(순수). 정렬 상태는 prop(컨트롤드 — 원본 모듈 전역 폐기, 데이터 역전).
 *  - 도구 아이콘(renderers.toolIconHtml)·정렬 헤더(renderSortHead) 는 아직 .js(P5-01/P2-03 소유)라
 *    renderIcon/renderHead 슬롯으로 주입(병존). 미주입이면 텍스트 폴백.
 *
 * 셀렉터 계약 유지: ts-mx/ts-mx-head/ts-mx-row/ts-mx-cell/ts-mx-num/ts-err-cell,
 *   ds-bar-fill/data-tone, data-ts-sort, aria-sort, mini-badge/ds-badge.
 *
 * @module features/dashboard/ToolStatsMatrix
 */
import { LoadFailed } from '../../components/LoadFailed';
import { useState, type ReactElement, type ReactNode } from 'react';
import { onActivateKey } from '../../lib/keyboard-a11y';
import { useTranslation } from 'react-i18next';
import { fmtToken } from '../../lib/formatters';
import { SkeletonRows } from '../../components/Skeleton';
import { ToolNameLabel } from '../../components/render/ToolNameLabel';
import { computeMatrixView, type MatrixRowView } from './tool-stats-view';
import { groupToolStats } from './tool-stats-group';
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
}

/** 열 머리 — label 은 언어리소스 키, 뜻 툴팁은 `${label}-title`(ux-clarity D5). */
const HEADERS: Array<{ key: ToolStatsSortKey; label: string; cls: string }> = [
  { key: 'tool', label: 'ui:tool-stats.col-tool', cls: 'ts-mx-tool' },
  { key: 'avg', label: 'ui:tool-stats.col-avg', cls: 'ts-mx-num' },
  { key: 'calls', label: 'ui:tool-stats.col-calls', cls: 'ts-mx-num' },
  { key: 'tokens', label: 'ui:tool-stats.col-tokens', cls: 'ts-mx-num' },
  { key: 'pct', label: 'ui:tool-stats.col-pct', cls: 'ts-mx-num' },
  { key: 'errors', label: 'ui:tool-stats.col-errors', cls: 'ts-mx-err' },
];

const DEFAULT_SORT = { key: 'tokens' as ToolStatsSortKey, dir: 'desc' as SortDir };

export function ToolStatsMatrix({
  stats,
  sort = DEFAULT_SORT,
  onSort,
  renderIcon,
  loading = false,
  failed = false,
  onRetry,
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
  // 로딩 중(아직 데이터 없음) → 스켈레톤. "데이터 없음" 빈 상태가 fetch 대기 중 뜨는 오해를 막는다.
  if (loading && (!stats || stats.length === 0)) {
    return <SkeletonRows rows={6} className="ts-mx-skeleton" />;
  }
  if (failed && (!stats || stats.length === 0)) {
    return <div className="state-empty"><LoadFailed onRetry={onRetry} /></div>;
  }
  if (!stats || stats.length === 0) {
    return (
      <div className="state-empty">
        <span className="state-empty-title">{t('ui:tool-stats.no-data')}</span>
      </div>
    );
  }

  const sorted = applySort(stats, sort.key, sort.dir);
  // 막대 길이는 표 전체 기준(묶음을 나눠도 같은 길이 척도) — computeMatrixView 가 전체 행으로 max 를 잡는다.
  const view = computeMatrixView(sorted);
  // F10: MCP 도구가 있으면 기본 도구 + 서버별 묶음. 없으면 null(평평한 표).
  const groups = groupToolStats(sorted);

  const rowEl = (r: MatrixRowView, row: ToolStatRow | undefined, key: string): ReactElement => (
          <div className="ts-mx-row" key={key}>
            <div className="ts-mx-cell ts-mx-tool">
              {renderIcon?.(r.toolName)}
              <span className="ts-mx-tool-name" data-tip={r.toolName}>
                <ToolNameLabel name={r.toolName} />
                {r.hasLowConf ? (
                  <sup className="confidence-low-mark" data-tip={t(r.confTipKey)}>
                    *
                  </sup>
                ) : null}
              </span>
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
              {r.p95Ms > 0 ? (
                <span className="ts-mx-sub">{t('ui:tool-stats.p95-sub', { value: fmtDur(r.p95Ms) })}</span>
              ) : null}
              <span className="ts-mx-bar ds-bar-track">
                <span
                  className="ts-mx-bar-fill ts-mx-bar-fill--avg ds-bar-fill"
                  data-tone="warn"
                  style={{ width: `${r.durBarPct}%` }}
                />
              </span>
            </div>
            <div className="ts-mx-cell ts-mx-num">
              <span className="ts-mx-val">{r.callCount}</span>
              <span className="ts-mx-bar ds-bar-track">
                <span
                  className="ts-mx-bar-fill ts-mx-bar-fill--calls ds-bar-fill"
                  data-tone="success"
                  style={{ width: `${r.callPct}%` }}
                />
              </span>
            </div>
            <div className="ts-mx-cell ts-mx-num">
              <span className="ts-mx-val">{fmtToken(row?.total_tokens ?? 0)}</span>
              <span className="ts-mx-sub">{r.tokPct.toFixed(1)}%</span>
            </div>
            <div className="ts-mx-cell ts-mx-num">
              <span className="ts-mx-bar ds-bar-track">
                <span
                  className="ts-mx-bar-fill ts-mx-bar-fill--tokens ds-bar-fill"
                  data-tone="brand"
                  style={{ width: `${r.tokBarPct}%` }}
                />
              </span>
            </div>
            <div className="ts-mx-cell ts-mx-err">
              {r.errorCount > 0 ? (
                <span className="ts-err-cell">
                  <span className="mini-badge badge-error ds-badge" data-tone="error">
                    {r.errorCount}
                  </span>
                </span>
              ) : (
                <span className="ts-err-cell ts-err-cell--none">—</span>
              )}
            </div>
          </div>
  );

  return (
    <div className="ts-mx">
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
      <div className="ts-mx-body">
        {groups === null
          ? view.rows.map((r, i) => rowEl(r, sorted[i], String(i)))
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
                    <b className="ts-mx-group-name">{g.server ?? t('ui:tool-stats.group.builtin')}</b>
                    {g.server ? <span className="ts-mx-group-tag">{t('ui:tool-stats.group.mcp-tag')}</span> : null}
                    <span className="ts-mx-group-meta">
                      <span className="data-num">{t('ui:tool-stats.group.tools', { count: g.rows.length })}</span>
                      <span className="data-num">{t('ui:tool-stats.group.calls', { count: g.calls })}</span>
                      <span className={`data-num${g.errors ? ' ts-mx-group-err' : ''}`}>{t('ui:tool-stats.group.errors', { count: g.errors })}</span>
                    </span>
                  </button>
                  {open ? g.rows.map((row) => {
                    const idx = sorted.indexOf(row);
                    return rowEl(view.rows[idx], row, `${g.key}:${idx}`);
                  }) : null}
                </div>
              );
            })}
      </div>
    </div>
  );
}
