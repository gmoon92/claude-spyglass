/**
 * features/settings/CardNote.tsx — 카드 머리 오른쪽의 「언제 값인지」와 「불러오지 못함 · 다시 시도」
 *
 * 다시 읽다 실패하면 보던 값을 그대로 두므로, 지금 값으로 읽히지 않게 여기서 밝힌다.
 * 머리 띠 위에 얹혀 있어(settings-view.css .settings-card-note) 생기고 없어져도 아래 줄이 움직이지 않는다.
 */
import type { ReactElement } from 'react';
import { AsOf } from '../../components/AsOf';
import { LoadFailed } from '../../components/LoadFailed';

export function CardNote({ view, failed, onRetry }: { view: string; failed: boolean; onRetry: () => void }): ReactElement {
  return (
    <div className="settings-card-note">
      <AsOf view={view} />
      {failed ? <LoadFailed onRetry={onRetry} /> : null}
    </div>
  );
}
