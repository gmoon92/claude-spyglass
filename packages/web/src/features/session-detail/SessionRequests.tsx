/**
 * features/session-detail/SessionRequests.tsx — 세션 상세 [요청] 탭 (5.2 4c-2 · S16·S23·K4 끝 문장)
 *
 * 이 세션 요청 전체를 한 표로(최근이 위). 위에 종류 필터 칩(전체·입력·시스템·도구·에이전트·스킬·MCP) —
 * 단축키 1~7 은 상세에서 detailFilter 를 바꾼다(use-keyboard-shortcuts, 칩 kbd 표시). 요청 종류 비율은 이 필터가 대신한다(K4).
 *  - 데이터는 [흐름] 과 같은 턴 응답(useSessionDetail)에서 펼친다 — 따로 다시 읽지 않는다.
 *  - 필터 규칙은 filter-result.ts computeDetailFilterResult(원본 applyDetailFilter) 하나.
 *  - 처음에는 화면을 채울 만큼만 그리고 나머지는 이어서 조금씩 끝까지 그린다. 긴 세션은 행이 수천 개라 한 번에 그리면
 *    1초 넘게 화면이 멈췄다. 끝까지 그리는 것은 브라우저 찾기가 모든 행을 찾아야 하기 때문이다. 먼저 내려가면 거기까지 바로 그린다.
 *    아직 안 그린 행의 높이는 빈 행 하나로 채워 스크롤 막대 길이가 바뀌지 않는다.
 *  - 행·머리는 「모든 세션」 표와 같은 RequestRow·RequestTableHead(세션 열 없음).
 * 호출 흐름: SessionDetailContainer(detailTab='requests') → <SessionRequests/>
 */
