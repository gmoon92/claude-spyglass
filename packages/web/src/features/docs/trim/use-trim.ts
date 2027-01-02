/**
 * features/docs/trim/use-trim.ts — 「다듬기」의 값과 고른 것. 그림과 패널 둘이 함께 본다.
 *
 * 앱이 쓰는 것은 「목록에서 제외」 하나뿐이다. 사용자의 파일은 건드리지 않는다.
 * 읽는 것은 화면 하나(useTrimRead)이고, 그림과 패널은 그 답을 함께 본다(useTrim). 저마다 읽으면 답이 오는 때가 달라 수가 어긋난다.
 * 호출 흐름: TrimScreen → useTrimRead → /api/trim, TrimScreen · TrimPanel → useTrim. 모양은 types/trim.ts.
 */
import { useEffect, useLayoutEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { Trim } from '@spyglass/types';
import { useLiveRead, type LiveRead } from '../../../lib/use-live-read';
import { useLocalDay } from '../../../lib/use-local-day';

const TIMEOUT_MS = 10_000;

interface TrimStore {
  /** 고른 것의 key. 아직 고르지 않았으면 null 이고, 이때는 첫 후보가 펴진다. '' 은 모두 접은 것이다. */
  pick: string | null;
  /** 다섯 너머까지 폈나. */
  all: boolean;
  /** 전과 후를 나란히 보나. */
  pair: boolean;
  /** 눌렀지만 아직 답에 없는 제외와 되돌리기. */
  put: Readonly<Record<string, boolean>>;
  /** 저장하지 못한 것의 key. */
  failed: string | null;
  moves: number;
  /** 못 셌다고 한 뒤로 아직 세지 못했나. */
  stuck: boolean;
  /** 서버의 답. 누른 것은 얹지 않았다. */
  read: LiveRead<Trim>;
}

const UNREAD: LiveRead<Trim> = { value: null, waiting: true, failed: false, again: () => undefined };
const START: TrimStore = { pick: null, all: false, pair: false, put: {}, failed: null, moves: 0, stuck: false, read: UNREAD };
export const useTrimStore = create<TrimStore>()(() => START);
export const resetTrim = (): void => useTrimStore.setState(START);

export const pickTrim = (key: string): void => useTrimStore.setState({ pick: key });

const without = (put: TrimStore['put'], keys: readonly string[]): TrimStore['put'] => Object.fromEntries(Object.entries(put).filter(([key]) => !keys.includes(key)));

/** 누른 것을 먼저 옮겨 보인다. 저장하지 못하면 제자리로 돌리고, 접혀서 말이 안 보이지 않게 다시 편다. */
export async function leaveOut(key: string, on: boolean): Promise<void> {
  useTrimStore.setState(({ put, pick }) => ({ put: { ...put, [key]: on }, pick: on && pick === key ? null : pick, failed: null }));
  const ok = await fetch('/api/trim/excluded', {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, on }),
  }).then((res) => res.ok, () => false);
  useTrimStore.setState(({ put, pick, moves }) => (ok ? { moves: moves + 1 } : { put: without(put, [key]), failed: key, pick: on ? key : pick }));
}

/** 아직 답에 없는 제외와 되돌리기를 얹는다. 차례는 서버의 것이라 되돌린 것은 다시 읽을 때까지 맨 뒤에 선다. */
export function withPut(trim: Trim, put: TrimStore['put']): Trim {
  const back = trim.excluded.filter((i) => put[i.key] === false);
  const out = trim.items.filter((i) => put[i.key] === true);
  if (back.length + out.length === 0) return trim;
  return { ...trim, items: [...trim.items.filter((i) => !out.includes(i)), ...back], excluded: [...out, ...trim.excluded.filter((i) => !back.includes(i))] };
}

/** 문서를 다시 세게 한다. LiveRead.again 과 달리 받은 값을 비우지 않아 나머지 후보와 나무가 그대로 있다. */
export const recount = (): void => useTrimStore.setState(({ moves }) => ({ moves: moves + 1, stuck: false }));

/** 화면만 부른다. */
export function useTrimRead(): void {
  const day = useLocalDay();
  const moves = useTrimStore((s) => s.moves);
  const put = useTrimStore((s) => s.put);
  const { value, waiting, failed, again } = useLiveRead<Trim>('/api/trim', true, `${day} ${moves}`);
  // 그려지기 전에 적어 머리와 패널이 한 번에 바뀐다.
  useLayoutEffect(() => { useTrimStore.setState(({ stuck }) => ({ read: { value, waiting, failed, again }, stuck: value?.gap === 'failed' || (stuck && value?.waiting === true) })); }, [value, waiting, failed, again]);
  useLayoutEffect(() => () => useTrimStore.setState({ read: UNREAD }), []);
  // 답이 따라왔으면 얹은 것을 걷는다. 남기면 다른 창에서 바꾼 것을 덮는다.
  useEffect(() => {
    if (!value) return;
    const done = [...value.excluded.filter((i) => put[i.key] === true), ...value.items.filter((i) => put[i.key] === false)].map((i) => i.key);
    if (done.length > 0) useTrimStore.setState({ put: without(put, done) });
  }, [value, put]);
}

/** 새 기록이 오면 서버가 또 센다. 그때마다 세는 중으로 바꾸면 못 셌다는 말이 깜빡인다. 사람이 [다시 시도]를 누른 때만 세는 중을 보인다. */
export const keepGap = (trim: Trim, stuck: boolean): Trim => (stuck && trim.waiting ? { ...trim, waiting: false, gap: 'failed' } : trim);

export function useTrim(): LiveRead<Trim> {
  const read = useTrimStore((s) => s.read);
  const put = useTrimStore((s) => s.put);
  const stuck = useTrimStore((s) => s.stuck);
  return useMemo(() => ({ ...read, value: read.value && keepGap(withPut(read.value, put), stuck) }), [read, put, stuck]);
}
