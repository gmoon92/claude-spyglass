/**
 * features/update/UpdateDialog.tsx — 업데이트 확인 창 하나(update-flow-plan 5절). 옛 UpdateModal 을 대신한다.
 *
 * 책임: UpdateInfo.state 로 세 화면을 보인다.
 *  - 확인(available): 제목 "새 버전 {tag} 로 업데이트할 수 있습니다" — 이미 설치된 경우도 같은 제목("설치됨" 이라는 말을 쓰지 않는다).
 *    버전 줄, 바뀐 점 3줄 + 전체 보기, 다시 시작 안내, 활성 세션 주의 띠(열 때 미리 — 확인은 한 번), 주 버튼 + [나중에].
 *    주 버튼 이름은 행동 이름(지금 업데이트·명령 복사·다운로드 페이지 열기)이고 세션이 있어도 바뀌지 않는다.
 *  - 진행(installing): 단계 ① 내려받기 ② 설치 ③ 다시 시작(이미 설치된 경우 ③만). 창을 닫아도 계속된다.
 *  - 실패(failed): "업데이트하지 못했습니다 — 지금 버전은 그대로 쓸 수 있습니다" + 이유 + [다시 시도]·[명령 복사] + 접힌 자세히.
 *  - 첫 초점: 저절로 뜬 창(auto)은 [나중에], 사용자가 연 창은 주 버튼. Esc 는 어느 화면이든 onLater(기획 대장 결정 2026-12-11).
 *
 * 의존성: update-model(PrimaryKind·progressSteps), 디자인 시스템 아이콘, CSS badges.css(.update-modal*·.update-dialog*), 단추와 글꼴은 kit.css.
 * 호출 흐름: AppShell → useUpdateFlow → <UpdateDialog …controlled props />.
 */
import { memo, useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateFailReason, UpdateInfo } from '@spyglass/types';
import { Chevron, Refresh, StatusActive, StatusEnded, Warn } from '../../components/design-system/icons';
import { progressSteps, showTag, type PrimaryKind } from './update-model';
import type { ReleaseNotes } from './update-api';
import { useReturnFocus } from '../../lib/use-return-focus';
import { useFocusTrap } from '../../lib/use-focus-trap';
import { useTheme } from '../../themes/theme-store';
import '../../components/kit/kit.css';

export interface UpdateDialogProps {
  open: boolean;
  info: UpdateInfo;
  primary: PrimaryKind;
  inApp: boolean;
  /** 자동으로 열렸는가 — [나중에] 아래에 다시 여는 곳을 적고, 첫 초점이 [나중에]. */
  auto: boolean;
  notes: ReleaseNotes | null;
  copied: boolean;
  onPrimary: () => void;
  onLater: () => void;
  onCopyCommand: () => void;
}

/** 실패 이유 → 문구 키. 고정 표라 계약에 이유가 늘면 타입 검사가 잡는다. */
const REASON_KEY: Record<UpdateFailReason, string> = {
  'local-changes': 'ui:update.failed.reason.local-changes',
  'pull-failed': 'ui:update.failed.reason.pull-failed',
  'install-failed': 'ui:update.failed.reason.install-failed',
  'brew-failed': 'ui:update.failed.reason.brew-failed',
  'restart-timeout': 'ui:update.failed.reason.restart-timeout',
  other: 'ui:update.failed.reason.other',
};
const STEP_KEY = { download: 'ui:update.progress.download', install: 'ui:update.progress.install', restart: 'ui:update.progress.restart' } as const;

