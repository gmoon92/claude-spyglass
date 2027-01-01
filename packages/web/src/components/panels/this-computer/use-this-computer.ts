/**
 * components/panels/this-computer/use-this-computer.ts — 이 컴퓨터의 값을 읽는다. 앞에 있으면 10초, 다른 앱을 쓰는 중이면 30초마다
 *
 * 패널이나 크게 연 판이 보이는 동안에만 읽는다. 서버에는 타이머가 없어 여기서 멈추면 재는 것도 멈춘다.
 * 창이 가려지거나 마지막 화면이 닫히면 읽던 것을 끊는다. 패널과 판이 함께 떠 있어도 한 번만 읽는다.
 * 닫혀도 값은 남긴다. 곧 돌아왔을 때 빈 데서 시작하면 아래의 패널이 밀린다.
 */
import { useEffect } from 'react';
import type { ThisComputer } from '@spyglass/types';
import { create } from 'zustand';
import { useBeforePaint } from '../../../hooks/use-before-paint';
import { useScreen } from '../../../lib/screen-visible';

const everyMs = (): number => (document.hasFocus() ? 10_000 : 30_000);
const TIMEOUT_MS = 10_000;
/** 못 읽거나 닫혀 있어도 이만큼은 앞의 값을 둔다. 더 지나면 지금의 값이 아니다. */
const KEEP_MS = 45_000;

interface ComputerState { value: ThisComputer | null; failed: boolean }
const useComputerStore = create<ComputerState>()(() => ({ value: null, failed: false }));

const kept = (value: ThisComputer | null): ThisComputer | null => (value && Date.now() - value.asOf < KEEP_MS ? value : null);

let watchers = 0;
let asking: AbortController | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

async function read(): Promise<void> {
  timer = undefined;
  const mine = new AbortController();
  asking = mine;
  let value: ThisComputer | null = null;
  try {
    const res = await fetch('/api/this-computer', { signal: AbortSignal.any([mine.signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (res.ok) value = ((await res.json()) as { data?: ThisComputer }).data ?? null;
  } catch { /* 아래에서 못 읽은 것으로 적는다 */ }
  if (mine.signal.aborted) return;
  useComputerStore.setState((was) => (value
    ? { value, failed: false }
    : { value: kept(was.value), failed: true }));
  timer = setTimeout(() => void read(), everyMs());
}

function stop(): void {
  clearTimeout(timer);
  timer = undefined;
  asking?.abort();
  asking = null;
}

/** 창으로 돌아오면 바로 읽는다. 읽는 중이면 그 답을 기다린다. */
function back(): void {
  if (!timer) return;
  stop();
  follow();
}

/** 보는 화면이 있고 창이 보일 때만 돈다. */
function follow(): void {
  const wanted = watchers > 0 && document.visibilityState === 'visible';
  if (wanted && !asking) void read();
  if (!wanted) stop();
}

function watch(): () => void {
  watchers += 1;
  if (watchers === 1) { document.addEventListener('visibilitychange', follow); window.addEventListener('focus', back); }
  follow();
  return () => {
    watchers -= 1;
    if (watchers > 0) return;
    document.removeEventListener('visibilitychange', follow);
    window.removeEventListener('focus', back);
    stop();
  };
}

/** 다시 열 때 오래된 값과 못 읽었다는 말을 지운다. 이미 보는 화면이 있으면 그대로 둔다. */
function reopen(): void {
  if (watchers > 0) return;
  const was = useComputerStore.getState();
  const value = kept(was.value);
  if (value !== was.value || was.failed) useComputerStore.setState({ value, failed: false });
}

/** 기다리지 않고 바로 다시 읽는다. */
function again(): void {
  stop();
  useComputerStore.setState({ failed: false });
  follow();
}

export function useThisComputer(): ComputerState & { again: () => void } {
  const { visible } = useScreen();
  // 그리기 전에 지워야 옛 값이 한 번 비치지 않는다.
  useBeforePaint(() => { if (visible) reopen(); }, [visible]);
  useEffect(() => (visible ? watch() : undefined), [visible]);
  return { ...useComputerStore(), again };
}
