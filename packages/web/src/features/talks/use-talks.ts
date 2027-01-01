/**
 * features/talks/use-talks.ts — 대화 목록과 찾은 것을 읽는다
 *
 * 마지막 답을 먼저 주고 새 답이 오면 바꾼다(stores/view-store). 값: 아직 모르면 undefined, 한 번도 못 읽었으면 null.
 * 새 기록이나 대화의 시작과 끝이 오면 lib/live-pace 의 간격으로 다시 읽는다. 허락 창과 조용해진 대화는 새 기록 없이도
 * 생기므로 가끔 더 읽는다. 하다 만 일은 처음에 1초 넘게 걸려 목록이 뜬 뒤에 읽는다.
 *
 * 호출 흐름: TalksScreen → useTalks(연 대화) · useFound(찾는 말) · useRead(고른 줄의 상세).
 */
import { useCallback, useRef, useState } from 'react';
import type { FindResponse, NowLeft, Talk } from '@spyglass/types';
import { useLivePace } from '../../lib/live-pace';
import { readRereadingStale } from '../../lib/reread-stale';
import { useScreen, useScreenEffect } from '../../lib/screen-visible';
import { useSSEStore } from '../../stores/sse-store';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { fetchLeft } from '../now/now-api';
import { readFind, readTalk, readTalks, type Read } from './talks-api';
import { addOlder, mergeTalks, withOpened, type TalkList } from './talks-rows';

/** 창 하나에 들어오는 만큼. */
const FIRST_ROWS = 10;
const MORE_ROWS = 20;
/** 서버가 한 번에 주는 가장 많은 줄. */
const MAX_TALKS = 100;
const MAX_FOUND = 200;
const EVERY_MS = 15_000;
const LEFT_AFTER_MS = 1_000;

const LIST = viewKey('talks');
const LEFT = viewKey('now-left');

/** view 가 null 이면 읽지 않는다. */
export function useRead<T>(view: string | null, read: Read<T>, again: unknown = 0): T | null | undefined {
  const [value, put] = useKept<T>(view ?? '');
  const latest = useRef(read);
  latest.current = read;
  useScreenEffect(() => {
    if (view === null) return undefined;
    const ctrl = new AbortController();
    void readRereadingStale((onNote) => latest.current(ctrl.signal, onNote), put, ctrl.signal);
    return () => ctrl.abort();
  }, [view, again]);
  return view === null ? undefined : value;
}

/** 다음 쪽을 한 번에 하나만 부른다. */
function useMore(): (load: () => Promise<void>) => void {
  const busy = useRef(false);
  return useCallback((load) => {
    if (busy.current) return;
    busy.current = true;
    void load().finally(() => { busy.current = false; });
  }, []);
}

export interface TalksFeed {
  /** 읽는 중이면 undefined, 읽지 못했으면 null. */
  rows: readonly Talk[] | null | undefined;
  /** 주소의 대화가 기록에 없으면 gone, 읽지 못했으면 down. */
  absent: 'gone' | 'down' | null;
  /** 대화마다 남은 할 일. */
  left: ReadonlyMap<string, NowLeft>;
  more: (() => void) | undefined;
  /** 지난 기록을 아직 담는 중인가. */
  filling: boolean;
  retry: () => void;
}

export function useTalks(openId: string | null, reading: boolean): TalksFeed {
  const head = useSSEStore((s) => (s.feed[0] as { id?: unknown } | undefined)?.id);
  const moves = useSSEStore((s) => s.sessionMoves);
  const resyncs = useSSEStore((s) => s.resyncs);
  const { visit } = useScreen();
  const { tick, begin } = useLivePace(`${String(head ?? '')}|${moves}`);
  const [asked, setAsked] = useState(0);
  const [list, put] = useKept<TalkList>(LIST);
  const [left, putLeft] = useKept<NowLeft[]>(LEFT);
  const loadMore = useMore();
  const retry = useCallback(() => setAsked((n) => n + 1), []);

  const seenVisit = useRef(0);
  useScreenEffect(() => {
    if (!reading) return undefined;
    const ctrl = new AbortController();
    const kept = (): TalkList | undefined => readView(LIST)?.value as TalkList | undefined;
    const limit = Math.min(Math.max(FIRST_ROWS, kept()?.rows.length ?? 0), MAX_TALKS);
    void readRereadingStale((onNote) => readTalks(limit)(ctrl.signal, onNote), (data) => {
      put(data && mergeTalks(kept(), data, seenVisit.current !== visit));
      if (data) seenVisit.current = visit;
    }, ctrl.signal, begin(ctrl.signal));
    return () => ctrl.abort();
  }, [asked, begin, reading, resyncs, tick, visit]);

  useScreenEffect(() => {
    if (!reading) return undefined;
    const look = (): void => { if (!document.hidden) retry(); };
    const timer = setInterval(look, EVERY_MS);
    window.addEventListener('focus', look);
    return () => { clearInterval(timer); window.removeEventListener('focus', look); };
  }, [reading, retry]);

  useScreenEffect(() => {
    if (!reading || !list) return undefined;
    const ctrl = new AbortController();
    const timer = setTimeout(() => void readRereadingStale((onNote) => fetchLeft(ctrl.signal, onNote), putLeft, ctrl.signal), LEFT_AFTER_MS);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [reading, !list, visit]);

  const absent = reading && openId !== null && list != null && !list.rows.some((r) => r.sessionId === openId);
  const opened = useRead(absent ? viewKey('talk', openId) : null, readTalk(openId ?? ''), `${asked}|${tick}`);

  return {
    rows: list && withOpened(list.rows, opened?.talk),
    absent: !absent || opened === undefined ? null : opened === null ? 'down' : opened.talk === null ? 'gone' : null,
    left: new Map((left ?? []).filter((l) => l.kind === 'todo').map((l) => [l.sessionId, l])),
    more: list?.next ? () => loadMore(async () => {
      const older = await readTalks(MORE_ROWS, list.next!)(new AbortController().signal);
      const now = readView(LIST)?.value as TalkList | undefined;
      if (older && now) put(addOlder(now, older));
    }) : undefined,
    filling: list?.filling === true,
    retry,
  };
}

/** 찾은 것. 새 말을 찾는 동안에는 앞의 말로 찾은 것을 준다. q 가 비면 찾지 않는다. */
export function useFound(q: string): { found: FindResponse | null | undefined; more: (() => void) | undefined; retry: () => void } {
  const [asked, setAsked] = useState(0);
  const view = q === '' ? null : viewKey('find', q);
  const kept = view === null ? undefined : (readView(view)?.value as FindResponse | undefined);
  const value = useRead(view, readFind(q, Math.min(Math.max(FIRST_ROWS, kept?.rows.length ?? 0), MAX_FOUND)), asked);
  const loadMore = useMore();
  const last = useRef<FindResponse | null | undefined>(undefined);
  if (q === '') last.current = undefined;
  else if (value !== undefined) last.current = value;
  const [, put] = useKept<FindResponse>(view ?? '');
  return {
    found: last.current,
    more: view !== null && value?.next ? () => loadMore(async () => {
      const older = await readFind(q, MORE_ROWS, value.next!)(new AbortController().signal);
      if (older) put({ ...value, rows: [...value.rows, ...older.rows], next: older.next });
    }) : undefined,
    retry: useCallback(() => setAsked((n) => n + 1), []),
  };
}
