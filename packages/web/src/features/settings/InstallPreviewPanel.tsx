/**
 * features/settings/InstallPreviewPanel.tsx — 연동 설치 미리보기와 되돌리기 확인 (E2·프록시)
 *
 * 책임: 사용자 파일을 고치는 설치(이벤트 수집 훅·API 사용량 프록시·연동 다시 설치)를 누르면 바로 쓰지 않고,
 *   바뀌는 곳을 먼저 보여 주는 창(주 화면 v4 [고치기] 미리보기 — 한 문장 → 되돌릴 수 있나 → 버튼 → 접힌 목록 → 접힌 원문).
 *   다시 설치는 두 칸(훅·프록시)을 한 번에 보이고 [적용] 하나로 둘 다 한다.
 *   - 훅 칸: Claude Code 설정 파일에서 바뀌는 이벤트와 "추가"·"바꿈", 다른 도구가 단 훅이 지워지면 경고.
 *     설정 파일이 깨져 있으면(unreadable) 설치할 수 없다고 알리고 [적용] 을 막는다 — 직접 고친 뒤 다시 누른다.
 *   - 프록시 칸: 셸 설정 파일에서 spyglass 블록을 더하는지·바꾸는지, 마커 밖 예전 claude() 함수가 남았는지.
 *   - 줄 단위 비교(- 지워짐 / + 생김)와 파일 위치는 "원문 비교와 파일 위치" 를 펼쳐야 보인다(가리기면 경로 가림).
 *   - [적용] 은 미리보기 지문을 함께 보낸다(그 사이 파일이 바뀌면 서버가 쓰지 않는다 — fix-actions).
 *   UndoConfirm 은 [되돌리기] 를 누른 뒤 한 번 더 확인하는 칸이다(설치 뒤 바꾼 내용도 함께 돌아가므로).
 *
 * 의존성: 데이터는 SettingsSheet 가 받아 넘긴다. 문구는 ui:settings-view.sheet.preview·proxy-preview·undo·proxy-undo.
 *
 * @module features/settings/InstallPreviewPanel
 */
import { useEffect, useId, useRef, type ReactElement } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { copyTarget } from '../../lib/copy-target';
import { ShellIcon } from '../../app/shell/ShellIcon';
import type { HookPreviewData, ProxyPreviewData } from './types';
import { useReturnFocus } from '../../lib/use-return-focus';
import { useTheme } from '../../themes/theme-store';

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

/** Claude Code 설정 파일 위치(훅 미리보기 응답에 경로가 없다 — 서버 settings/hook-install.ts 가 쓰는 곳). 번역하지 않는 값. */
const CLAUDE_SETTINGS_PATH = '~/.claude/settings.json';
const F = 'ui:fix';

/** 목록의 바뀜 종류 문구 — 리터럴로 둬 언어리소스 검사가 찾는다. removed 는 은퇴 이벤트(Worktree)가 통째로 빠질 때. */
const KIND_KEYS: Readonly<Record<string, string>> = {
  added: 'ui:settings-view.sheet.preview.kind-added',
  replaced: 'ui:settings-view.sheet.preview.kind-replaced',
  removed: 'ui:settings-view.sheet.preview.kind-removed',
};

/**
 * 훅 칸 요약 문장 — 등록(n)과 옛 워크트리 훅 정리(m)를 나눠 센다.
 *   m 은 서버 diff.retired(은퇴 이벤트 중 spyglass 훅을 지운 것)다. kind 'removed' 만 세면 다른 도구 훅이 남아
 *   '바꿈' 인 이벤트가 빠진다. n = 바뀌는 이벤트 중 은퇴 이벤트가 아닌 것. changed = 접기 제목의 바뀌는 이벤트 수.
 */
export function hookSummary(data: HookPreviewData): { sentenceKey: string; n: number; m: number; changed: number } {
  const changed = data.changes.filter((c) => c.kind !== 'unchanged');
  const retired = new Set(data.diff.retired ?? []);
  const m = changed.filter((c) => retired.has(c.event)).length;
  const n = changed.length - m;
  const sentenceKey = m === 0 ? SENTENCE_KEYS.register : n === 0 ? SENTENCE_KEYS.retired : SENTENCE_KEYS.mixed;
  return { sentenceKey, n, m, changed: changed.length };
}

