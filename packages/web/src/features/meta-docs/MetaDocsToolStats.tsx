/**
 * features/meta-docs/MetaDocsToolStats.tsx — meta-docs tools 탭 도구 통계 패널 (P4-03)
 *
 * 원본: assets/js/meta-docs-view.js applyMetaSubTab(PANELS) + loadProjectToolStats 진입(view.js:309-330,40).
 *  - arch §2.2: P4-03 은 tool-stats 컴포넌트를 *재구현하지 않고* P3-09 ToolStatsMatrix 를 mount/표시만.
 *    셸이 docs/tools 탭 분기로 mount(원본 body.hidden 토글 → React 조건부 렌더). 본 컴포넌트는 위임 어댑터.
 *  - ToolIcon 슬롯 주입(원본 toolIconHtml SSoT) — P3-09 ToolStatsMatrix renderIcon 계약(badges.tsx:50).
 *  - 정렬 상태는 컨트롤드 prop(원본 모듈 전역 폐기) — 호출처(셸)가 nextSort 전이. 미주입 시 P3-09 기본(tokens desc).
 *
 * @module features/meta-docs/MetaDocsToolStats
 */
import { memo, type ReactElement } from 'react';
import { AsOf } from '../../components/AsOf';
import { ToolIcon } from '../../components/render/badges';
import {
  ToolStatsMatrix,
  type ToolStatsMatrixProps,
} from '../dashboard/ToolStatsMatrix';
import type { ToolStatRow, ToolStatsSortKey, SortDir } from '../dashboard/tool-stats-sort';

export interface MetaDocsToolStatsProps {
  /** 프로젝트 도구별 성능 행(원본 loadProjectToolStats fetch 결과). null = 미로드. */
  stats: ToolStatRow[] | null;
  /** 정렬 상태(컨트롤드). 미지정 → P3-09 기본(tokens desc). */
  sort?: { key: ToolStatsSortKey; dir: SortDir };
  /** 헤더 클릭 → 정렬 전이 통지(호출처가 nextSort 적용). */
  onSort?: (key: ToolStatsSortKey) => void;
  /** fetch 대기 중 여부 — 미로드 시 스켈레톤(빈 상태 오해 방지). */
  loading?: boolean;
  /** 값의 열쇠(useToolStats view) — 센 지 오래된 값에 시각을 적는다. */
  view?: string;
  /** 읽지 못함 — 0건과 구분(ToolStatsMatrix failed). */
  failed?: boolean;
  onRetry?: () => void;
}

/** 원본 toolIconHtml 위임 — ToolStatsMatrix renderIcon 슬롯에 ToolIcon(badges) 주입. */
const renderIcon: ToolStatsMatrixProps['renderIcon'] = (toolName) => <ToolIcon toolName={toolName} />;

// memo: stats/sort 불변(부모 재렌더) 시 매트릭스 재렌더를 건너뛴다.
export const MetaDocsToolStats = memo(function MetaDocsToolStats({ stats, sort, onSort, loading, failed, onRetry, view }: MetaDocsToolStatsProps): ReactElement {
  return <ToolStatsMatrix stats={stats} sort={sort} onSort={onSort} renderIcon={renderIcon} loading={loading} failed={failed} onRetry={onRetry} asOf={view ? <AsOf view={view} /> : null} />;
});
