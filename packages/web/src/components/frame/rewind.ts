/**
 * components/frame/rewind.ts — 하루 되감기. 「지금」 표를 끌면 그림, 큰 값, 많이 쓴 대화, 아래 한 줄이 함께 그 시각으로 간다
 *
 * 처음 잡을 때 하루치를 한 번 받고, 끄는 동안에는 묻지 않고 여기서 자른다. 되감은 동안 새 기록이 와도 그림은 받은 때의 것이고,
 * 왔다는 것만 알린다. 5분 칸으로 자르므로 쓴 양은 늘 그때까지의 호출을 더한 것이다.
 *
 * 호출 흐름: Picture 의 손잡이 → rewindTo → useShownDay, useRewindStore(shown, sum, ask)
 */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { DayHour, DayHours, DayPicture, DayRewindAnswer, RewindAsk } from '@spyglass/types';
import { prefersReducedMotion } from '../../lib/reduced-motion';
import { useScreenEffect, useWhenHidden } from '../../lib/screen-visible';
import type { Rewind } from '../picture/Grip';
import { useFrameStore } from './frame-store';
import { sharesOf, sharesThen, type Share } from './shares';

const PATH = '/api/picture/rewind';
const HOUR_MS = 3_600_000;
/** 받은 지 이보다 오래된 하루치는 새로 잡을 때 다시 받는다. */
const OLD_MS = 60_000;
const PLAY_MS = 8_000;
const BACK_MS = 600;
/** 「동작 줄이기」에서는 한 시간씩 건너뛴다. */
const HOP_MS = 340;
/** 평소 그 시각까지가 평소 하루의 이만큼이 안 되면 몇 배를 말하지 않는다. features/today/sums.ts 와 같다. */
const QUIET_SHARE = .05;

export interface RewindSum {
  /** 그날 자정부터 그 시각까지. */
  used: number;
  /** 평소 그 시각까지. 모르면 null. */
  usual: number | null;
  ratio: number | null;
  asks: number;
  /** 어제로 되감았나. */
  yesterday: boolean;
}

interface RewindState {
  /** 되감은 시각. null 이면 지금이다. */
  until: number | null;
  /** 그 시각의 그림. */
  shown: DayHours | null;
  sum: RewindSum | null;
  /** 그 무렵의 내 부탁. */
  ask: RewindAsk | null;
  /** 그림의 테마가 손잡이를 세울 자리를 아나. */
  can: boolean;
  playing: boolean;
}

export const REWIND_START: RewindState = { until: null, shown: null, sum: null, ask: null, can: false, playing: false };
export const useRewindStore = create<RewindState>()(() => REWIND_START);

// ── 자르기(순수) ─────────────────────────────────────────────────────

const midnightOf = (at: number): number => new Date(at).setHours(0, 0, 0, 0);
const layersIn = (row: DayHour): number => Object.entries(row).reduce((n, [key, used]) => (key === 'hour_ts' ? n : n + used), 0);

export function cutDay({ day, steps, step_ms }: DayRewindAnswer, until: number): DayHours {
  const hour = Math.floor(until / HOUR_MS) * HOUR_MS;
  const part = { hour_ts: hour, rest: 0 } as DayHour;
  for (const { at, ...used } of steps) {
    if (at < hour || at + step_ms > until) continue;
    for (const [key, n] of Object.entries(used)) part[key] = (part[key] ?? 0) + n;
  }
  const { live: _, done = [], stuck = [] } = day.alive ?? {};
  return {
    ...day,
    hours: [...day.hours.filter((h) => h.hour_ts < hour), ...(layersIn(part) > 0 ? [part] : [])],
    marks: day.marks.filter((m) => m.kind !== 'running' && m.at <= until),
    ...(day.alive && { alive: { live: [], done: done.filter((d) => d.at <= until), stuck } }),
  };
}

