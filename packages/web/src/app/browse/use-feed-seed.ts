/**
 * app/browse/use-feed-seed.ts — 세션 화면 「모든 세션」 최근 요청 표의 시드(/api/requests 200) 받기.
 *
 * 책임:
 *  - 마운트·기간·프로젝트 필터·SSE 재연결 때 /api/requests(200) 를 읽어 표 시드로 둔다. 읽기 시작한 뒤에 온 SSE 행이 우선(id-dedup 병합).
 *  - 시드가 어느 프로젝트 필터로 받은 것인지(seedProject)와 조회 실패(feedLoadFailed, ops #15)를 돌려준다.
 *  - 홈 숫자 묶음(/api/dashboard·/api/stats/cache·모델 사용량)은 읽지 않는다 — 홈은 use-home-data 가 맡는다(5.2 홈·세션 분리).
 *    예전 useDashboardData 의 숫자 경로(stats)는 호출처가 없어져 걷어냈다.
 *
 * 의존성: api/fetchers(fetchRequestsResult), stores/sse-store(feed), app/compute-range.
 * 호출 흐름: SessionsLayout → useFeedSeed → useFeedRows → 표.
 */
import { useState } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { fetchRequestsResult, type RequestRow as RequestRowData } from '../../api/fetchers';
import { latestRead } from '../../lib/latest-read';
import type { ActiveRange } from '../../stores/app-store';
import { useSSEStore } from '../../stores/sse-store';
import { useKept, viewKey } from '../../stores/view-store';
import { rangeKey, rangeToParams } from '../compute-range';

/** 한 번에 받는 시드 행 수 — 이만큼 찼으면 더 옛 행이 남아 있을 수 있다. */
export const FEED_SEED_LIMIT = 200;

export interface FeedSeedArgs {
  activeRange: ActiveRange;
  /** SSE 재연결 횟수(ops #14) — 바뀌면 다시 읽는다. */
  sseResyncs: number;
  /** 프로젝트 필터(미선택 = null, 모든 프로젝트). */
  projectFilter: string | null;
  /** 표가 보일 때만 true — 세션 상세가 열려 있으면 표가 안 보이므로 읽지 않는다. */
  enabled: boolean;
}

export interface FeedSeed {
  /** 피드 시드 — 초기 /api/requests. 읽기 시작한 뒤에 온 SSE 행이 우선(id-dedup 병합). */
  seedRequests: RequestRowData[];
  /** 시드를 읽기 시작할 때 이미 있던 라이브 행 — 같은 id 면 나중에 읽은 시드가 더 새 값이다. */
  feedBeforeSeed: WeakSet<object>;
  /** 시드가 어느 필터로 받은 것인지 — 프로젝트를 바꾼 직후 이전 프로젝트 시드가 섞여 보이지 않게. */
  seedProject: string | null;
  feedLoadFailed: boolean;
  /** 이 조건의 첫 답 전 — 빈 표 대신 스켈레톤 행. */
  feedLoading: boolean;
}

interface Seed {
  rows: RequestRowData[];
  /** 목록에서 밀려난 라이브 행을 붙들지 않게 WeakSet — 시드는 화면을 떠나도 남는다. */
  feedBefore: WeakSet<object>;
}
const NO_SEED: Seed = { rows: [], feedBefore: new WeakSet() };

export function useFeedSeed({ activeRange, sseResyncs, projectFilter, enabled }: FeedSeedArgs): FeedSeed {
  const view = viewKey('feed', rangeKey(activeRange), projectFilter);
  const [seed, putSeed] = useKept<Seed>(view);
  // 조회 실패 표시(ops #15) — 실제 0건과 구분해 "불러오기 실패 [다시 시도]" 를 보인다.
  //   어느 조건에서 실패했는지로 둔다 — 프로젝트나 기간을 바꾸면 앞 조건의 실패가 새 조건에 남지 않는다.
  const [failedView, setFailedView] = useState<string | null>(null);

  //   range→params: REST 는 rangeToParams → {} | {from,to}, 'all'/null 은 {}(전체) — 서버 기본.
  //   fetcher 는 실패 시 안전 폴백이라 throw 로 언마운트 없음. 조건이 바뀌면 앞의 읽기를 끊는다.
  //   답이 오기 전에 상세나 다른 화면으로 가도 그 답은 받아 둔다(lib/latest-read) — 끊으면 다시 열 때 처음처럼 스켈레톤이 보인다.
  useScreenEffect(() => {
    if (!enabled) return;
    let here = true;
    void latestRead('feed', `${view}#${sseResyncs}`, (signal) => {
      const feedBefore = new WeakSet<object>(useSSEStore.getState().feed);
      return fetchRequestsResult({ limit: FEED_SEED_LIMIT, range: rangeToParams(activeRange), project: projectFilter }, signal)
        .then((r): Seed | null => (r.failed ? null : { rows: r.rows, feedBefore }));
    }).then((next) => {
      // 실패면 직전 시드를 두고 실패만 표시한다(ops #15).
      if (here || next !== null) putSeed(next);
      if (here) setFailedView(next === null ? view : null);
    });
    return () => { here = false; };
    // sseResyncs: 재연결 뒤 다시 읽기(ops #14) — 끊기기 전에 시작한 읽기를 나눠 쓰지 않게 읽기 열쇠에도 넣는다. 피드는 seed 를 새로 받아 live 와 id 로 합치므로 빈 구간이 메워진다.
  }, [enabled, activeRange, sseResyncs, projectFilter, view, putSeed]);

  // 열쇠에 프로젝트가 들어 있어 시드는 늘 지금 필터의 것이다.
  const feedLoading = enabled && seed === undefined;
  const { rows: seedRequests, feedBefore: feedBeforeSeed } = seed ?? NO_SEED;
  return { seedRequests, feedBeforeSeed, seedProject: projectFilter, feedLoadFailed: failedView === view, feedLoading };
}
