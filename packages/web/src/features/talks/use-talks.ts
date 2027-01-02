/**
 * features/talks/use-talks.ts — 대화 장면이 읽는 것
 *
 * 마지막 답을 먼저 주고 새 답이 오면 바꾼다(stores/view-store). 값: 아직 모르면 undefined, 한 번도 못 읽었으면 null.
 * 새 기록이나 대화의 시작과 끝이 오면 lib/live-pace 의 간격으로 다시 읽는다. 허락 창과 조용해진 대화는 새 기록 없이도
 * 생기므로 가끔 더 읽는다.
 *
 * 호출 흐름: TalksScreen → useTalks(묶음마다) · useFolds · useTalk(목록에 없는 대화) · useFound(찾는 말),
 *   TalkRows → useMinis, TalkBody · TalkTurnView → useTalkLive · useRead.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FindKind, FindResponse, Talk, TalkFolds, TalkGroup, TalkMinis, TalkSort } from '@spyglass/types';
import { useLivePace, type LivePace } from '../../lib/live-pace';
import { readRereadingStale } from '../../lib/reread-stale';
import { useScreen, useScreenEffect } from '../../lib/screen-visible';
import { useSSEStore } from '../../stores/sse-store';
import { readView, useKept, viewKey } from '../../stores/view-store';
import { readFind, readFolds, readMinis, readTalk, readTalks, type Read } from './talks-api';
import { addOlder, mergeTalks, type TalkList } from './talks-rows';
import { FIND_KINDS } from './talks-words';

/** 창 하나에 들어오는 만큼. */
const FIRST_ROWS = 10;
const MORE_ROWS = 20;
/** 서버가 한 번에 주는 가장 많은 줄. */
const MAX_TALKS = 100;
const MAX_FOUND = 200;
const EVERY_MS = 15_000;

/** view 가 null 이면 읽지 않는다. again 이 바뀌면 다시 읽는다. */
export function useRead<V>(view: string | null, read: Read<V>, again: unknown = 0, begin?: LivePace['begin']): V | null | undefined {
  const [value, put] = useKept<V>(view ?? '');
  const latest = useRef(read);
  latest.current = read;
  useScreenEffect(() => {
    if (view === null) return undefined;
    const ctrl = new AbortController();
    void readRereadingStale((onNote) => latest.current(ctrl.signal, onNote), put, ctrl.signal, begin?.(ctrl.signal));
    return () => ctrl.abort();
  }, [view, again]);
  return view === null ? undefined : value;
}

/** 그 대화에 새 기록이 오면 again 이 바뀐다. */
export function useTalkLive(id: string): { again: string; begin: LivePace['begin']; retry: () => void } {
  const newest = useSSEStore((s) => String(s.feed.find((r) => r.session_id === id)?.id ?? ''));
  const resyncs = useSSEStore((s) => s.resyncs);
  const { tick, begin } = useLivePace(newest, id);
  const [asked, setAsked] = useState(0);
  return { again: `${asked}|${tick}|${resyncs}`, begin, retry: useCallback(() => setAsked((n) => n + 1), []) };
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
  /** 읽는 중이거나 접혀 있으면 undefined, 읽지 못했으면 null. */
  rows: readonly Talk[] | null | undefined;
  /** rows 가 선 차례. 정렬을 바꾼 답이 오기 전에는 앞의 것이다. */
  order: TalkSort;
  more: (() => void) | undefined;
  /** 지난 기록을 아직 담는 중인가. */
  filling: boolean;
  /** 다시 읽을 때마다 바뀐다. */
  again: string;
  /** 줄을 다시 세운 것이 이 화면을 몇 번째 열었을 때인가. */
  stood: number;
  retry: () => void;
}

/** 한 묶음의 대화. project 가 null 이 아니면 그 프로젝트의 대화만 읽는다. */
export function useTalks(group: TalkGroup, project: string | null, reading: boolean, sort: TalkSort = 'recent'): TalksFeed {
  const head = useSSEStore((s) => (s.feed[0] as { id?: unknown } | undefined)?.id);
  const moves = useSSEStore((s) => s.sessionMoves);
  const resyncs = useSSEStore((s) => s.resyncs);
  const { visit } = useScreen();
  const { tick, begin } = useLivePace(`${String(head ?? '')}|${moves}`);
  const [asked, setAsked] = useState(0);
  const view = viewKey('talks', group, project, sort);
  const [list, put] = useKept<TalkList>(view);
  // 정렬을 바꾼 답이 올 때까지 보던 차례를 그대로 둔다.
  const last = sort === 'full' ? 'recent' : 'full';
  const [other] = useKept<TalkList>(viewKey('talks', group, project, last));
  const loadMore = useMore();
  const retry = useCallback(() => setAsked((n) => n + 1), []);

  // 화면을 다시 열거나 프로젝트나 정렬을 바꾸면 다시 세운다.
  const opening = `${visit}|${view}`;
  const opened = useRef('');
  const [stood, setStood] = useState(0);
  useScreenEffect(() => {
    if (!reading) return undefined;
    const ctrl = new AbortController();
    const kept = (): TalkList | undefined => readView(view)?.value as TalkList | undefined;
    const limit = Math.min(Math.max(FIRST_ROWS, kept()?.rows.length ?? 0), MAX_TALKS);
    void readRereadingStale((onNote) => readTalks(group, sort, limit, project)(ctrl.signal, onNote), (data) => {
      put(data && mergeTalks(kept(), data, opened.current !== opening, sort));
      if (data) { opened.current = opening; setStood(visit); }
    }, ctrl.signal, begin(ctrl.signal));
    return () => ctrl.abort();
  }, [asked, begin, opening, reading, resyncs, tick]);

  useScreenEffect(() => {
    if (!reading) return undefined;
    const look = (): void => { if (!document.hidden) retry(); };
    const timer = setInterval(look, EVERY_MS);
    window.addEventListener('focus', look);
    return () => { clearInterval(timer); window.removeEventListener('focus', look); };
  }, [reading, retry]);

  return {
    rows: list === undefined ? other?.rows : list && list.rows,
    order: list === undefined && other ? last : sort,
    more: list?.next ? () => loadMore(async () => {
      const older = await readTalks(group, sort, MORE_ROWS, project, list.next!)(new AbortController().signal);
      const now = readView(view)?.value as TalkList | undefined;
      if (older && now) put(addOlder(now, older));
    }) : undefined,
    filling: list?.filling === true,
    again: `${asked}|${tick}`,
    stood,
    retry,
  };
}

