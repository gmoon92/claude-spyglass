/**
 * features/meta-docs/use-tool-stats.ts — [도구] 탭 표의 값
 *
 * 탭을 떠났다 돌아오거나 기간·프로젝트를 되돌리면 지난 값을 바로 보이고, 새 값이 오면 바꾼다(stores/view-store).
 * 값을 모르는 동안(loading)과 읽지 못함(failed)과 0건([])을 나눈다 — 첫 그림부터 loading 이라 「데이터가 없습니다」가 먼저 보이지 않는다.
 *
 * 호출 흐름: MetaDocsLayout → useToolStats → fetchProjectToolStats(/api/tool-stats) → MetaDocsToolStats.
 */
import { useCallback, useEffect, useState } from 'react';
import { rangeKey, rangeToParams } from '../../app/compute-range';
import { useKept, viewKey } from '../../stores/view-store';
import type { ToolStatRow } from '../dashboard/tool-stats-sort';
import { hasProject } from './blocked-runs';
import { fetchProjectToolStats } from './tool-stats-fetcher';

export interface ToolStatsState {
  stats: ToolStatRow[] | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

/** @param active [도구] 탭이 열려 있는가 — 닫혀 있으면 읽지 않는다. */
export function useToolStats(active: boolean, project: string | null, activeRange: Parameters<typeof rangeKey>[0]): ToolStatsState {
  const [kept, put] = useKept<ToolStatRow[]>(viewKey('tool-stats', rangeKey(activeRange), hasProject(project) ? project : null));
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    if (!active) return undefined;
    const ctrl = new AbortController();
    const range = rangeToParams(activeRange);
    void fetchProjectToolStats({ project, from: range.from, to: range.to, signal: ctrl.signal }).then((rows) => {
      if (!ctrl.signal.aborted) put(rows);
    });
    return () => ctrl.abort();
  }, [active, project, activeRange, tick, put]);
  return { stats: kept ?? null, loading: kept === undefined, failed: kept === null, retry };
}
