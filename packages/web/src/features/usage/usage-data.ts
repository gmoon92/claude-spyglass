/**
 * features/usage/usage-data.ts — 「사용량」의 값을 읽는다
 *
 * 화면을 열 때와 창으로 돌아올 때 읽는다. 머무는 동안에는 다시 읽지 않는다 — 보던 줄이 움직이지 않는다.
 * 오늘의 값은 자정을 열쇠에 넣어, 날이 바뀌면 어제 것이 「오늘」로 보이지 않는다.
 *
 * 호출 흐름: UsageScreen → useUsageData(실패만 볼지, 어느 도구의 실패인지) → usageRows.
 */
import { useCallback, useMemo, useState } from 'react';
import type { LongTalksResponse, ToolCallsResponse, TopAsksResponse } from '@spyglass/types';
import { noteAnswer, noteBusy, readRereadingStale, type OnNote } from '../../lib/reread-stale';
import { useScreenEffect } from '../../lib/screen-visible';
import { fetchUsageToday } from '../../lib/usage-insights-api';
import { useKept, viewKey } from '../../stores/view-store';
import { fetchModelUsage } from '../dashboard/metrics-fetchers';
import { modelShares } from '../dashboard/ModelUsageBars';
import { readQuota, type QuotaInput } from '../topbar/quota-view';
import { useLastWeek, useWeekUsage } from '../weekly/weekly-data';
import type { UsageData, WeekBlocked } from './usage-rows';

const TIMEOUT_MS = 10_000;

/** 답은 왔으나 보일 것이 없으면 kept 에 null 을 담는다. 읽지 못한 것과 다르다. */
interface Got<T> { value: T | null }
type Load<T> = (signal: AbortSignal, onNote: OnNote) => Promise<Got<T> | null>;

async function read<T>(path: string, pick: (data: unknown) => T | null, signal: AbortSignal, onNote: OnNote): Promise<Got<T> | null> {
  try {
    const res = await fetch(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) { await noteBusy(res, onNote); return null; }
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    noteAnswer(json, onNote);
    return json.success ? { value: pick(json.data) } : null;
  } catch {
    return null;
  }
}

const midnight = (): number => new Date().setHours(0, 0, 0, 0);
const today = (path: string, more = '') => `${path}?from=${midnight()}&to=${Date.now()}${more}`;

const loadAsks: Load<TopAsksResponse> = (signal, onNote) => read(today('/api/usage/top-asks', '&limit=1'), (d) => d as TopAsksResponse, signal, onNote);
const loadCalls: Load<ToolCallsResponse> = (signal, onNote) => read(today('/api/usage/tool-calls'), (d) => d as ToolCallsResponse, signal, onNote);
const loadFailed: Load<ToolCallsResponse> = (signal, onNote) => read(today('/api/usage/tool-calls', '&failed=1'), (d) => d as ToolCallsResponse, signal, onNote);
const MONTH_MS = 30 * 24 * 60 * 60_000;
const loadFailedOf = (tool: string | null): Load<ToolCallsResponse> => (signal, onNote) =>
  read(`/api/usage/tool-calls?from=${Date.now() - MONTH_MS}&failed=1&tool=${encodeURIComponent(tool ?? '')}`, (d) => d as ToolCallsResponse, signal, onNote);
const loadTalks: Load<LongTalksResponse> = (signal, onNote) => read('/api/usage/long-talks', (d) => d as LongTalksResponse, signal, onNote);
const loadLimits: Load<QuotaInput> = (signal, onNote) => read('/api/usage/limits', readQuota, signal, onNote);
const loadBlocked: Load<WeekBlocked> = (signal, onNote) => read('/api/friction/week', (d) => {
  const { run_count: count = null, prev_run_count: prev = null } = d as { run_count?: number | null; prev_run_count?: number | null };
  return { count, prev };
}, signal, onNote);

function useRead<T>(key: string, load: Load<T>, turn: number, enabled = true): T | null | undefined {
  const [got, put] = useKept<Got<T>>(key);
  useScreenEffect(() => {
    if (!enabled) return undefined;
    const ctrl = new AbortController();
    void readRereadingStale((onNote) => load(ctrl.signal, onNote), put, ctrl.signal);
    return () => ctrl.abort();
  }, [put, load, turn, enabled]);
  return got && got.value;
}

const loadToday: Load<NonNullable<UsageData['today']>> = async (signal, onNote) => {
  const value = await fetchUsageToday(signal, null, onNote);
  return value && { value };
};
const loadModels: Load<NonNullable<UsageData['models']>> = async (signal, onNote) => {
  const rows = await fetchModelUsage({ from: midnight(), to: Date.now() }, signal, onNote);
  return rows && { value: modelShares(rows) };
};

/** tool 을 주면 그 도구의 실패만 30일치 읽는다. */
export function useUsageData(failedOnly: boolean, tool: string | null = null): [data: UsageData, retry: () => void] {
  const [turn, setTurn] = useState(0);
  const retry = useCallback(() => setTurn((n) => n + 1), []);
  useScreenEffect(() => {
    window.addEventListener('focus', retry);
    return () => window.removeEventListener('focus', retry);
  }, [retry]);

  const day = midnight();
  const week = useLastWeek();
  const calls = useRead(viewKey('usage-calls', day), loadCalls, turn);
  const failed = useRead(viewKey('usage-calls-failed', day), loadFailed, turn, failedOnly && tool === null);
  const ofTool = useRead(viewKey('usage-calls-tool', tool ?? ''), useMemo(() => loadFailedOf(tool), [tool]), turn, tool !== null);
  const [weekUsage, retryWeek] = useWeekUsage(week);
  return [{
    today: useRead(viewKey('usage-screen-today', day), loadToday, turn),
    asks: useRead(viewKey('usage-asks', day), loadAsks, turn),
    models: useRead(viewKey('usage-models', day), loadModels, turn),
    talks: rowsOf(useRead(viewKey('usage-talks'), loadTalks, turn)),
    week: weekUsage,
    blocked: useRead(viewKey('usage-blocked', week.from), loadBlocked, turn),
    limits: useRead(viewKey('usage-limits'), loadLimits, turn),
    // 실패만 읽는 동안에는 보던 줄을 둔다. 오늘 실패가 없으면 빈 목록 대신 모두를 둔다.
    calls: failedOnly && failed && (failed.failed > 0 || !calls) ? failed : calls,
    failedUnread: failedOnly && failed === null,
    ofTool: tool === null ? undefined : { tool, calls: ofTool },
  }, () => { retry(); retryWeek(); }];
}

const rowsOf = <T,>(got: { rows: T } | null | undefined): T | null | undefined => got && got.rows;
