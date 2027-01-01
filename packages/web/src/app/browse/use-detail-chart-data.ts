/**
 * app/browse/use-detail-chart-data.ts — 세션 상세가 열렸을 때 차트 영역이 그릴 값(컨텍스트 추이·세션 도넛).
 *
 * 책임:
 *  - SessionDetailContainer 가 받은 turns·컨텍스트 사용률을 onDetailData 콜백으로 끌어올려 세션마다 보관한다(stores/view-store)
 *    (turns fetch 의 주인은 컨테이너 하나 — 같은 세션 turns 를 두 번 받지 않는다, 주의 3).
 *  - 그것으로 ContextChart 입력(contextTurns), 세션 도넛(현재 컨텍스트 % 2-슬라이스, ux-clarity A5),
 *    압축 직후 '측정 대기' 표시(donutPending)를 만든다.
 *  - 상세 열림 여부를 store.donutMode 로 흘린다(레거시 setChartMode: detail→cache / default→model).
 *
 * 의존성: features/dashboard/detail-chart-data, features/session-detail/turns-fetcher(타입), stores/app-store·view-store.
 * 호출 흐름: BrowseLayout → useDetailChartData(sessionId, tx) → TimelineChart·ContextChart·SessionDetailContainer.
 *   BrowseLayout 에서 동작 그대로 옮겼다(ux-clarity 4.17 P4).
 */
import { useEffect, useMemo } from 'react';
import type { DonutDatum } from '../../components/chart-data';
import {
  buildContextDonut,
  isAwaitingPostCompact,
  toContextTurns,
  type SessionTurnLike,
} from '../../features/dashboard/detail-chart-data';
import type { TurnRow } from '../../features/session-detail/turns-fetcher';
import { useAppStore } from '../../stores/app-store';
import { useKept, viewKey } from '../../stores/view-store';
import type { SessionAlias, SessionTitle } from '../../features/session-detail/session-title';

/** SessionDetailContainer.onDetailData 가 올려 주는 값. turnCount 는 turns 가 다 오기 전에도 세션 전체 수다. failed 면 turns 를 다 받지 못했다. */
export type DetailData = { turns: TurnRow[]; loading: boolean; failed: boolean; turnCount: number | null; contextSaturation: unknown; title: SessionTitle; alias: SessionAlias };

type Translate = (key: string, vars?: Record<string, unknown>) => string;

export interface DetailChartData {
  onDetailData: (d: DetailData) => void;
  detailLoading: boolean;
  detailFailed: boolean;
  contextTurns: ReturnType<typeof toContextTurns>;
  donutCache: DonutDatum[];
  donutPending: { label: string; title: string } | null;
  /** 세션 제목 = 첫 사람 입력(4.17 F31). 상세 머리가 쓴다. */
  detailTitle: SessionTitle;
  /** 가리기 별칭 번호(4.17 E5). */
  detailAlias: SessionAlias;
  /** 세션의 턴 수(사실 줄 「턴」, 5.2 4c-2). 첫 응답 전이면 null. */
  detailTurnCount: number | null;
  /** 서버 context_saturation 원값 — 차트 머리 「컨텍스트 창 n% · used / max」(5.2 4c-2 · S15). */
  detailContextSaturation: unknown;
}

/** 첫 답 전 — 「턴 0」·「기록 없음」 이 한 번 보였다가 바뀌지 않게 불러오는 중으로 시작한다. */
const LOADING_DETAIL: DetailData = {
  turns: [],
  loading: true,
  failed: false,
  turnCount: null,
  contextSaturation: null,
  title: { state: 'unknown' },
  alias: { session: null, project: null },
};

export function useDetailChartData(sessionId: string | null, tx: Translate): DetailChartData {
  const detailActive = sessionId !== null;
  const setChartMode = useAppStore((s) => s.setChartMode);
  // 세션마다 둔다 — 다른 세션을 열었을 때 앞 세션의 제목·차트가 한 번 그려지지 않고, 다시 열면 첫 그림부터 지난 값이다.
  const [kept, onDetailData] = useKept<DetailData>(viewKey('detail-chart', sessionId));
  const detailData = kept ?? LOADING_DETAIL;
  const detailTurns = detailData.turns;
  const detailLoading = detailData.loading;

  // ContextChart 입력(누적 토큰) — turns 의 prompt 통과(toContextTurns). default 모드엔 빈 배열.
  const contextTurns = useMemo(
    () => (detailActive ? toContextTurns(detailTurns as unknown as SessionTurnLike[]) : []),
    [detailActive, detailTurns],
  );

  // 세션 도넛 — 현재 컨텍스트 사용률 2-슬라이스(사용 중 / 남은 한도). 서버 context_saturation.latest_* 기준이라
  //   /compact 뒤에는 따라 내려간다. 예전 '캐시 경유 비율' 도넛은 늘 99% 근처라 컨텍스트 %로 오해됐다(ux-clarity A5).
  //   데이터 키는 레거시 donutMode 'cache' 를 그대로 쓴다(Chart.tsx 가운데 % 산식 = _cacheCreation ÷ 슬라이스 합).
  const detailContextSaturation = detailData.contextSaturation;
  const donutCache: DonutDatum[] = useMemo(
    () =>
      detailActive
        ? buildContextDonut(detailContextSaturation, {
            used: tx('ui:chart.label.context-used'),
            free: tx('ui:chart.label.context-free'),
          })
        : [],
    // tx 를 빼 둔 것은 BrowseLayout 원본 그대로다(언어를 바꾸면 다음 데이터 갱신 때 라벨이 바뀐다).
    [detailActive, detailContextSaturation],
  );
  // 압축 직후(다음 요청 전)에는 압축 전 값을 그리지 않고 '압축 후 측정 대기' 를 보인다(배지와 같은 문구 키).
  //   다음 요청이 오면 SessionDetailContainer 의 useSessionLoad 가 compactSignals·new_proxy_request 로 다시 받아 풀린다.
  const donutPending = useMemo(
    () =>
      detailActive && isAwaitingPostCompact(detailContextSaturation)
        ? {
            label: tx('ui:anomaly.context-saturation.awaiting.label'),
            title: tx('ui:anomaly.context-saturation.awaiting.tooltip'),
          }
        : null,
    [detailActive, detailContextSaturation, tx],
  );

  // 차트 모드 → 도넛 모드 SSoT 동기(레거시 setChartMode: detail→cache / default→model).
  useEffect(() => {
    setChartMode(detailActive ? 'detail' : 'default');
  }, [detailActive, setChartMode]);

  return {
    onDetailData, detailLoading, detailFailed: detailData.failed, contextTurns, donutCache, donutPending,
    detailTitle: detailData.title, detailAlias: detailData.alias, detailTurnCount: detailData.turnCount, detailContextSaturation,
  };
}
