/**
 * features/update/UpdateBands.tsx — 업데이트 흐름의 화면 위 띠 둘(update-flow-plan 5-4, 결정 9 · 주 화면 v4 U-2)
 *
 *  - 다시 시작 중: 서버가 내려간 동안 "다시 시작 중 · 곧 다시 연결"(파랑, 닫을 수 없음 — 저절로 사라진다).
 *  - 완료: 다시 시작 뒤 한 번 "v4.18.0 업데이트 완료"(정상 색 + 확인 아이콘) + 바뀐 점 링크 + 닫기. 5초 뒤 저절로 닫힌다.
 *    닫히면(누르거나 5초) 서버에 본 버전을 기록해 다시 안 보인다(onCloseDone).
 *    U-2 관찰 "완료 띠가 경고처럼 보임" — 예전에는 info 띠(연결 실패와 같은 부품)였다. 시안 notice good 으로 바꿨다.
 *
 * 모양: 시안(허브 .claude/docs/design/spyglass-layout/review-v4.js bannerV4())의 .notice — shell.css.
 * 호출 흐름: AppShell → useUpdateFlow → <UpdateBands …/> (화면 칸 맨 위, 연결 실패 띠 아래).
 */
import { useEffect, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateInfo } from '@spyglass/types';
import { ShellIcon } from '../../app/shell/ShellIcon';
import { showTag } from './update-model';

/** 완료 띠가 저절로 닫히는 시간(ms) — 대응표 U-2 "5초 뒤 닫힘". */
export const DONE_BAND_MS = 5000;

export interface UpdateBandsProps {
  restarting: boolean;
  done: UpdateInfo['done'];
  doneUrl: string | null;
  onCloseDone: () => void;
}

export function UpdateBands({ restarting, done, doneUrl, onCloseDone }: UpdateBandsProps): ReactElement | null {
  const { t } = useTranslation();
  const showDone = !restarting && !!done;
  useEffect(() => {
    if (!showDone) return;
    const timer = window.setTimeout(onCloseDone, DONE_BAND_MS);
    return () => window.clearTimeout(timer);
  }, [showDone, onCloseDone]);

  if (restarting) {
    return (
      <div className="notice info" role="status" data-band="restarting">
        <ShellIcon name="pending" />
        <b>{t('ui:update.band.restarting')}</b>
        <small>{t('ui:update.band.reconnect')}</small>
      </div>
    );
  }
  if (!done) return null;
  return (
    <div className="notice good" role="status" data-band="done">
      <ShellIcon name="ok" />
      <b>{t('ui:update.band.done', { tag: showTag(done.to) })}</b>
      {doneUrl ? (
        <a className="notice-link" href={doneUrl} target="_blank" rel="noopener noreferrer">{t('ui:update.done.whats-new')}</a>
      ) : null}
      <button
        type="button"
        className="notice-close"
        aria-label={t('ui:update.dialog.close')}
        data-tip={t('ui:update.band.auto-close')}
        onClick={onCloseDone}
      >
        <ShellIcon name="close" />
      </button>
    </div>
  );
}
