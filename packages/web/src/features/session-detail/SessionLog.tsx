/**
 * features/session-detail/SessionLog.tsx — 통합 "로그" 뷰 컨테이너 (P3-05)
 *
 * 원본: assets/js/session-detail/flat-view.js(필터 결과 소비) +
 *       turn-views.js:1001-1023(log-pane <table>/<colgroup>/<thead> 골격).
 *
 * 소유 범위(P3-04 §2.1):
 *  - 필터 파생값: filter-result.ts#computeDetailFilterResult (집계 → selector, 재구현 금지).
 *  - LogPane: 9컬럼 <table> 골격 + tbody = TurnRows(활성 턴).
 * 비소유(슬롯/위임):
 *  - FlowPane(turn-spine/flow-head/chip) → P3-06.  flowPane prop 으로 주입받는다.
 *  - 차트/캐시 패널 갱신(chart-mode-detail) → P3-01 Chart.tsx.
 *  - DETAIL_FILTER_CHANGED CustomEvent → 레거시 flat-view.js 병존(이식 대상 아님).
 *
 * ★col-resize 회귀 가드(P3-04 §4.2, 최대 위험)★:
 *  - <colgroup>/<thead> 는 **안정 노드**로 유지 — tbody(TurnRows)만 props 로 갱신.
 *  - <col> 너비는 모듈 상수(LOG_TABLE_COLS) 로 **초기값만** JSX 에 둔다. col-resize 가
 *    드래그로 변경한 너비를 매 렌더에서 인라인 style 로 덮어쓰지 않도록, 너비 소유권은
 *    DOM(col-resize ref) 이 갖고 JSX 는 재조정 시 col 을 건드리지 않는다(원본 멱등 주입과 동일 시맨틱).
 *  - col-resize 부착은 production 주력 훅 useColResize(tableRef, { storageKey })
 *    — 마운트 1회 핸들 부착 + 드래그/Auto-fit + storageKey 별 너비 영속(feed/metadocs/syslib 선례).
 *
 * 열 정렬(AS-13, 현행 H5): 정렬 상태는 여기서 든다 — 턴을 바꿔도 유지된다. 출력·응답 시간 머리를 누르면 내림 → 오름 → 꺼짐(nextSort).
 *   머리 안의 단추만 바뀌고 <colgroup>·<th> 노드는 그대로라 col-resize 너비는 지켜진다.
 *
 * @module features/session-detail/SessionLog
 */
import { useCallback, useRef, useState, type ReactNode, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useColResize } from '../../components/use-col-resize';
import { ReadingPlace } from '../../lib/reading-place';
import { RequestTableHead, type RequestSort, type RequestSortKey } from '../../components/render/RequestTableHead';
import { TurnRows } from './TurnRows';
import { LOG_TABLE_COLS } from './log-table-cols';
import { RequestRowsSkeleton } from './RequestRowsSkeleton';

interface RowLike {
  id?: string | null;
  [k: string]: unknown;
}
interface TurnLike {
  prompt?: RowLike | null;
  items?: { kind: 'tool' | 'response'; request: RowLike }[] | null;
  tool_calls?: RowLike[] | null;
  responses?: RowLike[] | null;
  [k: string]: unknown;
}

/** 같은 머리를 다시 누르면 내림 → 오름 → 꺼짐. 다른 머리면 그 열 내림차순부터(큰 값이 먼저 — "어디서 많이 썼나"). */
export function nextSort(cur: RequestSort | null, key: RequestSortKey): RequestSort | null {
  if (!cur || cur.key !== key) return { key, dir: 'desc' };
  return cur.dir === 'desc' ? { key, dir: 'asc' } : null;
}

interface SessionLogProps {
  /** 활성 턴(LogPane tbody 에 행으로 렌더). 없으면 빈 tbody. */
  activeTurn?: TurnLike | null;
  /** 턴을 아직 받지 못함 — 표 본문에 불러오는 중 행을 그린다. */
  loading?: boolean;
  /** 턴 단위 anomaly flags(filter-result.ts turnAnomalyMap 의 활성 턴 분). */
  anomalyFlags?: Map<string, Set<string>> | null;
  showSession?: boolean;
  /** FlowPane(turn-spine/flow-head) 슬롯 — P3-06 이 채운다. 미지정이면 미렌더. */
  flowPane?: ReactNode;
  /** 칩 점프 탐색용 tbody(#turnLogBody) ref — DetailView 가 chip-jump 와 공유(전역 조회 제거). */
  logBodyRef?: RefObject<HTMLElement | null>;
}

/**
 * 통합 로그 뷰. flow-pane(슬롯) + log-pane(9컬럼 표).
 * 표 골격은 안정 노드(col-resize 보존), tbody 만 TurnRows 로 갱신.
 */
export function SessionLog({
  activeTurn = null,
  loading = false,
  anomalyFlags = null,
  showSession = false,
  flowPane,
  logBodyRef,
}: SessionLogProps): ReactElement {
  const { t } = useTranslation();
  const wrapRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [sort, setSort] = useState<RequestSort | null>(null);
  const onSort = useCallback((key: RequestSortKey) => setSort((cur) => nextSort(cur, key)), []);

  // col-resize 핸들 부착 + 너비 영속 — production 주력 훅(마운트 1회 부착, storageKey 별 분리).
  useColResize(tableRef as RefObject<HTMLTableElement>, { storageKey: 'session-log' });

  return (
    <>
      {flowPane}
      <section
        className="log-pane"
        aria-label={t('session:session-detail.turn-views.active-turn-log-aria')}
        data-region="log"
      >
        <div className="log-table-wrap" ref={wrapRef}>
          <table className="requests-table" id="turnLogTable" ref={tableRef}>
            {/* 안정 노드 — 재조정 시 React 가 col 너비를 건드리지 않도록 key 없이 1회 구성. */}
            <colgroup>
              {LOG_TABLE_COLS.map((w, i) =>
                w ? <col key={i} style={{ width: w }} /> : <col key={i} />,
              )}
            </colgroup>
            <RequestTableHead sort={sort} onSort={onSort} />
            <tbody id="turnLogBody" ref={logBodyRef as RefObject<HTMLTableSectionElement> | undefined}>
              {loading ? <RequestRowsSkeleton /> : null}
              <TurnRows turn={activeTurn} anomalyFlags={anomalyFlags} showSession={showSession} sort={sort} />
            </tbody>
          </table>
        </div>
        <ReadingPlace box={wrapRef} rowsIn="tbody" resetKey={`${activeTurn?.turn_id} ${sort?.key} ${sort?.dir}`} />
      </section>
    </>
  );
}
