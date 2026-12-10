/**
 * features/settings/InstallPreviewPanel.tsx — 연동 설치 미리보기와 되돌리기 확인 (E2·프록시)
 *
 * 책임: 사용자 파일을 고치는 설치(이벤트 수집 훅·API 사용량 프록시·연동 다시 설치)를 누르면 바로 쓰지 않고,
 *   바뀌는 곳을 먼저 보여 준다. 다시 설치는 두 칸(훅·프록시)을 한 번에 보이고 [적용] 하나로 둘 다 한다.
 *   - 훅 칸: Claude Code 설정 파일에서 바뀌는 이벤트와 "추가"·"바꿈", 다른 도구가 단 훅이 지워지면 경고.
 *     설정 파일이 깨져 있으면(unreadable) 설치할 수 없다고 알리고 [적용] 을 막는다 — 직접 고친 뒤 다시 누른다.
 *   - 프록시 칸: 셸 설정 파일에서 spyglass 블록을 더하는지·바꾸는지, 마커 밖 예전 claude() 함수가 남았는지.
 *   - 줄 단위 비교(- 지워짐 / + 생김)는 "바뀌는 내용 보기" 를 펼쳐야 보인다.
 *   - [적용] 은 미리보기 지문을 함께 보낸다(그 사이 파일이 바뀌면 서버가 쓰지 않는다 — fix-actions).
 *   UndoConfirm 은 [되돌리기] 를 누른 뒤 한 번 더 확인하는 칸이다(설치 뒤 바꾼 내용도 함께 돌아가므로).
 *
 * 의존성: 데이터는 SettingsSheet 가 받아 넘긴다. 문구는 ui:settings-view.sheet.preview·proxy-preview·undo·proxy-undo.
 *
 * @module features/settings/InstallPreviewPanel
 */
import type { ReactElement } from 'react';
import type { HookPreviewData, ProxyPreviewData } from './types';

type T = (key: string, vars?: Record<string, unknown>) => string;

const P = 'ui:settings-view.sheet.preview';
const PP = 'ui:settings-view.sheet.proxy-preview';

/** 훅 칸 비교 본문 — 바뀌는 이벤트마다 이름 줄 + `- 지워지는 줄` + `+ 생기는 줄`. */
export function diffText(data: HookPreviewData): string {
  return data.changes
    .filter((c) => c.kind !== 'unchanged')
    .map((c) => [c.event, ...c.removed.map((l) => `- ${l}`), ...c.added.map((l) => `+ ${l}`)].join('\n'))
    .join('\n\n');
}

/** 프록시 칸 비교 본문 — `- 지워지는 줄` + `+ 생기는 줄`. */
export function proxyDiffText(data: ProxyPreviewData): string {
  return [...data.removed.map((l) => `- ${l}`), ...data.added.map((l) => `+ ${l}`)].join('\n');
}

function HookSection({ t, data }: { t: T; data: HookPreviewData }): ReactElement {
  const changed = data.changes.filter((c) => c.kind !== 'unchanged');
  const foreign = changed.flatMap((c) => c.foreignRemoved.map((line) => `${c.event}: ${line}`));
  return (
    <div className="install-preview-section" data-hook-section>
      <div className="hook-preview-title">{t(`${P}.title`)}</div>
      {data.unreadable && <div className="hook-preview-warn" data-preview-unreadable>{t(`${P}.unreadable`)}</div>}
      {data.noop && <div className="hook-preview-note" data-preview-noop>{t(`${P}.noop`)}</div>}
      {changed.length > 0 && (
        <ul className="hook-preview-events">
          {changed.map((c) => (
            <li key={c.event} data-change={c.event} data-kind={c.kind}>
              <code>{c.event}</code>{' '}
              <span className="hook-preview-kind">{c.kind === 'added' ? t(`${P}.kind-added`) : t(`${P}.kind-replaced`)}</span>
            </li>
          ))}
        </ul>
      )}
      {data.diff.spyglassDir !== 'unchanged' && (
        <div className="hook-preview-note" data-preview-dir>{t(`${P}.dir`, { path: data.diff.spyglassDirAfter })}</div>
      )}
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
          <pre>{diffText(data)}</pre>
        </details>
      )}
      {!data.noop && <div className="hook-preview-note">{t(`${P}.backup-note`)}</div>}
    </div>
  );
}

