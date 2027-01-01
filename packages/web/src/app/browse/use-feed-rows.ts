/**
 * app/browse/use-feed-rows.ts — 최근 요청 표에 보일 행 만들기(라이브 피드 + 초기 시드, 프로젝트·종류·검색 필터).
 *
 * 책임(파생만, 요청·effect 없음):
 *  - 라이브 feed(head=최신)와 시드를 id 로 합쳐 시각순으로 세운다(같은 id 는 시드를 읽기 시작한 뒤에 온 라이브 행만 시드를 이긴다).
 *  - 프로젝트 필터가 있으면 그 프로젝트 세션 행만 — SSE 행에는 project_name 이 없어 세션 id 로 거른다(project-filter.ts).
 *  - 타임라인 입력(feedTimestamps)은 종류·검색 필터 전 행에서 만든다(feed 변경 시에만 갱신, 병목 #2).
 *  - 종류 필터(sub-type 은 data-sub-type, 그 외 data-type)와 검색 haystack 으로 표 행을 거른다(원본 feed-interactions.js).
 *
 * 의존성: features/browse/project-filter, features/dashboard/request-types, components/render/RequestRow(buildSearchHaystack).
 * 호출 흐름: BrowseLayout → useFeedRows({...}) → TimelineChart(feedTimestamps)·useFeedFreeze(filteredFeedRows).
 *   BrowseLayout 에서 동작 그대로 옮겼다(ux-clarity 4.17 P4).
 */
import { useMemo } from 'react';
import { buildSearchHaystack } from '../../components/render/RequestRow';
import type { RequestRow as RequestRowData } from '../../api/fetchers';
import { filterRowsByProject, projectSessionIds } from '../../features/browse/project-filter';
import { subTypeOf, SUB_TYPES } from '../../features/dashboard/request-types';
import { FEED_SEED_LIMIT } from './use-feed-seed';

/** RequestRow 가 받는 RowLike 최소 형태(피드 이벤트/REST 행 공용). */
export type FeedRowLike = { id?: string | null; [k: string]: unknown };

/** 필터와 다른 시드 대신 쓰는 빈 배열 — 매 렌더 새 배열을 만들지 않게(memo 보존). */
const EMPTY_ROWS: RequestRowData[] = [];

/**
 * 라이브와 시드를 합쳐 최근 것부터. 끊긴 동안의 행은 시드에만 있어, 라이브 뒤에 붙이기만 하면 더 새 행이 옛 행 아래에 놓인다.
 * 같은 시각이면 서버가 준 순서이고 아직 시드에 없는 행이 그 앞이다 — 시드의 행이 라이브로 바뀌어도 자리가 바뀌지 않는다.
 */
function mergeNewestFirst(feed: readonly FeedRowLike[], seed: readonly FeedRowLike[], feedBeforeSeed: readonly unknown[]): FeedRowLike[] {
  const place = new Map(seed.map((r, i) => [r.id, i]));
  // 연결이 끊긴 사이 채워진 모델·토큰은 시드에만 있다. 갱신된 라이브 행은 새 객체라 읽기 전의 것과 구별된다.
  const before = new Set(feedBeforeSeed);
  // 시드가 상한까지 찼으면 그보다 옛 라이브 행과의 사이가 비었을 수 있어, 이어진 구간만 남긴다.
  const seedEnd = seed.length >= FEED_SEED_LIMIT ? Number(seed[seed.length - 1].timestamp) : -Infinity;
  const live = feed.filter((r) => !(Number(r.timestamp) < seedEnd) && !(place.has(r.id) && before.has(r)));
  const liveIds = new Set(live.map((r) => r.id));
  const at = (r: FeedRowLike): number => place.get(r.id) ?? -1;
  return [...live, ...seed.filter((r) => !liveIds.has(r.id))]
    .sort((a, b) => Number(b.timestamp) - Number(a.timestamp) || at(a) - at(b));
}

export interface FeedRowsArgs {
  /** sse-store.feed(라이브, head=최신). */
  feed: ReadonlyArray<{ id?: unknown }>;
  seedRequests: RequestRowData[];
  /** 시드를 읽기 시작할 때 이미 있던 라이브 행(use-feed-seed). */
  feedBeforeSeed: readonly unknown[];
  /** 시드를 받은 프로젝트 필터 — 지금 필터와 다르면 시드를 쓰지 않는다. */
  seedProject: string | null;
  projectFilter: string | null;
  /** 왼쪽 세션 목록(프로젝트 → 세션 id 판정에 씀). */
  sidebarSessions: Parameters<typeof projectSessionIds>[1];
  feedFilter: string;
  /** app-store 가 이미 normalize(trim+lowercase) 한 값. */
  searchQuery: string;
}

export interface FeedRows {
  feedTimestamps: number[];
  filteredFeedRows: FeedRowLike[];
}

export function useFeedRows({
  feed,
  seedRequests,
  feedBeforeSeed,
  seedProject,
  projectFilter,
  sidebarSessions,
  feedFilter,
  searchQuery,
}: FeedRowsArgs): FeedRows {
  const seedForFilter = seedProject === projectFilter ? seedRequests : EMPTY_ROWS;
  const filterIds = useMemo(
    () => projectSessionIds(projectFilter, sidebarSessions, seedForFilter as ReadonlyArray<{ session_id?: unknown }>),
    [projectFilter, sidebarSessions, seedForFilter],
  );
  const feedRows: FeedRowLike[] = useMemo(() => {
    const rows = mergeNewestFirst(feed as unknown as FeedRowLike[], seedForFilter as unknown as FeedRowLike[], feedBeforeSeed);
    return filterRowsByProject(rows as Array<FeedRowLike & { session_id?: unknown }>, filterIds);
  }, [feed, seedForFilter, feedBeforeSeed, filterIds]);

  // 타임라인 버킷 입력(feed timestamp epoch ms 배열) — feed 변경 시에만 갱신(ref 안정).
  //   30초 sliding window tick 과 bucketizeByMinute 파생은 TimelineChart 가 로컬 소유한다(병목 #2).
  const feedTimestamps: number[] = useMemo(
    () =>
      feedRows
        .map((r) => (typeof r.timestamp === 'number' ? r.timestamp : Number(r.timestamp)))
        .filter((n) => Number.isFinite(n)) as number[],
    [feedRows],
  );

  const filteredFeedRows: FeedRowLike[] = useMemo(() => {
    const isSubType = (SUB_TYPES as readonly string[]).includes(feedFilter);
    const q = searchQuery;
    return feedRows.filter((r) => {
      if (feedFilter !== 'all') {
        const ok = isSubType
          ? subTypeOf(r as never) === feedFilter
          : ((r.type as string) ?? '') === feedFilter;
        if (!ok) return false;
      }
      if (q && !buildSearchHaystack(r as never).includes(q)) return false;
      return true;
    });
  }, [feedRows, feedFilter, searchQuery]);

  return { feedTimestamps, filteredFeedRows };
}
