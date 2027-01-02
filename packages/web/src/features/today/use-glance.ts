/**
 * features/today/use-glance.ts — 「오늘」의 한눈이 읽는 값을 모은다
 *
 * 그림의 값(/api/picture/day)과 기다리는 일(/api/now)은 창의 뼈대가 이미 읽어 두었다. 여기서는 나머지만 읽는다.
 */
import { useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { AgainResponse, AgainRow, NowLeftResponse, NowResponse, NowWaiting, TalkMinis } from '@spyglass/types';
import { useFrameStore } from '../../components/frame/frame-store';
import { useLiveRead } from '../../lib/use-live-read';
import { parseUsageToday } from '../../lib/usage-insights-api';
import { foldRows, notAway, type FoldRow } from '../now/now-rows';
import { useNowStore } from '../now/now-store';
import { sumOf, type Sum } from './sums';
import type { Away } from './use-away';

const CARDS = 3;
const NO_LEFT: NowLeftResponse['rows'] = [];

export interface Glance {
  /** 아직 모르면 null. */
  sum: Sum | null;
  failed: boolean;
  /** 나를 기다리는 일, 오래된 것부터. */
  asks: NowWaiting[];
  cards: FoldRow[];
  minis: TalkMinis['talks'] | null;
  /** 가장 잦은 반복되는 문제 가운데 아직 손보지 않은 것. */
  again: AgainRow | null;
  came: { answered: number; workers: number } | null;
  /** 아직 답이 오지 않은 것. 읽지 못한 것도 답이다. */
  unsure: { again: boolean; cards: boolean };
  /** 반복되는 문제와 카드의 답이 다 왔나. */
  sized: boolean;
  retry: () => void;
}

export function useGlance(away: Away | null): Glance {
  const project = useFrameStore((s) => s.project);
  const day = useFrameStore((s) => s.day);
  const range = useFrameStore((s) => s.range);
  const { pathname } = useLocation();
  const { data: now, away: put, refresh } = useNowStore();

  // 그림을 누르거나 기간을 바꾸면 그림과 함께 다시 읽는다. 큰 수와 그림이 같은 때의 값이어야 한다.
  const today = useLiveRead<unknown>(`/api/usage/today${project === null ? '' : `?${new URLSearchParams({ project })}`}`, true, `${range} ${pathname}`);
  const walls = useLiveRead<AgainResponse>('/api/again');
  // 비웠다 온 날에만 마지막으로 본 때부터 다시 읽는다. 뼈대가 읽는 것은 하루 치다.
  const missed = useLiveRead<NowResponse>(away ? `/api/now?since=${away.since}` : null, true);
  const left = useLiveRead<NowLeftResponse>(away ? '/api/now/left' : null);

  const seen = away ? missed.value : now;
  const cards = useMemo(() => (seen
    ? foldRows(seen, left.value?.rows ?? NO_LEFT, put).filter((c) => project === null || c.project === project).slice(0, CARDS)
    : []), [seen, left.value, put, project]);
  const ids = cards.map((c) => c.sessionId).join(',');
  const minis = useLiveRead<TalkMinis>(ids ? `/api/picture/talk-mini?${new URLSearchParams({ ids })}` : null, true);

  const usage = useMemo(() => (today.value ? parseUsageToday(today.value) : null), [today.value]);
  const fresh = useMemo(() => (day.value && usage ? sumOf(day.value, usage) : null), [day.value, usage]);
  // 프로젝트를 바꾸면 수와 그림의 답이 따로 온다. 그림이 앞 프로젝트의 것인 동안에는 수도 앞의 것을 두어 한 장에 함께 바뀐다.
  const ours = day.project === project;
  const last = useRef<Sum | null>(null);
  if (ours) last.current = fresh;
  const sum = last.current;
  const asks = useMemo(() => (now?.waiting ?? []).filter(notAway(put)).sort((a, b) => a.at - b.at), [now, put]);
  const unsure = { again: walls.waiting, cards: away ? missed.waiting || left.waiting : now === null };
  return {
    sum, asks, cards, minis: minis.waiting ? null : minis.value?.talks ?? {},
    failed: day.failed || today.failed,
    again: walls.value?.rows.find((r) => r.door_at === null && (r.kind === 'stuck' || r.name !== null)) ?? null,
    came: seen && away ? { answered: seen.finished.rows.length + seen.finished.more, workers: seen.finished.workers } : null,
    unsure,
    sized: !unsure.again && !unsure.cards && !minis.waiting,
    retry: () => { refresh(); day.again(); today.again(); },
  };
}