/** 접은 두 묶음의 수. 모르면 그 줄을 보이지 않는다. */
export function useFolds(project: string | null, reading: boolean): TalkFolds | null {
  const { visit } = useScreen();
  return useRead(reading ? viewKey('talk-folds', project) : null, readFolds(project), visit) ?? null;
}

/** 목록에 없는 대화 하나. id 가 null 이면 읽지 않는다. 기록에 없으면 gone, 읽지 못했으면 down. */
export function useTalk(id: string | null, again: string): { talk: Talk | null; absent: 'gone' | 'down' | null } {
  const got = useRead(id === null ? null : viewKey('talk', id), readTalk(id ?? ''), again);
  return { talk: got?.talk ?? null, absent: id === null || got === undefined ? null : got === null ? 'down' : got.talk === null ? 'gone' : null };
}

export interface FoundFeed {
  found: FindResponse | null | undefined;
  /** found 의 종류. */
  kind: FindKind;
  more: (() => void) | undefined;
  retry: () => void;
}

/**
 * 찾은 것. 새 말을 찾는 동안에는 앞의 말로 찾은 것을 준다. q 가 비면 찾지 않는다. hold 면 비어도 앞에 찾은 것을 준다.
 * kind 가 null 이면 내 말부터 보고, 내 말에 없으면 있는 종류로 옮긴다.
 */
export function useFound(q: string, kind: FindKind | null, project: string | null, hold: boolean): FoundFeed {
  const [asked, setAsked] = useState(0);
  const read = (one: FindKind | null): { view: string | null; read: Read<FindResponse> } => {
    const view = q === '' || one === null ? null : viewKey('find', q, one, project);
    const kept = view === null ? undefined : (readView(view)?.value as FindResponse | undefined);
    return { view, read: readFind(q, one ?? 'mine', Math.min(Math.max(FIRST_ROWS, kept?.rows.length ?? 0), MAX_FOUND), project) };
  };
  const first = read(kind ?? 'mine');
  const mine = useRead(first.view, first.read, asked);
  const other = kind === null && mine?.kinds.mine === 0 ? FIND_KINDS.find((k) => mine.kinds[k] > 0) ?? null : null;
  const second = read(other);
  const turned = useRead(second.view, second.read, asked);

  const shown = other ?? kind ?? 'mine';
  const view = other === null ? first.view : second.view;
  const value = other === null ? mine : turned;
  const loadMore = useMore();
  const last = useRef<Pick<FoundFeed, 'found' | 'kind'>>({ found: undefined, kind: 'mine' });
  if (q === '' && !hold) last.current = { found: undefined, kind: 'mine' };
  else if (value !== undefined) last.current = { found: value, kind: shown };
  const [, put] = useKept<FindResponse>(view ?? '');
  return {
    ...last.current,
    more: view !== null && value?.next ? () => loadMore(async () => {
      const older = await readFind(q, shown, MORE_ROWS, project, value.next!)(new AbortController().signal);
      if (older) put({ ...value, rows: [...value.rows, ...older.rows], next: older.next });
    }) : undefined,
    retry: useCallback(() => setAsked((n) => n + 1), []),
  };
}

const MINIS = viewKey('talk-minis');

/** 이 대화들의 작은 그림. 한 번 받은 것은 새 답이 올 때까지 그대로 있고, 목록과 묶음이 함께 쓴다. */
export function useMinis(ids: readonly string[]): TalkMinis['talks'] {
  const [all] = useKept<TalkMinis['talks']>(MINIS);
  const head = useSSEStore((s) => String((s.feed[0] as { id?: unknown } | undefined)?.id ?? ''));
  const { tick, begin } = useLivePace(head);
  const wanted = ids.join(',');
  const got = useRead(wanted === '' ? null : viewKey('talk-mini', wanted), readMinis(wanted), tick, begin);
  const [, put] = useKept<TalkMinis['talks']>(MINIS);
  useEffect(() => { if (got) put({ ...(readView(MINIS)?.value as TalkMinis['talks'] | undefined), ...got.talks }); }, [got, put]);
  return all ?? {};
}
