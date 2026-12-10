/**
 * features/update/UpdateBands.tsx — 업데이트 흐름의 화면 위 띠 둘(update-flow-plan 5-4, 결정 9).
 *
 *  - 다시 시작하는 중: 서버가 내려간 동안 "다시 시작하는 중 — 잠시 후 저절로 다시 연결됩니다". 닫을 수 없다(저절로 사라진다).
 *  - 완료: 다시 시작 뒤 한 번 "v4.16.2 로 업데이트했습니다 · 바뀐 점 보기 ↗". 닫으면 서버에 본 버전을 기록해 다시 안 보인다.
 *
 * 디자인 시스템 .ds-banner[data-variant="info"] 를 쓴다(연결 실패 띠와 같은 부품, 뜻만 info).
 * 호출 흐름: AppShell → useUpdateFlow → <UpdateBands …/> (연결 실패 띠 아래, 본문 위).
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateInfo } from '@spyglass/types';
import { Info, Refresh } from '../../components/design-system/icons';
import { showTag } from './update-model';

export interface UpdateBandsProps {
  restarting: boolean;
  done: UpdateInfo['done'];
  doneUrl: string | null;
  onCloseDone: () => void;
}

export function UpdateBands({ restarting, done, doneUrl, onCloseDone }: UpdateBandsProps): ReactElement | null {
  const { t } = useTranslation();
  if (restarting) {
    return (
      <div className="ds-banner visible update-band" data-variant="info" role="status" data-band="restarting">
        <Refresh size={14} className="update-dialog-spin" />
        <span>{t('ui:update.progress.restart')}</span>
      </div>
    );
  }
  if (!done) return null;
  return (
    <div className="ds-banner visible update-band" data-variant="info" role="status" data-band="done">
      <Info size={14} />
      <span>{t('ui:update.done.title', { tag: showTag(done.to) })}</span>
      {doneUrl ? (
        <a className="update-band-link" href={doneUrl} target="_blank" rel="noopener noreferrer">
          {t('ui:update.done.whats-new')} ↗
        </a>
      ) : null}
      <button type="button" className="ds-banner-action" aria-label={t('ui:update.dialog.close')} onClick={onCloseDone}>
        <svg viewBox="0 0 12 12" width="10" height="10" fill="none" aria-hidden="true">
          <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