/** 미리보기가 옛 워크트리 훅 정리만인가 — 창 제목·되돌리기 단추 이름·결과 문구를 옛 훅 기준으로 고른다(C11 W1·W3·W4). */
export function isRetiredOnly(data: HookPreviewData | null | undefined): boolean {
  if (!data || data.noop) return false;
  const { n, m } = hookSummary(data);
  return n === 0 && m > 0;
}

/**
 * 창 안 "되돌릴 수 있나" 안내가 가리키는 단추 이름 키 — 적용 뒤 진단 카드에 실제로 생기는 단추와 같아야 한다(C11 W3).
 * SettingsSheet 의 되돌리기 단추가 같은 키를 쓴다. 리터럴로 둬 언어리소스 검사가 찾는다.
 */
export const UNDO_BUTTON_KEYS = {
  hooks: 'ui:settings-view.sheet.undo.button',
  retired: 'ui:settings-view.sheet.retired-undo.button',
  proxy: 'ui:settings-view.sheet.proxy-undo.button',
} as const;

/** 파일이 없을 때 서버가 주는 지문(server settings/backup-history MISSING_FINGERPRINT). */
const NO_FILE = 'missing';

/** 요약 문장 키 — 리터럴로 둬 언어리소스 검사가 찾는다. */
const SENTENCE_KEYS = {
  register: 'ui:fix.hook-sentence',
  mixed: 'ui:fix.hook-sentence-mixed',
  retired: 'ui:fix.hook-sentence-retired',
} as const;

/** 훅 칸 — 한 문장(굵게) + 경고. 목록·원문은 버튼 아래 접힘(FixFolds). */
function HookBlock({ t, data }: { t: T; data: HookPreviewData }): ReactElement {
  const changed = data.changes.filter((c) => c.kind !== 'unchanged');
  const summary = hookSummary(data);
  const foreign = changed.flatMap((c) => c.foreignRemoved.map((line) => `${c.event}: ${line}`));
  return (
    <div className="fix-block" data-hook-section>
      <p className="fix-sentence">
        <b>{data.noop ? <span data-preview-noop>{t(`${P}.noop`)}</span> : t(summary.sentenceKey, { n: summary.n, m: summary.m, count: summary.n || summary.m })}</b>
      </p>
      {data.unreadable && <p className="fix-warn" data-preview-unreadable><ShellIcon name="warn" />{t(`${P}.unreadable`)}</p>}
      {data.diff.spyglassDir !== 'unchanged' && (
        <p className="fix-note" data-preview-dir>{t(`${P}.dir`, { path: data.diff.spyglassDirAfter })}</p>
      )}
      {foreign.length > 0 && (
        <div className="fix-warn" data-preview-foreign>
          <ShellIcon name="warn" />
          <div>
            {t(`${P}.foreign`, { n: foreign.length, count: foreign.length })}
            <ul>{foreign.map((line) => <li key={line}><code>{line}</code></li>)}</ul>
          </div>
        </div>
      )}
    </div>
  );
}

/** 프록시 칸 — 한 문장(굵게) + 무엇을 하나 + 경고. */
function ProxyBlock({ t, data }: { t: T; data: ProxyPreviewData }): ReactElement {
  const what = data.noop
    ? t(`${PP}.noop`)
    : data.action === 'replaced'
      ? t(`${PP}.replaced`)
      : data.existed
        ? t(`${PP}.appended`)
        : t(`${PP}.created`);
  return (
    <div className="fix-block" data-proxy-section data-action={data.action}>
      {!data.noop && <p className="fix-sentence"><b>{t(`${F}.proxy-sentence`)}</b></p>}
      <p className="fix-note" data-proxy-what>{what}</p>
      {data.legacyUnmarked && <p className="fix-warn" data-proxy-legacy><ShellIcon name="warn" />{t(`${PP}.legacy`)}</p>}
    </div>
  );
}

