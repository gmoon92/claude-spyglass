/**
 * features/settings/HookPreviewPanel.tsx — 훅 설치 미리보기와 되돌리기 확인 (E2)
 *
 * 책임: 훅 설치(고치기·연동 다시 설치)를 누르면 바로 쓰지 않고, Claude Code 설정 파일에서 바뀌는 곳을 먼저 보여 준다.
 *   - 이벤트별 "추가"·"바꿈" 과, 다른 도구가 단 훅이 지워지면 그 줄을 경고로 따로 보인다.
 *   - 줄 단위 비교(- 지워짐 / + 생김)는 "바뀌는 내용 보기" 를 펼쳐야 보인다.
 *   - [적용] 은 미리보기 지문을 함께 보낸다(그 사이 파일이 바뀌면 서버가 쓰지 않는다 — fix-actions).
 *   HookUndoConfirm 은 [되돌리기] 를 누른 뒤 한 번 더 확인하는 칸이다(설치 뒤 바꾼 내용도 함께 돌아가므로).
 *
 * 의존성: 데이터는 SettingsSheet 가 받아 넘긴다(hooks-api.hookPreview). 문구는 ui:settings-view.sheet.preview·undo.
 *
 * @module features/settings/HookPreviewPanel
 */
import type { ReactElement } from 'react';
import type { HookPreviewData } from './types';

type T = (key: string, vars?: Record<string, unknown>) => string;

const P = 'ui:settings-view.sheet.preview';
const U = 'ui:settings-view.sheet.undo';

/** 펼친 비교 칸의 본문 — 바뀌는 이벤트마다 이름 줄 + `- 지워지는 줄` + `+ 생기는 줄`. */
export function diffText(data: HookPreviewData): string {
  return data.changes
    .filter((c) => c.kind !== 'unchanged')
    .map((c) => [c.event, ...c.removed.map((l) => `- ${l}`), ...c.added.map((l) => `+ ${l}`)].join('\n'))
    .join('\n\n');
}

export interface HookPreviewPanelProps {
  t: T;
  /** null 이면 불러오는 중. */
  data: HookPreviewData | null;
  busy: boolean;
  onApply: () => void;
  onCancel: () => void;
}

export function HookPreviewPanel({ t, data, busy, onApply, onCancel }: HookPreviewPanelProps): ReactElement {
  const changed = data?.changes.filter((c) => c.kind !== 'unchanged') ?? [];
  const foreign = changed.flatMap((c) => c.foreignRemoved.map((line) => `${c.event}: ${line}`));
  const dirChanged = !!data && data.diff.spyglassDir !== 'unchanged';
  return (
    <div className="hook-preview" data-hook-preview role="group" aria-label={t(`${P}.title`)}>
      <div className="hook-preview-title">{t(`${P}.title`)}</div>
      {!data && <div className="hook-preview-note">{t('ui:settings-view.loading')}</div>}
      {data?.unreadable && (
        <div className="hook-preview-warn" data-preview-unreadable>{t(`${P}.unreadable`)}</div>
      )}
      {data?.noop && <div className="hook-preview-note" data-preview-noop>{t(`${P}.noop`)}</div>}
      {changed.length > 0 && (
        <ul className="hook-preview-events">
          {changed.map((c) => (
            <li key={c.event} data-change={c.event} data-kind={c.kind}>
              <code>{c.event}</code> <span className="hook-preview-kind">{t(`${P}.kind-${c.kind}`)}</span>
            </li>
          ))}
        </ul>
      )}
      {dirChanged && <div className="hook-preview-note" data-preview-dir>{t(`${P}.dir`, { path: data.diff.spyglassDirAfter })}</div>}
      {foreign.length > 0 && (
        <div className="hook-preview-warn" data-preview-foreign>
          {t(`${P}.foreign`, { n: foreign.length })}
          <ul>
            {foreign.map((line) => <li key={line}><code>{line}</code></li>)}
          </ul>
        </div>
      )}
      {changed.length > 0 && (
        <details className="hook-preview-diff">
          <summary>{t(`${P}.show-diff`)}</summary>
          <pre>{diffText(data!)}</pre>
        </details>
      )}
      {data && !data.noop && <div className="hook-preview-note">{t(`${P}.backup-note`)}</div>}
      <div className="hook-preview-actions">
        <button
          type="button"
          className="settings-action-btn settings-action-primary"
          data-hook-apply
          disabled={!data || busy}
          onClick={onApply}
        >
          {busy ? t('ui:settings-view.sheet.action.working') : t(`${P}.apply`)}
        </button>
        <button type="button" className="settings-action-btn settings-action-secondary" data-hook-cancel disabled={busy} onClick={onCancel}>
          {t(`${P}.cancel`)}
        </button>
      </div>
    </div>
  );
}

export interface HookUndoConfirmProps {
  t: T;
  /** 설치 시각(문구용, 이미 사람이 읽는 형태). */
  when: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function HookUndoConfirm({ t, when, busy, onConfirm, onCancel }: HookUndoConfirmProps): ReactElement {
  return (
    <div className="hook-preview" data-hook-undo-confirm role="group" aria-label={t(`${U}.button`)}>
      <div className="hook-preview-note">{t(`${U}.confirm`, { when })}</div>
      <div className="hook-preview-actions">
        <button type="button" className="settings-action-btn settings-action-primary" data-hook-undo-apply disabled={busy} onClick={onConfirm}>
          {busy ? t('ui:settings-view.sheet.action.working') : t(`${U}.apply`)}
        </button>
        <button type="button" className="settings-action-btn settings-action-secondary" disabled={busy} onClick={onCancel}>
          {t(`${P}.cancel`)}
        </button>
      </div>
    </div>
  );
}