export function sumUntil({ steps, step_ms, usual, asks, day }: DayRewindAnswer, until: number): RewindSum {
  const from = midnightOf(until);
  const used = steps.reduce((n, { at, ...layers }) => (at >= from && at + step_ms <= until ? n + Object.values(layers).reduce((a, b) => a + b, 0) : n), 0);
  const yesterday = from < midnightOf(day.to);
  const typical = usual[yesterday ? 'yesterday' : 'today'];
  const whole = typical?.at(-1) ?? 0;
  const sofar = typical && (typical[Math.floor((until - from) / step_ms)] ?? whole);
  return {
    used, usual: sofar, ratio: sofar !== null && sofar > 0 && sofar >= whole * QUIET_SHARE ? used / sofar : null,
    asks: asks.filter((a) => a.at >= from && a.at <= until).length, yesterday,
  };
}

/** 그날 그때까지의 마지막 부탁. */
export const askUntil = ({ asks }: DayRewindAnswer, until: number): RewindAsk | null => asks.findLast((a) => a.at <= until && a.at >= midnightOf(until)) ?? null;

// ── 받기와 옮기기 ────────────────────────────────────────────────────

/** still = 서버가 아직 세는 중에 준 것. 다음에 잡을 때 다시 받는다. */
let got: { project: string | null; answer: DayRewindAnswer; still: boolean } | null = null;
let reading: Promise<void> | null = null;
let timer = 0;

/** 하루치를 받아 둔다. 손잡이에 올릴 때 부르면 끌기 시작할 때 이미 와 있다. */
export function readyRewind(): Promise<void> {
  const { project } = useFrameStore.getState();
  if (useRewindStore.getState().until !== null || (got?.project === project && !got.still && Date.now() - got.answer.day.to < OLD_MS)) return Promise.resolve();
  reading ??= fetch(project === null ? PATH : `${PATH}?${new URLSearchParams({ project })}`)
    .then(async (res) => (res.ok ? (await res.json()) as { data?: DayRewindAnswer; status?: string } : undefined))
    .then((body) => { if (body?.data && useFrameStore.getState().project === project) got = { project, answer: body.data, still: body.status === 'stale' }; }, () => undefined)
    .finally(() => { reading = null; });
  return reading;
}

function put(at: number): void {
  if (!got) return;
  const { answer } = got;
  const { from, to } = answer.day;
  const until = Math.max(from + answer.step_ms, Math.round(at / answer.step_ms) * answer.step_ms);
  if (until > to) { now(); return; }
  if (until === useRewindStore.getState().until) return;
  useRewindStore.setState({ until, shown: cutDay(answer, until), sum: sumUntil(answer, until), ask: askUntil(answer, until) });
}
const now = (): void => useRewindStore.setState({ until: null, shown: null, sum: null, ask: null });

export function stopRewind(): void {
  cancelAnimationFrame(timer);
  clearTimeout(timer);
  timer = 0;
  if (useRewindStore.getState().playing) useRewindStore.setState({ playing: false });
}

/** 그 시각으로. 아직 못 받았으면 받은 뒤에 간다. */
export function rewindTo(at: number): void {
  stopRewind();
  if (got && useRewindStore.getState().until !== null) put(at); else void readyRewind().then(() => put(at));
}

/** 한 시간 앞이나 뒤로. 시각이 바뀌는 곳에 선다. */
export function stepRewind(way: 1 | -1): void {
  const at = useRewindStore.getState().until ?? Date.now();
  rewindTo((way < 0 ? Math.ceil(at / HOUR_MS) - 1 : Math.floor(at / HOUR_MS) + 1) * HOUR_MS);
}

/** 가장 앞으로. */
export const rewindToFirst = (): void => rewindTo(0);

function glide(from: number, to: number, ms: number, ease: (k: number) => number, end: () => void): void {
  let start: number | null = null;
  const step = (t: number): void => {
    start ??= t;
    const k = Math.min(1, (t - start) / ms);
    if (k === 1) { timer = 0; end(); return; }
    put(from + (to - from) * ease(k));
    timer = requestAnimationFrame(step);
  };
  timer = requestAnimationFrame(step);
}

