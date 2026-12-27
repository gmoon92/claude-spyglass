/**
 * features/session-detail/SessionRequests.tsx — 세션 상세 [요청] 탭 (5.2 4c-2 · S16·S23·K4 끝 문장)
 *
 * 이 세션 요청 전체를 한 표로(최근이 위). 위에 종류 필터 칩(전체·입력·시스템·도구·에이전트·스킬·MCP) —
 * 단축키 1~7 은 상세에서 detailFilter 를 바꾼다(use-keyboard-shortcuts, 칩 kbd 표시). 요청 종류 비율은 이 필터가 대신한다(K4).
 *  - 데이터는 [흐름] 과 같은 턴 응답(useSessionDetail)에서 펼친다 — 따로 다시 읽지 않는다.
 *  - 필터 규칙은 filter-result.ts computeDetailFilterResult(원본 applyDetailFilter) 하나.
 *  - 행·머리는 「모든 세션」 표와 같은 RequestRow·RequestTableHead(세션 열 없음).
 * 호출 흐름: SessionDetailContainer(detailTab='requests') → <SessionRequests/>
 */
import { useMemo, useRef, type ReactElement, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppStore } from '../../stores/app-store';
import { FilterBar } from '../../components/FilterBar';
import { RequestTableHead } from '../../components/render/RequestTableHead';
import { RequestRow } from '../../components/render/RequestRow';
import { useColResize } from '../../components/use-col-resize';
import { computeDetailFilterResult } from './filter-result';
import { Skeleton } from '../../components/Skeleton';
import { LOG_TABLE_COLS } from './log-table-cols';
import { RequestRowsSkeleton } from './RequestRowsSkeleton';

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

const ROW_OPTS = { showSession: false, expandCols: 9 } as const;

export function SessionRequests({ turns, prologue, loading }: { turns: TurnLike[]; prologue: ReqLike[]; loading: boolean }): ReactElement {
  const { t } = useTranslation();
  const filter = useAppStore((s) => s.detailFilter);
  const setFilter = useAppStore((s) => s.setDetailFilter);
  const all = useMemo(() => flattenSessionRequests(turns, prologue), [turns, prologue]);
  const rows = useMemo(
    () => computeDetailFilterResult({ requests: all as never, turns: turns as never, filter }).flatFiltered as ReqLike[],
    [all, turns, filter],
  );
  const tableRef = useRef<HTMLTableElement | null>(null);
  useColResize(tableRef as RefObject<HTMLTableElement>, { storageKey: 'session-requests' });

  return (
    <div className="session-requests">
      <div className="session-requests-tools">
        <div className="type-filter-btns" data-tip={t('session:session-detail.requests.kbd-hint')}>
          <FilterBar dataAttr="detail-filter" active={filter} onChange={setFilter} />
        </div>
        <span className="session-requests-count num">
          {loading ? <Skeleton width={96} /> : t('session:session-detail.requests.count', { count: rows.length, total: all.length })}
        </span>
      </div>
      <div className="session-requests-body">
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
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="table-empty">
                  {t('session:session-detail.requests.empty')}
                </td>
              </tr>
            ) : (
              rows.map((r, i) => <RequestRow key={(r.id as string) ?? i} r={r as never} opts={ROW_OPTS} />)
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
