// features/dashboard/UpdateModal.tsx — 업데이트 확인 모달 (P4-09)
//
// 원본: index.html #updateModal(:866-946, 버전 비교 + 마이그레이션/local-changes 영역 + actions) +
//   version-check.js openModal/closeModal/doUpdate(:389-495, DOM-imperative 토글).
//   controlled `open` prop 으로 .open 토글을 선언적 도출(원본 classList.add/remove('open') 대체).
//
// 본 셸 범위(task TDD): 모달 토글 + 버전 비교(current→latest) + confirm/cancel/close 배선.
//   마이그레이션 결과 3분기·local-changes(409)·copy 위임은 별도 controlled 영역(props 주입)으로 후속 결선.
//   본 컴포넌트는 fetch/POST 를 직접 하지 않는다(doUpdate 오케스트레이션은 호출처/훅이 onConfirm 으로 주입).
//
// 레이어: features 컴포넌트(controlled, 무전역).
//
// 같은 버전 가드: 열린 채로 다른 곳에서 업데이트되거나 다시 확인해 현재 = 최신이 되면
//   (업데이트 진행 중·성공 메시지 표시 중이 아니면) 창을 열지 않고 onClose 로 닫는다.
//   버전은 배지(UpdateBadge)와 같이 'v' 를 붙여 보인다(현재 '4.15.0' 과 최신 태그 'v4.15.0' 이 섞이지 않게).

import { memo, useEffect, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { isSameVersion, normalizeTag } from './version-check-logic';

/** 표시용 버전 — 배지와 같이 'v' 접두. 값이 없으면 '—'. */
function showVersion(v: string | undefined): string {
  const n = normalizeTag(v);
  return n ? `v${n}` : '—';
}

export interface UpdateModalProps {
  /** 모달 가시성 — true 면 .open 모디파이어(원본 classList 토글 1:1). */
  open: boolean;
  /** 버전 비교 표시값. */
  currentVersion?: string;
  latestTag?: string;
  /** Update 확정(doUpdate 결선 — fetch POST 는 호출처/훅). */
  onConfirm: () => void;
  /** Cancel(closeModal 결선). */
  onCancel: () => void;
  /** 닫기(X / 배경 클릭 — closeModal 결선). */
  onClose: () => void;
  /** 에러/성공 메시지(doUpdate 결과 — 선택, 호출처 주입). */
  errorMessage?: string;
  successMessage?: string;
  /** doUpdate 진행 중 — confirm 버튼 비활성 + 라벨을 updating 으로 교체(중복 POST 방지). */
  busy?: boolean;
  /**
   * 프록시를 쓰는 활성 Claude 세션 수(서버가 확인을 요구했을 때만, B4). 있으면 재시작 동안 끊긴다는 안내를 보이고
   * 확정 버튼을 "그래도 업데이트" 로 바꾼다 — 누르면 호출처가 확인 값을 붙여 다시 요청한다.
   */
  activeSessions?: number;
}

/**
 * 업데이트 확인 모달 — #updateModal 1:1. open 으로 .open 토글.
 * memo: AppShell 로컬 state(connected/leftPanelHidden) 변화로부터 격리 — open/버전/콜백 불변 시 재렌더 생략.
 */
export const UpdateModal = memo(function UpdateModal({
  open, currentVersion, latestTag, onConfirm, onCancel, onClose, errorMessage, successMessage, busy, activeSessions,
}: UpdateModalProps): ReactElement {
  const askSessions = typeof activeSessions === 'number' && activeSessions > 0;
  const { t } = useTranslation();
  // 같은 버전이면 보여 줄 업데이트가 없다 — 진행 중·성공 메시지(재시작 대기)는 예외.
  const nothingToUpdate = isSameVersion(currentVersion, latestTag) && !busy && !successMessage;
  const visible = open && !nothingToUpdate;
  useEffect(() => {
    if (open && nothingToUpdate) onClose();
  }, [open, nothingToUpdate, onClose]);
  const overlayClass = `update-modal-overlay${visible ? ' open' : ''}`;
  return (
    <div
      className={overlayClass}
      role="dialog"
      aria-modal="true"
      aria-labelledby="updateModalTitle"
      // 배경(overlay 자체) 클릭 시 닫힘 — 원본 modal click === modal 1:1.
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="update-modal">
        <button
          type="button"
          className="update-modal-close"
          aria-label={t('ui:html.update-modal.close-aria', undefined) || 'Close'}
          onClick={onClose}
        >
          <svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true">
            <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        <div className="update-modal-title" id="updateModalTitle">
          {t('ui:html.update-modal.title', undefined) || 'Update available'}
        </div>
        <div className="update-modal-body">
          <div className="update-version-compare">
            <div className="update-version-cell">
              <span className="update-version-num">{showVersion(currentVersion)}</span>
              <span className="update-version-label">
                {t('ui:html.update-modal.current-version', undefined) || 'Current'}
              </span>
            </div>
            <span className="update-version-arrow" aria-hidden="true">→</span>
            <div className="update-version-cell update-version-cell--new">
              <span className="update-version-num">{showVersion(latestTag)}</span>
              <span className="update-version-label">
                {t('ui:html.update-modal.latest-version', undefined) || 'Latest'}
              </span>
            </div>
          </div>
          <p className="update-modal-note">
            {t('ui:html.update-modal.note', undefined) || 'The server will briefly restart after installation.'}
          </p>
          {askSessions ? (
            <div className="update-modal-warn" role="alert">
              {t('ui:html.update-modal.active-sessions', { count: activeSessions })}
            </div>
          ) : null}
        </div>
        <div className="update-modal-actions">
          <button type="button" className="update-modal-btn update-modal-btn-secondary" onClick={onCancel}>
            {t('ui:html.update-modal.cancel', undefined) || 'Cancel'}
          </button>
          <button
            type="button"
            className="update-modal-btn update-modal-btn-primary"
            onClick={onConfirm}
            disabled={busy}
            aria-busy={busy}
          >
            {busy
              ? (t('ui:html.update-modal.updating', undefined) || 'Updating…')
              : askSessions
                ? t('ui:html.update-modal.confirm-anyway')
                : (t('ui:html.update-modal.confirm', undefined) || 'Update')}
          </button>
        </div>
        {errorMessage ? <div className="update-modal-error">{errorMessage}</div> : null}
        {successMessage ? <div className="update-modal-success">{successMessage}</div> : null}
      </div>
    </div>
  );
});
