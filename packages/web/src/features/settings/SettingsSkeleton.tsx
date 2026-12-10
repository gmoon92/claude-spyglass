/**
 * SettingsSkeleton.tsx — 설정 카드의 첫 그림 자리(5.0.1 ST7).
 *
 * 왜: 상태 응답 전에는 연결 카드 자리에 '진단 정보를 불러오는 중…' 한 줄만 있다가, 응답이 오면 카드가 한꺼번에 들어와
 *   아래 카드를 밀었다(새로고침 직후 layout-shift 합 0.227, 서버를 막 켜면 6초 넘게 이 상태). 카드 제목은 처음부터 두고,
 *   줄 자리는 실제 줄과 같은 높이의 스켈레톤으로 먼저 잡는다(연결 4줄·진단 3줄 = sheet-line 52px, 저장 공간 5줄 + 자세히).
 * 보조기술에는 한 번만 '불러오는 중' 을 알린다(role=status) — 스켈레톤 조각은 aria-hidden.
 */
import type { ReactElement } from 'react';
import { Skeleton } from '../../components/Skeleton';

/** sheet-line 과 같은 칸·높이의 빈 줄 n개. */
export function SheetLineSkeletons({ count, label }: { count: number; label?: string }): ReactElement {
  return (
    <div className="sheet-line-skeletons" role={label ? 'status' : undefined} aria-busy={label ? true : undefined}>
      {label ? <span className="sr-only">{label}</span> : null}
      {Array.from({ length: count }, (_, i) => (
        <div className="sheet-line sheet-line--skeleton" key={i} aria-hidden="true" data-skeleton-line>
          <span className="sheet-line-icon"><Skeleton variant="circle" /></span>
          <span className="sheet-line-label"><Skeleton variant="line" width={64 + ((i * 17) % 28)} /></span>
          <span className="sheet-line-message"><Skeleton variant="line" width={120 + ((i * 29) % 60)} /></span>
        </div>
      ))}
    </div>
  );
}

/** 저장 공간 카드 — storage-kv 줄 5개 + '자세히' 줄 자리. */
export function StorageRowSkeletons({ label }: { label: string }): ReactElement {
  return (
    <div className="storage-skeleton" role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <div className="storage-kv" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <div className="storage-kv-row storage-kv-row--skeleton" key={i} data-skeleton-row>
            <span className="storage-kv-label"><Skeleton variant="line" width={56 + ((i * 13) % 24)} /></span>
            <span className="storage-kv-value"><Skeleton variant="line" width={48} /></span>
          </div>
        ))}
      </div>
      <div className="storage-details-skeleton" aria-hidden="true"><Skeleton variant="line" width={44} /></div>
    </div>
  );
}
