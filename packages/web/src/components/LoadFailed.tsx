/**
 * components/LoadFailed.tsx — "불러오기 실패 · [다시 시도]" 한 줄 (ops #15)
 *
 * 책임:
 *  - API 실패를 실제 0건("데이터 없음")과 구분해 보인다. 문구는 용어 기준표 #14(불러오기 실패).
 *  - [다시 시도]는 호출처가 준 onRetry 를 부른다. 보통 sse-store.markResync — 대시보드 목록·통계·세션 상세가
 *    같은 신호로 다시 읽는다(재연결 뒤 다시 읽기와 같은 경로).
 *
 * 의존성: react-i18next(ui:load-failed.*). 모양은 assets/css/state.css .load-failed.
 *
 * 호출 흐름: BrowseLayout 최근 요청 표 빈 행 / Sidebar SessionList 빈 행 / ObsPanel 카드 / 세션 상세 → <LoadFailed onRetry/>.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';

export function LoadFailed({ onRetry }: { onRetry?: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <span className="load-failed" role="status" data-tip={t('ui:load-failed.tip')}>
      <span className="load-failed-text">{t('ui:load-failed.message')}</span>
      {onRetry ? (
        <button type="button" className="load-failed-retry" onClick={onRetry}>
          {t('ui:load-failed.retry')}
        </button>
      ) : null}
    </span>
  );
}