export function backToNow(): void {
  stopRewind();
  const { until } = useRewindStore.getState();
  if (until === null || !got || prefersReducedMotion()) { now(); return; }
  glide(until, got.answer.day.to, BACK_MS, (k) => 1 - (1 - k) ** 3, now);
}

/** 첫 시각부터 지금까지 지나간다. */
export async function playDay(): Promise<void> {
  stopRewind();
  await readyRewind();
  if (!got) return;
  const { from, to } = got.answer.day;
  const end = (): void => { now(); useRewindStore.setState({ playing: false }); };
  useRewindStore.setState({ playing: true });
  put(from);
  if (!prefersReducedMotion()) { glide(from, to, PLAY_MS, (k) => k, end); return; }
  const hop = (at: number): void => { if (at >= to) { end(); return; } put(at); timer = window.setTimeout(() => hop(at + HOUR_MS), HOP_MS); };
  hop(from + HOUR_MS);
}

/** 기간이나 프로젝트를 바꾸거나 화면을 떠났다. 움직임 없이 바로 지금이다. */
export function dropRewind(): void {
  stopRewind();
  got = null;
  now();
}

// ── 읽기 ─────────────────────────────────────────────────────────────

/** 그림과 「많이 쓴 대화」가 그릴 하루. 되감았으면 그때의 것이다. */
export function useShownDay(): DayPicture | null {
  const day = useFrameStore((s) => s.day.value);
  return useRewindStore((s) => s.shown) ?? day;
}

/** 지금 보이는 그림의 「사용량 상위」. 되감은 동안에는 받은 하루의 차례 그대로 몫만 바뀐다. */
export function useShownShares(): Share[] {
  const day = useFrameStore((s) => s.day.value);
  const then = useRewindStore((s) => s.shown);
  return useMemo(() => (then && got ? sharesThen(then, got.answer.day) : day ? sharesOf(day) : []), [day, then]);
}

/** 되감은 동안 새 기록이 왔나. */
export function useFresh(): boolean {
  const day = useFrameStore((s) => s.day.value);
  const back = useRewindStore((s) => s.until !== null);
  if (!back || !got || day?.range !== 'day') return false;
  const all = (d: DayHours): number => d.hours.reduce((n, h) => n + layersIn(h), 0);
  return day.to > got.answer.day.to && all(day) !== all(got.answer.day);
}

/** 「오늘」의 그림에 주는 손잡이의 일. on 이 꺼지거나 프로젝트가 바뀌면 지금으로 돌아간다. */
export function useRewind(on: boolean): Rewind | undefined {
  const until = useRewindStore((s) => s.until);
  const used = useRewindStore((s) => s.sum?.used ?? null);
  const playing = useRewindStore((s) => s.playing);
  const project = useFrameStore((s) => s.project);
  useEffect(() => () => { dropRewind(); useRewindStore.setState({ can: false }); }, [on, project]);
  useWhenHidden(dropRewind);

  const back = until !== null;
  useScreenEffect(() => {
    if (!back) return undefined;
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); backToNow(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [back]);
  // 지나가는 동안에는 아무 데나 누르면 선다. 그 누름으로 상세가 열리지는 않는다.
  useScreenEffect(() => {
    if (!playing) return undefined;
    const swallow = (e: Event): void => { e.stopPropagation(); e.preventDefault(); };
    const stop = (e: Event): void => {
      if ((e.target as Element).closest?.('[data-rewind]')) return;
      swallow(e);
      stopRewind();
      window.addEventListener('click', swallow, { capture: true, once: true });
      window.addEventListener('pointerdown', () => window.removeEventListener('click', swallow, true), { capture: true, once: true });
    };
    window.addEventListener('pointerdown', stop, true);
    return () => window.removeEventListener('pointerdown', stop, true);
  }, [playing]);

  return useMemo(() => (on ? {
    until, used, ready: () => void readyRewind(), to: rewindTo, step: stepRewind, first: rewindToFirst, back: backToNow,
    can: (can) => { if (useRewindStore.getState().can !== can) useRewindStore.setState({ can }); },
  } : undefined), [on, until, used]);
}