import { startTransition, useEffect, useMemo, useRef, useState, type ReactElement, type RefObject, type UIEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../../stores/app-store';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { FilterBar } from '../../components/FilterBar';
import { RequestTableHead } from '../../components/render/RequestTableHead';
import { RequestRow } from '../../components/render/RequestRow';
import { useColResize } from '../../components/use-col-resize';
import { ReadingPlace, useUnseenRows, type ReadSince } from '../../lib/reading-place';
import { NewRowsBanner } from '../../components/NewRowsBanner';
import { computeDetailFilterResult } from './filter-result';
import { LoadFailed } from '../../components/LoadFailed';
import { Skeleton } from '../../components/Skeleton';
import { LOG_TABLE_COLS } from './log-table-cols';
import { RequestRowsSkeleton } from './RequestRowsSkeleton';
import type { RestTurns } from './use-session-detail';

interface ReqLike {
  id?: string | null;
  timestamp?: number | string | null;
  [k: string]: unknown;
}
interface TurnLike {
  prompt?: ReqLike | null;
  items?: { kind: string; request: ReqLike }[] | null;
  tool_calls?: ReqLike[] | null;
  responses?: ReqLike[] | null;
  [k: string]: unknown;
}

/** 턴 응답 → 요청 행(입력·도구·응답) + 첫 입력 전 행. 같은 id 는 한 번. 최근이 위. */
export function flattenSessionRequests(turns: readonly TurnLike[], prologue: readonly ReqLike[]): ReqLike[] {
  const out: ReqLike[] = [];
  const seen = new Set<string>();
  const push = (r: ReqLike | null | undefined): void => {
    if (!r) return;
    const id = r.id != null ? String(r.id) : null;
    if (id) {
      if (seen.has(id)) return;
      seen.add(id);
    }
    out.push(r);
  };
  for (const r of prologue) push(r);
  for (const t of turns) {
    push(t.prompt);
    if (Array.isArray(t.items) && t.items.length) for (const it of t.items) push(it.request);
    else {
      for (const r of t.tool_calls ?? []) push(r);
      for (const r of t.responses ?? []) push(r);
    }
  }
  const ts = (r: ReqLike): number => (typeof r.timestamp === 'number' ? r.timestamp : Number(new Date(String(r.timestamp ?? 0))) || 0);
  return out.sort((a, b) => ts(b) - ts(a));
}

/** 처음 그리는 행 수, 이어서 한 번에 더 그리는 행 수, 그 사이에 쉬는 시간(누르기와 스크롤이 끼어들 틈). */
export const FIRST_ROWS = 60;
export const MORE_ROWS = 120;
export const MORE_GAP_MS = 30;
/** 행 높이를 재기 전의 값(default-view.css .request-row-skeleton td 와 같다). 그린 뒤에는 실제 행에서 잰다. */
const ROW_PX = 38;

const ROW_OPTS = { showSession: false, expandCols: 9 } as const;

interface SessionRequestsProps {
  turns: TurnLike[];
  prologue: ReqLike[];
  loading: boolean;
  /** 앞의 턴을 아직 채우는 중이면 그 상태 — 건수를 세지 않고, 표 끝에 더 있다는 자리를 둔다. */
  rest?: RestTurns | null;
  onRetry?: () => void;
  /** 어느 행까지 그려야 하는지와 읽기 시작한 행을 적어 두는 곳 — 탭을 다시 열면 거기까지는 처음부터 그려야 스크롤 자리가 맞는다.
   *  수로 세지 않는다. 다른 탭에 있는 동안 위에는 새 행이, 아래에는 앞의 턴이 더해진다. */
  place?: { requestsTo: string | null; requests: { since: ReadSince | null } };
}

export function SessionRequests({ turns, prologue, loading, rest = null, onRetry, place }: SessionRequestsProps): ReactElement {
  const { t } = useTranslation();
  const filter = useAppStore((s) => s.detailFilter);
  const setFilter = useAppStore((s) => s.setDetailFilter);
  const boxRef = useRef<HTMLDivElement>(null);
  const all = useMemo(() => flattenSessionRequests(turns, prologue), [turns, prologue]);
  const rows = useMemo(
    () => computeDetailFilterResult({ requests: all as never, turns: turns as never, filter }).flatFiltered as ReqLike[],
    [all, turns, filter],
  );
  const unseen = useUnseenRows(boxRef, rows, filter, place?.requests);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const [drawn, setDrawn] = useState(() => place?.requestsTo == null ? FIRST_ROWS : Math.max(FIRST_ROWS, rows.findIndex((r) => r.id === place.requestsTo) + 1));
  const [drawnOf, setDrawnOf] = useState({ filter, count: rows.length });
  if (drawnOf.filter !== filter || drawnOf.count !== rows.length) {
    const added = rows.length - drawnOf.count;
    setDrawnOf({ filter, count: rows.length });
    if (drawnOf.filter !== filter) setDrawn(FIRST_ROWS); // 종류를 바꾸면 다른 표라 처음 몫부터 다시 그린다
    // 새 행은 위에 더해진다. 그만큼 더 그리지 않으면 읽던 행이 그린 곳 밖으로 밀려 없어진다.
    else if (drawnOf.count > 0 && added > 0) setDrawn((n) => n + Math.min(added, MORE_ROWS));
  }
  const left = Math.max(0, rows.length - drawn);
  const partial = left > 0;
  const [rowPx, setRowPx] = useState(ROW_PX);
  const hasRows = rows.length > 0;
  useBeforePaint(() => {
    if (!hasRows) return;
    const px = tableRef.current?.tBodies[0]?.rows[0]?.getBoundingClientRect().height;
    if (px) setRowPx(px);
  }, [hasRows, partial]);
  useEffect(() => {
    if (left === 0) return undefined;
    const timer = setTimeout(() => startTransition(() => setDrawn((n) => n + MORE_ROWS)), MORE_GAP_MS);
    return () => clearTimeout(timer);
  }, [left]);
  const onScroll = (e: UIEvent<HTMLDivElement>): void => {
    const { scrollTop, clientHeight } = e.currentTarget;
    const needed = Math.ceil((scrollTop + clientHeight) / rowPx) + FIRST_ROWS / 2;
    if (place) place.requestsTo = rows[Math.min(needed, rows.length) - 1]?.id ?? null;
    if (left > 0 && needed > drawn) setDrawn(needed + MORE_ROWS);
  };
  useColResize(tableRef as RefObject<HTMLTableElement>, { storageKey: 'session-requests' });

  return (
    <div className="session-requests">
      <div className="session-requests-tools">
        <div className="type-filter-btns" data-tip={t('session:session-detail.requests.kbd-hint')}>
          <FilterBar dataAttr="detail-filter" active={filter} onChange={setFilter} />
        </div>
        <span className="session-requests-count num">
          {rest?.failed ? <LoadFailed onRetry={onRetry} /> : loading || rest ? <Skeleton width={96} /> : t('session:session-detail.requests.count', { count: rows.length, total: all.length })}
        </span>
      </div>
      <div className="session-requests-body" ref={boxRef} onScroll={onScroll}>
        <NewRowsBanner
          text={unseen.count > 0 ? t('ui:infra.new-requests-above', { count: unseen.count }) : null}
          onClick={() => { if (boxRef.current) boxRef.current.scrollTop = 0; }}
        />
        <table ref={tableRef} className="session-requests-table">
          <colgroup>
            {LOG_TABLE_COLS.map((w, i) => (
              <col key={i} style={w ? { width: w } : undefined} />
            ))}
          </colgroup>
          <RequestTableHead />
          <tbody aria-busy={loading || undefined}>
            {loading ? (
              <RequestRowsSkeleton label={t('session:session-detail.requests.loading')} />
            ) : rows.length === 0 && !rest ? (
              <tr>
                <td colSpan={9} className="table-empty">
                  {t('session:session-detail.requests.empty')}
                </td>
              </tr>
            ) : (
              rows.slice(0, drawn).map((r, i) => <RequestRow key={(r.id as string) ?? i} r={r as never} opts={ROW_OPTS} />)
            )}
            {left > 0 ? (
              <tr className="session-requests-rest" aria-hidden="true">
                <td colSpan={9} style={{ height: left * rowPx, padding: 0, border: 0 }} />
              </tr>
            ) : null}
            {!loading && rest ? (
              rest.failed ? <tr><td colSpan={9} className="table-empty"><LoadFailed onRetry={onRetry} /></td></tr> : <RequestRowsSkeleton />
            ) : null}
          </tbody>
        </table>
      </div>
      <ReadingPlace box={boxRef} rowsIn="tbody" resetKey={filter} />
    </div>
  );
}