/** 접힌 목록 + 접힌 원문 비교·파일 위치(시안 순서: 버튼 다음). 가리기가 켜져 있으면 경로 대신 "경로 가림". */
function HookFolds({ t, data, masked }: { t: T; data: HookPreviewData; masked: boolean }): ReactElement | null {
  const changed = data.changes.filter((c) => c.kind !== 'unchanged');
  if (changed.length === 0) return null;
  return (
    <>
      <details className="fold">
        <summary><ShellIcon name="chevron-right" />{t(`${F}.hook-list`, { n: changed.length, count: changed.length })}</summary>
        <ul className="fix-events">
          {changed.map((c) => (
            <li key={c.event} data-change={c.event} data-kind={c.kind}>
              <code>{c.event}</code>{' '}
              <span className="fix-kind">{t(KIND_KEYS[c.kind] ?? KIND_KEYS.replaced)}</span>
            </li>
          ))}
        </ul>
      </details>
      <details className="fold hook-preview-diff">
        <summary><ShellIcon name="chevron-right" />{t(`${F}.raw`)}</summary>
        <p className="fix-path data-num" {...copyTarget({ path: CLAUDE_SETTINGS_PATH }, masked)}>{masked ? t(`${F}.path-masked`) : CLAUDE_SETTINGS_PATH}</p>
        <pre>{diffText(data)}</pre>
      </details>
    </>
  );
}

function ProxyFolds({ t, data, masked }: { t: T; data: ProxyPreviewData; masked: boolean }): ReactElement | null {
  if (data.noop) return null;
  return (
    <>
      <details className="fold">
        <summary><ShellIcon name="chevron-right" />{t(`${F}.proxy-list`, { n: data.added.length, count: data.added.length })}</summary>
        <pre className="fix-lines">{data.added.join('\n')}</pre>
      </details>
      <details className="fold hook-preview-diff">
        <summary><ShellIcon name="chevron-right" />{t(`${F}.raw`)}</summary>
        <p className="fix-path data-num" {...copyTarget({ path: data.profilePath }, masked)}>{masked ? t(`${F}.path-masked`) : data.profilePath}</p>
        <pre>{proxyDiffText(data)}</pre>
      </details>
    </>
  );
}

export interface InstallPreviewPanelProps {
  t: T;
  /** 보일 칸 — undefined 면 그 칸 없음. null 이면 불러오는 중. */
  hook?: HookPreviewData | null;
  proxy?: ProxyPreviewData | null;
  /** 되돌리기 단추가 있는 곳의 이름. 없으면 옛 설정의 「진단」 카드. */
  place?: string;
  busy: boolean;
  /** 적용이 실패했을 때 이유 — 창을 닫지 않고 안에 보인다(인터랙션 표 "실패하면 창 안에 이유"). */
  error?: string | null;
  onApply: () => void;
  onCancel: () => void;
}

/**
 * [고치기] 미리보기 창(주 화면 v4 ST-1 · C-9 · AS-25, 시안 review-v4.js repairDialog()).
 * 순서: 제목 → 무엇을 하는지 한 문장 → 되돌릴 수 있나 → [취소]·[적용] → 접힌 목록 → 접힌 원문 비교·파일 위치.
 * 적용 중에는 [적용] 이 "적용 중" 으로 흐려지고, 실패하면 이유가 창 안에 남는다. Esc·바깥(배경) 누르기·[취소] 로 닫는다(적용 중 제외).
 */
