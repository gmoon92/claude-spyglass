/**
 * menubar/menubar-data.ts — 작은 창이 읽는 값: 지금, 오늘의 그림, 오늘 쓴 양, 상태(기록과 한도), 컨텍스트가 거의 찬 대화.
 *
 * 떠 있는 동안만 산다. 새 기록을 알리는 줄(SSE)은 잇지 않고 15초마다 모두 다시 읽는다.
 */
import { useEffect, useMemo } from 'react';
import type { ContextBasis, DayPicture, NowResponse } from '@spyglass/types';
import { useSessionsContext } from '../features/browse/use-sessions-context';
import { FIVE_HOURS_MS, gonePercent } from '../lib/limit-time';
import { findStatusItem, parseStatus, type StatusPayload } from '../lib/status-api';
import { parseUsageToday, type UsageToday } from '../lib/usage-insights-api';
import { useLiveRead } from '../lib/use-live-read';
import { useSSEStore } from '../stores/sse-store';

const EVERY_MS = 15_000;
/** 이보다 오래된 관측이면 그 뒤로 더 찼을 수 있다. */
const STALE_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;

/** /api/sessions/active 의 한 줄. 30분 안에 움직인 대화다. */
interface ActiveTalk { id: string; project_name: string | null; project_alias_no: number | null; started_at: number }

export interface FullTalk {
  sessionId: string;
  /** 내가 처음 한 말. 모르면 null 이고 그때는 project 를 쓴다. */
  name: string | null;
  project: string | null;
  projectAliasNo: number | null;
  /** 찬 만큼(%). */
  used: number;
  basis: ContextBasis | null;
}

export interface MenuBarData {
  now: NowResponse | null;
  day: DayPicture | null;
  today: UsageToday | null;
  status: StatusPayload | null;
  /** 컨텍스트가 거의 찬 대화, 많이 찬 것부터. */
  full: FullTalk[];
  /** 대화가 시작한 때. 앞 글이 같은 이름을 가른다. */
  started: Map<string, number | null>;
  /** 첫 답을 기다리는 것이 있나. */
  waiting: boolean;
}

export function useMenuBarData(): MenuBarData {
  const now = useLiveRead<NowResponse>('/api/now');
  const day = useLiveRead<DayPicture>('/api/picture/day?range=day');
  const today = useLiveRead<unknown>('/api/usage/today');
  const status = useLiveRead<unknown>('/api/status');
  const active = useLiveRead<ActiveTalk[]>('/api/sessions/active');
  const full = useFullTalks(active.value, now.value, day.value);
  useEffect(() => {
    // 끊겼다 이어진 것처럼 알려 모두 다시 읽게 한다. 보던 값은 답이 올 때까지 남는다.
    const timer = setInterval(() => useSSEStore.setState((s) => ({ resyncs: s.resyncs + 1 })), EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  return {
    now: now.value,
    day: day.value,
    today: useMemo(() => parseUsageToday(today.value), [today.value]),
    status: useMemo(() => parseStatus(status.value), [status.value]),
    full,
    started: useMemo(() => new Map([...Object.entries(day.value?.started ?? {}), ...(active.value ?? []).map((talk): [string, number] => [talk.id, talk.started_at])]), [active.value, day.value]),
    waiting: now.waiting || day.waiting || today.waiting || status.waiting,
  };
}

function useFullTalks(active: ActiveTalk[] | null, now: NowResponse | null, day: DayPicture | null): FullTalk[] {
  const contexts = useSessionsContext(useMemo(() => (active ?? []).map((talk) => talk.id), [active]));
  return useMemo(() => {
    const names = new Map(Object.entries(day?.names ?? {}));
    for (const talk of [...(now?.finished.rows ?? []), ...(now?.running ?? []), ...(now?.waiting ?? [])]) names.set(talk.sessionId, talk.name);
    return (active ?? []).flatMap((talk) => {
      const context = contexts[talk.id];
      // 거의 찼는지는 서버가 정한다. 알림(M05)과 같은 기준이다.
      return context?.stage !== 'critical' ? [] : [{
        sessionId: talk.id, name: names.get(talk.id) ?? null, project: talk.project_name, projectAliasNo: talk.project_alias_no, used: Math.round(context.latest_pct * 100), basis: context.basis ?? null,
      }];
    }).sort((a, b) => b.used - a.used);
  }, [active, contexts, now, day]);
}

export interface Limit {
  name: 'week' | 'five';
  /** 찬 만큼(%). */
  used: number;
  /** 지난 만큼(%). */
  elapsed: number;
  resetsAt: number;
  /** 오래된 값이라 그 뒤로 더 찼을 수 있다. */
  atLeast: boolean;
}

/** 값이 있고 아직 다시 시작하지 않은 한도. 7일이 먼저. */
export function limitsOf(status: StatusPayload | null, now: number): Limit[] {
  const detail = findStatusItem(status, 'limits')?.detail;
  const atLeast = detail?.observed_at != null && now - detail.observed_at > STALE_MS;
  return ([['week', detail?.seven_day, 7 * 24 * HOUR_MS], ['five', detail?.five_hour, FIVE_HOURS_MS]] as const).flatMap(([name, limit, length]) =>
    !limit || limit.resets_at <= now ? [] : [{
      name, used: Math.round(limit.used_percentage), elapsed: gonePercent(limit.resets_at, length, now), resetsAt: limit.resets_at, atLeast,
    }]);
}