export const UpdateDialog = memo(function UpdateDialog(props: UpdateDialogProps): ReactElement | null {
  const { open, info, onLater } = props;
  const { t } = useTranslation();
  const visible = open && info.state !== 'none';
  // Esc = [나중에]. 캡처 단계에서 받아 멈춘다 — 앱 단축키(app/use-keyboard-shortcuts, document 버블 단계)가
  //   같은 Esc 로 뒤 화면의 상세를 닫거나 검색어를 지우지 않게 한다(SystemReminderChip 과 같은 방식).
  useEffect(() => {
    if (!visible) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onLater();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [visible, onLater]);
  if (!visible) return null;
  const tag = showTag(info.version);
  const title = info.state === 'installing'
    ? t('ui:update.progress.title', { tag })
    : info.state === 'failed'
      ? t('ui:update.failed.title')
      : t('ui:update.dialog.title', { tag });
  return (
    <DialogFrame state={info.state} onLater={onLater}>
      <button type="button" className="update-modal-close" aria-label={t('ui:update.dialog.close')} onClick={onLater}>
        <svg viewBox="0 0 12 12" width="12" height="12" fill="none" aria-hidden="true">
          <path d="M3 3L9 9M9 3L3 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <div className="update-modal-title" id="updateDialogTitle">{title}</div>
      {info.state === 'installing' ? <Progress {...props} /> : info.state === 'failed' ? <Failed {...props} /> : <Confirm {...props} />}
    </DialogFrame>
  );
});

/**
 * 창 틀 — 열릴 때 마운트되고 닫힐 때 빠진다(UpdateDialog 는 memo 로 늘 마운트돼 있어 훅을 여기 둔다).
 *  - 닫히면(Esc·바깥·[나중에]·[✕]) 초점을 연 단추로 돌린다(5.0.1 U1 — 예전엔 body 로 빠져 다음 Tab 이 전체 상태 단추부터).
 *  - 열린 동안 Tab 은 창 안에서만 돈다(5.0.1 U2 — 예전엔 6번째 Tab 에 상단 줄·레일로 나갔다).
 */
function DialogFrame({ state, onLater, children }: { state: UpdateInfo['state']; onLater: () => void; children: ReactNode }): ReactElement {
  const boxRef = useRef<HTMLDivElement>(null);
  const { attributes } = useTheme();
  // 저절로 떠서 연 단추가 없으면(열린 순간 초점이 body) 옆 메뉴 아래의 「새 버전이 있습니다」로. 다시 열 곳이다(app/window/SideMenu.tsx).
  useReturnFocus(() => document.querySelector<HTMLElement>('button[data-side-note="update"]'));
  useFocusTrap(boxRef);
  return (
    <div
      className="update-modal-overlay open update-dialog"
      data-state={state}
      onClick={(e) => { if (e.target === e.currentTarget) onLater(); }}
    >
      <div ref={boxRef} className="update-modal kit" role="dialog" aria-modal="true" aria-labelledby="updateDialogTitle" {...attributes}>
        {children}
      </div>
    </div>
  );
}

function Confirm({ info, primary, inApp, auto, notes, copied, onPrimary, onLater }: UpdateDialogProps): ReactElement {
  const { t } = useTranslation();
  const tag = showTag(info.version);
  const releaseUrl = notes?.url ?? info.releaseUrl;
  const showSessions = info.activeSessions > 0 && (primary === 'update' || primary === 'app');
  const laterFirst = auto || primary === 'none';
  const primaryLabel = primary === 'copy'
    ? (copied ? t('ui:update.dialog.copied') : t('ui:update.dialog.copy-command'))
    : primary === 'download'
      ? t('ui:update.dialog.download-page')
      : t('ui:update.dialog.update-now');
  return (
    <>
      <div className="update-modal-body">
        <p className="update-dialog-versions">{t('ui:update.dialog.versions', { current: showTag(info.current), tag })}</p>
        {info.pending === 'migration' ? <p className="update-modal-note">{t('ui:update.dialog.pending-migration')}</p> : null}
        {notes?.items.length || releaseUrl ? (
          <section className="update-dialog-notes" aria-label={t('ui:update.dialog.whats-new')}>
            {notes?.items.length ? (
              <>
                <div className="update-dialog-notes-head">{t('ui:update.dialog.whats-new')}</div>
                <ul className="update-dialog-notes-list">
                  {notes.items.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              </>
            ) : null}
            {releaseUrl ? (
              <a className="update-dialog-notes-link" href={releaseUrl} target="_blank" rel="noopener noreferrer">
                {t('ui:update.dialog.release-notes')} ↗
              </a>
            ) : null}
          </section>
        ) : null}
        {primary === 'update' ? <p className="update-modal-note">{t('ui:update.dialog.restart-note')}</p> : null}
        {primary === 'app' || (inApp && primary === 'download') ? (
          <p className="update-modal-note">{t('ui:update.dialog.restart-note-app')}</p>
        ) : null}
        {primary === 'copy' && info.command ? (
          <div className="update-modal-cmd-block">
            <code className="update-modal-cmd">{info.command}</code>
            <p className="update-modal-note">{t(info.action === 'app' ? 'ui:update.dialog.command-note-app' : 'ui:update.dialog.command-note')}</p>
          </div>
        ) : null}
        {showSessions ? (
          <div className="update-modal-warn" role="note">
            <Warn size={14} />
            <span>{t('ui:update.dialog.active-sessions', { count: info.activeSessions })}</span>
          </div>
        ) : null}
      </div>
      <div className="update-modal-actions">
        {/* 첫 초점: 저절로 뜬 창은 [나중에](하던 입력의 Enter 로 업데이트되지 않게), 사용자가 연 창은 주 버튼.
            주 버튼이 없으면 [나중에]. 대표 색(주 버튼 클래스)은 초점과 무관하다. */}
        <button type="button" className="kit-btn plain" onClick={onLater} autoFocus={laterFirst}>
          {t('ui:update.dialog.later')}
        </button>
        {primary !== 'none' ? (
          <button type="button" className="kit-btn main" onClick={onPrimary} autoFocus={!laterFirst}>
            {primaryLabel}
          </button>
        ) : null}
      </div>
      {auto ? <p className="update-dialog-hint">{t('ui:update.dialog.later-hint', { name: t('ui:window.update-available') })}</p> : null}
    </>
  );
}

function Progress({ info, onLater }: UpdateDialogProps): ReactElement {
  const { t } = useTranslation();
  const steps = progressSteps(info);
  const current = Math.max(0, steps.indexOf(info.phase ?? steps[0]));
  return (
    <>
      <div className="update-modal-body">
        <ol className="update-dialog-steps">
          {steps.map((step, i) => {
            const state = i < current ? 'done' : i === current ? 'current' : 'upcoming';
            return (
              <li key={step} className="update-dialog-step" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
                {state === 'done' ? <StatusActive size={12} /> : state === 'current' ? <Refresh size={12} className="update-dialog-spin" /> : <StatusEnded size={12} />}
                <span>{t(STEP_KEY[step])}</span>
              </li>
            );
          })}
        </ol>
        <p className="update-modal-note">{t('ui:update.progress.close-hint')}</p>
      </div>
      <div className="update-modal-actions">
        <button type="button" className="kit-btn plain" onClick={onLater}>
          {t('ui:update.dialog.close')}
        </button>
      </div>
    </>
  );
}

function Failed({ info, primary, copied, onPrimary, onLater, onCopyCommand }: UpdateDialogProps): ReactElement {
  const { t } = useTranslation();
  const reason = info.failure?.reason ?? 'other';
  const log = info.failure?.log ?? [];
  const canRetry = primary === 'update' || primary === 'app';
  return (
    <>
      <div className="update-modal-body">
        <p className="update-dialog-failed-body">{t('ui:update.failed.body', { current: showTag(info.current) })}</p>
        <div className="update-modal-warn" role="alert">
          <Warn size={14} />
          <span>{t(REASON_KEY[reason] ?? REASON_KEY.other)}</span>
        </div>
        {log.length ? (
          <details className="update-dialog-details">
            {/* 접힘 표시 — 브라우저 기본 삼각형 대신 공용 Chevron(5.0.0 #8). */}
            <summary><Chevron className="update-dialog-chevron" size={12} aria-hidden="true" />{t('ui:update.failed.details')}</summary>
            <pre>{log.join('\n')}</pre>
          </details>
        ) : null}
      </div>
      <div className="update-modal-actions">
        <button type="button" className="kit-btn plain" onClick={onLater}>
          {t('ui:update.dialog.close')}
        </button>
        {info.command ? (
          <button type="button" className="kit-btn plain" onClick={onCopyCommand}>
            {copied ? t('ui:update.dialog.copied') : t('ui:update.dialog.copy-command')}
          </button>
        ) : null}
        {canRetry ? (
          <button type="button" className="kit-btn main" onClick={onPrimary}>
            {t('ui:update.failed.retry')}
          </button>
        ) : null}
      </div>
    </>
  );
}