function ProxySection({ t, data }: { t: T; data: ProxyPreviewData }): ReactElement {
  const what = data.noop
    ? t(`${PP}.noop`)
    : data.action === 'replaced'
      ? t(`${PP}.replaced`)
      : data.existed
        ? t(`${PP}.appended`)
        : t(`${PP}.created`);
  return (
    <div className="install-preview-section" data-proxy-section data-action={data.action}>
      <div className="hook-preview-title">{t(`${PP}.title`, { path: data.profilePath })}</div>
      <div className="hook-preview-note" data-proxy-what>{what}</div>
      {data.legacyUnmarked && <div className="hook-preview-warn" data-proxy-legacy>{t(`${PP}.legacy`)}</div>}
      {!data.noop && (
        <details className="hook-preview-diff">
          <summary>{t(`${P}.show-diff`)}</summary>
          <pre>{proxyDiffText(data)}</pre>
        </details>
      )}
      {!data.noop && <div className="hook-preview-note">{t(`${PP}.backup-note`)}</div>}
    </div>
  );
}

export interface InstallPreviewPanelProps {
  t: T;
  /** 보일 칸 — undefined 면 그 칸 없음. null 이면 불러오는 중. */
  hook?: HookPreviewData | null;
  proxy?: ProxyPreviewData | null;
  busy: boolean;
  onApply: () => void;
  onCancel: () => void;
}

export function InstallPreviewPanel({ t, hook, proxy, busy, onApply, onCancel }: InstallPreviewPanelProps): ReactElement {
  const loading = hook === null || proxy === null;
  // 깨진 settings.json 은 서버도 쓰지 않는다(409). 다시 설치도 훅부터 하므로 같이 막는다.
  const blocked = hook?.unreadable === true;
  return (
    <div className="hook-preview" data-install-preview role="group" aria-label={t(`${P}.apply`)}>
      {loading && <div className="hook-preview-note">{t('ui:settings-view.loading')}</div>}
      {hook && <HookSection t={t} data={hook} />}
      {proxy && <ProxySection t={t} data={proxy} />}
      <div className="hook-preview-actions">
        <button
          type="button"
          className="settings-action-btn settings-action-primary"
          data-preview-apply
          disabled={loading || busy || blocked}
          onClick={onApply}
        >
          {busy ? t('ui:settings-view.sheet.action.working') : t(`${P}.apply`)}
        </button>
        <button type="button" className="settings-action-btn settings-action-secondary" data-preview-cancel disabled={busy} onClick={onCancel}>
          {t(`${P}.cancel`)}
        </button>
      </div>
    </div>
  );
}

export interface UndoConfirmProps {
  t: T;
  /** 어느 설치를 되돌리는지 — data-undo-* 값. */
  kind: 'hooks' | 'proxy';
  /** 설치 시각(문구용, 이미 사람이 읽는 형태). */
  when: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function UndoConfirm({ t, kind, when, busy, onConfirm, onCancel }: UndoConfirmProps): ReactElement {
  // 키는 통째로 적는다 — 언어리소스 미사용 검사가 정확한 키로 읽는다.
  const text = kind === 'proxy'
    ? t('ui:settings-view.sheet.proxy-undo.confirm', { when })
    : t('ui:settings-view.sheet.undo.confirm', { when });
  const apply = kind === 'proxy' ? t('ui:settings-view.sheet.proxy-undo.apply') : t('ui:settings-view.sheet.undo.apply');
  return (
    <div className="hook-preview" data-undo-confirm={kind} role="group" aria-label={apply}>
      <div className="hook-preview-note">{text}</div>
      <div className="hook-preview-actions">
        <button type="button" className="settings-action-btn settings-action-primary" data-undo-apply={kind} disabled={busy} onClick={onConfirm}>
          {busy ? t('ui:settings-view.sheet.action.working') : apply}
        </button>
        <button type="button" className="settings-action-btn settings-action-secondary" disabled={busy} onClick={onCancel}>
          {t(`${P}.cancel`)}
        </button>
      </div>
    </div>
  );
}

export interface GraphRestartConfirmProps {
  t: T;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * 관계 그래프 [다시 시작] 확인 — 파일을 바꾸지 않으므로 미리보기 없이 무엇을 하는지 한 줄과 확인 버튼만.
 */
export function GraphRestartConfirm({ t, busy, onConfirm, onCancel }: GraphRestartConfirmProps): ReactElement {
  const apply = t('ui:settings-view.sheet.action.restart');
  return (
    <div className="hook-preview" data-graph-restart-confirm role="group" aria-label={apply}>
      <div className="hook-preview-note">{t('ui:settings-view.sheet.graph.restart-confirm')}</div>
      <div className="hook-preview-actions">
        <button type="button" className="settings-action-btn settings-action-primary" data-graph-restart-apply disabled={busy} onClick={onConfirm}>
          {busy ? t('ui:settings-view.sheet.action.working') : apply}
        </button>
        <button type="button" className="settings-action-btn settings-action-secondary" data-graph-restart-cancel disabled={busy} onClick={onCancel}>
          {t(`${P}.cancel`)}
        </button>
      </div>
    </div>
  );
}
