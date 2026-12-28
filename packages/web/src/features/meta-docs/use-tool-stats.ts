/**
 * features/meta-docs/use-tool-stats.ts — [도구] 탭 표의 값
 *
 * 탭을 떠났다 돌아오거나 기간·프로젝트를 되돌리면 지난 값을 바로 보이고, 새 값이 오면 바꾼다(stores/view-store).
 * 답이 오기 전에 떠나도 받던 답은 끝까지 받아 둔다(lib/latest-read) — 다음에 열 때 첫 그림부터 보인다.
 * 다시 읽다 실패하면 지난 값을 둔 채 failed 로 알린다 — 지금 값으로 읽히지 않게 화면이 표시한다.
 * 값을 모르는 동안(loading)과 읽지 못함(failed)과 0건([])을 나눈다 — 첫 그림부터 loading 이라 「데이터가 없습니다」가 먼저 보이지 않는다.
 *
 * 호출 흐름: MetaDocsLayout → useToolStats → fetchProjectToolStats(/api/tool-stats) → MetaDocsToolStats.
 */
import { useCallback, useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { rangeKey, rangeToParams } from '../../app/compute-range';
import { latestRead } from '../../lib/latest-read';
import { useKept, viewKey } from '../../stores/view-store';
import type { ToolStatRow } from '../dashboard/tool-stats-sort';
import { hasProject } from './blocked-runs';
import { fetchProjectToolStats } from './tool-stats-fetcher';

export interface ToolStatsState {
  stats: ToolStatRow[] | null;
  loading: boolean;
  /** 마지막 읽기가 실패했다 — 지난 값(stats)이 함께 있을 수 있다. */
  failed: boolean;
  /** 이 값의 열쇠 — 센 시각(AsOf)을 찾는다. */
  view: string;
  retry: () => void;
}

/** @param active [도구] 탭이 열려 있는가 — 닫혀 있으면 읽지 않는다. */
export function useToolStats(active: boolean, project: string | null, activeRange: Parameters<typeof rangeKey>[0]): ToolStatsState {
  const view = viewKey('tool-stats', rangeKey(activeRange), hasProject(project) ? project : null);
  const [kept, put] = useKept<ToolStatRow[]>(view);
  const [failedView, setFailedView] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => setTick((n) => n + 1), []);
  useScreenEffect(() => {
    if (!active) return undefined;
    let here = true;
    const range = rangeToParams(activeRange);
    void latestRead('tool-stats', view, (signal) => fetchProjectToolStats({ project, from: range.from, to: range.to, signal })).then((rows) => {
      if (here || rows !== null) put(rows);
      if (here) setFailedView(rows === null ? view : null);
    });
    return () => { here = false; };
  }, [active, project, activeRange, tick, put, view]);
  return { stats: kept ?? null, loading: kept === undefined, failed: failedView === view, view, retry };
}
