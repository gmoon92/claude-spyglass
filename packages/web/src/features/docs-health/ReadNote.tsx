/**
 * features/docs-health/ReadNote.tsx — 보이는 값을 센 시각과 다시 읽기 실패를 적는 줄
 *
 * 다시 읽다 실패하면 보던 값을 두므로, 지금 값으로 읽히지 않게 시각과 「불러오기 실패」를 함께 보인다.
 * 줄은 비어 있어도 같은 높이라 표시가 생기고 없어져도 아래가 밀리지 않는다.
 *
 * 의존성: components/AsOf, components/LoadFailed. 호출 흐름: 개요 요약 띠·연계 흐름·문서 패널 → <ReadNote view={값의 열쇠} failed onRetry/>.
 */
import type { ReactElement, ReactNode } from 'react';
import { AsOf } from '../../components/AsOf';
import { LoadFailed } from '../../components/LoadFailed';

export interface ReadNoteProps {
  /** 센 시각을 찾는 열쇠. 읽는 중이라 값이 없으면 비운다. */
  view?: string;
  failed?: boolean;
  onRetry?: () => void;
  /** 시각 앞에 두는 표시(다시 계산하는 중). */
  children?: ReactNode;
}

export function ReadNote({ view, failed = false, onRetry, children }: ReadNoteProps): ReactElement {
  return (
    <div className="dh-read-note">
      {children}
      {view ? <AsOf view={view} /> : null}
      {failed ? <LoadFailed onRetry={onRetry} /> : null}
    </div>
  );
}
