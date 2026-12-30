/**
 * features/weekly/weekly-data.ts — 주간 요약이 읽는 것
 *
 *  - 한 주: types/week lastWeekOf(월요일 자정 ~ 일요일 끝). 창을 켜 둔 채 월요일이 지나면 창에 돌아올 때 새 주로 바뀐다.
 *  - 쓴 양: GET /api/usage/week · 막힌 곳: GET /api/friction/week · 문서: 문서 건강(useDocsHealth)을 그 주로 읽는다.
 *  - 「이번 주에 봤음」: 이 브라우저(localStorage)에 본 주의 월요일을 적는다. 앱과 브라우저는 따로 센다.
 *
 * 호출 흐름: WeeklyView · WeeklyBand → 여기 → 서버
 */
import { useCallback, useState } from 'react';
import { lastWeekOf, type LastWeek } from '../../../../types/src/week';
import type { DocHealthRow, DocsHealth } from '../../lib/docs-health-api';
import { noteAnswer, noteBusy, readRereadingStale, type OnNote } from '../../lib/reread-stale';
import { useScreenEffect } from '../../lib/screen-visible';
import type { UsageDay } from '../../lib/usage-insights-api';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { parseBlockedRows, type BlockedRun } from '../meta-docs/blocked-runs';

/** 디스크가 바쁘면 막힌 곳 조회가 몇 초 걸린다. */
const TIMEOUT_MS = 20_000;
/** 문서 목록 하나에 보이는 수 — weekly.css .weekly-doc-list 높이와 같다. */
export const WEEKLY_DOC_ROWS = 5;

export interface WeekUsage {
  weight: number;
  cacheReadTokens: number;
  /** 그 전주를 처음부터 기록하지 않았으면 null. */
  prevWeight: number | null;
  days: UsageDay[];
  projects: Array<{ name: string; aliasNo: number | null; weight: number }>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown): number => (isNum(v) ? v : 0);
const rowsOf = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

export function parseWeekUsage(raw: unknown): WeekUsage | null {
  if (!isObj(raw) || !isNum(raw.weight) || !Array.isArray(raw.days)) return null;
  return {
    weight: raw.weight,
    cacheReadTokens: num(raw.cache_read_tokens),
    prevWeight: isNum(raw.prev_weight) ? raw.prev_weight : null,
    days: rowsOf(raw.days).map((d) => ({ dayStart: num(d.day_start), weight: num(d.weight), tokens: num(d.tokens), sessions: num(d.sessions) })),
    projects: rowsOf(raw.projects)
      .filter((p) => typeof p.project_name === 'string')
      .map((p) => ({ name: p.project_name as string, aliasNo: isNum(p.project_alias_no) ? p.project_alias_no : null, weight: num(p.weight) })),
  };
}

export function parseWeekBlocked(raw: unknown): BlockedRun[] | null {
  return isObj(raw) && Array.isArray(raw.runs) ? parseBlockedRows(raw.runs) : null;
}

async function read<T>(path: string, parse: (raw: unknown) => T | null, signal: AbortSignal, onNote?: OnNote): Promise<T | null> {
  try {
    const res = await fetch(path, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) {
      await noteBusy(res, onNote);
      return null;
    }
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    noteAnswer(json, onNote);
    return json.success ? parse(json.data) : null;
  } catch {
    return null;
  }
}

export const fetchWeekUsage = (signal: AbortSignal, onNote?: OnNote): Promise<WeekUsage | null> => read('/api/usage/week', parseWeekUsage, signal, onNote);
export const fetchWeekBlocked = (signal: AbortSignal, onNote?: OnNote): Promise<BlockedRun[] | null> => read('/api/friction/week', parseWeekBlocked, signal, onNote);

/** 첫 응답 전 undefined, 한 번도 못 받고 실패하면 null. 끝난 주라 값이 거의 바뀌지 않아, 받아 둔 값이 있으면 다시 읽지 않는다. */
function useWeekRead<T>(view: string, load: (signal: AbortSignal, onNote?: OnNote) => Promise<T | null>): [T | null | undefined, () => void] {
  const [data, put] = useKept<T>(view);
  const [attempt, setAttempt] = useState(0);
  useScreenEffect(() => {
    if (readView(view)) return undefined;
    const ctrl = new AbortController();
    void readRereadingStale((onNote) => load(ctrl.signal, onNote), put, ctrl.signal);
    return () => ctrl.abort();
  }, [view, attempt, put, load]);
  return [data, useCallback(() => setAttempt((n) => n + 1), [])];
}

export const useWeekUsage = (week: LastWeek): [WeekUsage | null | undefined, () => void] => useWeekRead(viewKey('week-usage', week.from), fetchWeekUsage);
export const useWeekBlocked = (week: LastWeek): [BlockedRun[] | null | undefined, () => void] => useWeekRead(viewKey('week-blocked', week.from), fetchWeekBlocked);

/** 지금 기준의 지난주. 화면이 다시 보일 때와 창에 돌아올 때 다시 정한다. */
export function useLastWeek(): LastWeek {
  const [week, setWeek] = useState(() => lastWeekOf(Date.now()));
  useScreenEffect(() => {
    const check = (): void => setWeek((prev) => {
      const next = lastWeekOf(Date.now());
      return next.from === prev.from ? prev : next;
    });
    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return week;
}

export const missedOf = (doc: DocHealthRow): number => (doc.rate ? Math.max(0, doc.rate.denominator - doc.rate.called) : 0);

/**
 * 많이 불린 문서와 놓친 문서 — 값은 문서 건강의 행 그대로(불린 턴 turns, 놓친 턴 = 제때 불림의 분모에서 불린 것을 뺀 수).
 * 같은 문서가 저장소마다 한 행씩 있고 값이 모두 같아, 종류와 이름이 같으면 한 번만 보인다.
 */
export function weekDocs(health: DocsHealth): { called: DocHealthRow[]; missed: DocHealthRow[] } {
  const byName = new Map<string, DocHealthRow>();
  for (const d of health.overview?.docs ?? []) {
    const key = `${d.kind}|${d.name}`;
    if (!byName.has(key)) byName.set(key, d);
  }
  const docs = [...byName.values()];
  const top = (of: (d: DocHealthRow) => number): DocHealthRow[] =>
    docs.filter((d) => of(d) > 0).sort((a, b) => of(b) - of(a) || a.name.localeCompare(b.name)).slice(0, WEEKLY_DOC_ROWS);
  return { called: top((d) => d.turns), missed: top(missedOf) };
}

const SEEN_KEY = 'spyglass.weekly-seen';

export function weekSeen(week: LastWeek): boolean {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) >= week.from;
  } catch {
    return true; // 적어 둘 수 없으면 열 때마다 뜨므로 띄우지 않는다.
  }
}

export function markWeekSeen(week: LastWeek): void {
  try {
    localStorage.setItem(SEEN_KEY, String(week.from));
  } catch { /* 저장소를 쓸 수 없는 창 */ }
}