export function InstallPreviewPanel({ t, hook, proxy, place, busy, error = null, onApply, onCancel }: InstallPreviewPanelProps): ReactElement {
  const loading = hook === null || proxy === null;
  // 깨진 settings.json 은 서버도 쓰지 않는다(409). 다시 설치도 훅부터 하므로 같이 막는다.
  const blocked = hook?.unreadable === true;
  const [masked] = usePrivacyMask();
  const titleId = useId();
  const { attributes } = useTheme();
  const cancelRef = useRef<HTMLButtonElement>(null);
  // 닫히면(Esc·[취소]·바깥 누르기·적용 끝) 초점을 연 [고치기] 단추로(5.0.0 #4 — 예전엔 상단 줄로 빠졌다).
  useReturnFocus();
  const retiredOnly = proxy === undefined && isRetiredOnly(hook);
  const titleKey = hook !== undefined && proxy !== undefined
    ? `${F}.title-both`
    : proxy !== undefined ? `${F}.title-proxy` : retiredOnly ? `${F}.title-retired` : `${F}.title-hooks`;
  const allNoop = (!hook || hook.noop) && (!proxy || proxy.noop);
  // 되돌리기 단추는 진단 카드에 생긴다 — 안내 문장이 그 자리와 단추 이름을 그대로 말한다.
  const card = place ?? t('ui:settings-view.sheet.diagnostics-title');
  const hookUndoKey = retiredOnly ? UNDO_BUTTON_KEYS.retired : UNDO_BUTTON_KEYS.hooks;
  const undoKeys: string[] = [];
  // 새로 만드는 파일은 백업이 없어 되돌리기 단추도 생기지 않는다.
  if (hook !== undefined && hook?.fingerprint !== NO_FILE) undoKeys.push(hookUndoKey);
  if (proxy !== undefined && proxy?.existed !== false) undoKeys.push(UNDO_BUTTON_KEYS.proxy);
  const made = hook?.fingerprint === NO_FILE || proxy?.existed === false;
  const undoNote = [
    made ? t(`${F}.new-note`) : '',
    undoKeys.length === 2 ? t(`${F}.undo-note-both`, { card, hooks: t(undoKeys[0]), proxy: t(undoKeys[1]) })
      : undoKeys.length === 1 ? t(`${F}.undo-note`, { card, button: t(undoKeys[0]) }) : '',
  ].filter(Boolean).join(' ');

  useEffect(() => { cancelRef.current?.focus(); }, []);
  useScreenEffect(() => {
    // capture — 전역 Esc 체인(상세 닫기 등)보다 먼저 받아 창만 닫는다.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || busy) return;
      e.stopPropagation(); e.preventDefault();
      onCancel();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, onCancel]);

  return (
    <div className="fix-overlay" data-fix-overlay onPointerDown={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
      <div className="fix-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} data-install-preview {...attributes}>
        <h2 id={titleId}>{t(titleKey)}</h2>
        {loading && <p className="fix-note">{t('ui:settings-view.loading')}</p>}
        {hook && <HookBlock t={t} data={hook} />}
        {proxy && <ProxyBlock t={t} data={proxy} />}
        {!loading && !allNoop && <p className="fix-undo" data-undo-note={undoKeys.join(' ')}><ShellIcon name="ok" />{undoNote}</p>}
        {error && <p className="fix-error" role="alert" data-preview-error><ShellIcon name="error" />{error}</p>}
        <div className="fix-actions">
          <button ref={cancelRef} type="button" className="control quiet" data-preview-cancel disabled={busy} onClick={onCancel}>
            <ShellIcon name="close" /><span>{t(`${P}.cancel`)}</span>
          </button>
          <button type="button" className="control primary" data-preview-apply disabled={loading || busy || blocked} onClick={onApply}>
            <ShellIcon name="ok" /><span>{busy ? t('ui:settings-view.sheet.action.working') : t(`${P}.apply`)}</span>
          </button>
        </div>
        {hook && <HookFolds t={t} data={hook} masked={masked} />}
        {proxy && <ProxyFolds t={t} data={proxy} masked={masked} />}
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
  /** 되돌릴 지점이 옛 워크트리 훅 정리였나(훅만) — 확인 문구를 "옛 워크트리 훅을 지우기 전" 으로(C11 W3). */
  retired?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function UndoConfirm({ t, kind, when, busy, retired = false, onConfirm, onCancel }: UndoConfirmProps): ReactElement {
  useReturnFocus();
  // 키는 통째로 적는다 — 언어리소스 미사용 검사가 정확한 키로 읽는다.
  // 옛 워크트리 훅 되돌리기는 한 줄 한 정보 세 줄(C11 W3): 되돌릴 지점 / 그 뒤 변경도 돌아감 / 지금 파일 백업.
  const lines = kind === 'proxy'
    ? [t('ui:settings-view.sheet.proxy-undo.confirm', { when })]
    : retired
      ? [
          t('ui:settings-view.sheet.retired-undo.confirm', { when }),
          t('ui:settings-view.sheet.retired-undo.confirm-after'),
          t('ui:settings-view.sheet.retired-undo.confirm-backup'),
        ]
      : [t('ui:settings-view.sheet.undo.confirm', { when })];
  const apply = kind === 'proxy' ? t('ui:settings-view.sheet.proxy-undo.apply') : t('ui:settings-view.sheet.undo.apply');
  return (
    <div className="hook-preview" data-undo-confirm={kind} role="group" aria-label={apply}>
      <div className="hook-preview-note">
        {lines.map((line, i) => <p className="hook-preview-note-line" key={i}>{line}</p>)}
      </div>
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
  useReturnFocus();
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
