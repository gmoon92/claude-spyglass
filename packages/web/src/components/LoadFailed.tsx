/**
 * components/LoadFailed.tsx — 「기록을 읽지 못했습니다」와 [다시 시도] 한 줄 (ops #15, W06)
 *
 * 책임:
 *  - 서버에서 못 읽은 것을 실제 0건("데이터 없음")과 구분해 보인다. 패널은 못 읽은 말을 여기서만 고른다.
 *    「이 패널을 그리지 못했습니다」는 그리다 난 오류에만 쓴다(components/panels/Panels.tsx).
 *  - [다시 시도]는 호출처가 준 onRetry 를 부른다. 보통 sse-store.markResync — 대시보드 목록·통계·세션 상세가
 *    같은 신호로 다시 읽는다(재연결 뒤 다시 읽기와 같은 경로). asking 은 서버의 답을 기다리는 동안이고 그동안 못 누른다.
 *
 * 의존성: react-i18next(ui:unread.head, ui:load-failed.*). 모양은 assets/css/state.css .load-failed.
 *
 * 호출 흐름: BrowseLayout 최근 요청 표 빈 행 / Sidebar SessionList 빈 행 / ObsPanel 카드 / 세션 상세 → <LoadFailed onRetry/>.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export function LoadFailed({ onRetry, asking = false }: { onRetry?: () => void; asking?: boolean }): ReactElement {
  const { t } = useTranslation();
  return (
    <span className="load-failed" role="status" data-tip={t('ui:load-failed.tip')}>
      <span className="load-failed-text">{t('ui:unread.head')}</span>
      {onRetry ? (
        <button type="button" className="load-failed-retry" onClick={onRetry} disabled={asking}>
          {t('ui:load-failed.retry')}
        </button>
      ) : null}
    </span>
  );
}
