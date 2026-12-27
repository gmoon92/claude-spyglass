/**
 * features/session-detail/RequestRowsSkeleton.tsx — 요청 표(9열)의 불러오는 중 행
 *
 * 흐름 탭 아래 표(SessionLog)와 요청 탭(SessionRequests)이 같이 쓴다. 표 머리와 열 너비는 그대로 두고 본문 행만 채운다 —
 * 칸 수가 실제 행과 같아 값이 와도 열이 움직이지 않는다. 행 수를 모르므로 칸 높이를 넘게 그리고, 넘친 행은 표 칸이 가린다.
 */
import type { ReactElement } from 'react';
import { Skeleton } from '../../components/Skeleton';
import { LOG_TABLE_COLS } from './log-table-cols';

const ROWS = 24;

export function RequestRowsSkeleton({ label }: { label?: string }): ReactElement {
  return (
    <>
      {Array.from({ length: ROWS }, (_, i) => (
        <tr key={i} className="request-row-skeleton" aria-hidden={i > 0 || !label ? true : undefined}>
          {LOG_TABLE_COLS.map((w, c) => (
            <td key={c} aria-label={i === 0 && c === 0 ? label : undefined}>
              <Skeleton width={w ? '70%' : `${80 - (i % 4) * 12}%`} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
