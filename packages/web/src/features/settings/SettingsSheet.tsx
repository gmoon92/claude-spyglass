/**
 * features/settings/SettingsSheet.tsx — 설정 한 장 (C1·C2·C4)
 *
 * 탭 4개(시스템 진단·연동·저장소·서버/로그)를 한 화면으로 합친다. 사용자가 볼 것은 셋뿐이다:
 *   업데이트됐나(버전 줄) / 설정 누락은 없나(연결 상태 3줄) / 문제면 무엇을 누르나(문제 줄의 고치기).
 *   정상이면 초록 줄 네 개와 "진단 정보 복사" 버튼 하나로 끝난다. 기술 정보는 "진단 정보 펼치기" 안에만 있다.
 *
 * 화면에서 고를 것을 없앤 항목(C2): 셸 선택(자동 감지 'auto' 고정)·보관 기간·포트 변경·스키마 버전·CAS·
 *   "전체 진단 다시 실행"(화면 진입·창 포커스·60초마다 저절로 다시 읽음). 값은 진단 정보에만 남는다.
 *
 * 구역 id(DOM 앵커): version·hooks·proxy·config — 상태 API fix 키 `settings#<구역>` 과 같은 이름이다.
 *   focusId 가 오면 그 줄로 스크롤한다(대시보드 한 줄에서 문제 칸을 눌러 들어온 경우).
 *
 * 데이터: 줄 판정은 상태 API(useStatus), 문제일 때만 보이는 줄·진단 정보·데이터 용량은 설정 API 묶음.
 *   설정 API 하나가 실패해도 나머지는 그린다(Promise.allSettled).
 *
 * 훅 설치(E2): 이벤트 수집 고치기·연동 다시 설치는 바로 쓰지 않고 미리보기(HookPreviewPanel)를 먼저 연다.
 *   [적용] 이 미리보기 지문을 보내 그 사이 바뀐 파일은 덮어쓰지 않는다. 설치 백업은 남고, 가장 최근 설치 전으로
 *   돌아가는 [훅 설치 되돌리기] 가 "문제가 있나요?" 칸에 보인다(되돌릴 것이 있을 때만).
 *
 * @module features/settings/SettingsSheet
 */
import { useCallback, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtRelative } from '../../lib/formatters';
import { formatBytes } from '../../lib/settings-format';
import { useVersionStore } from '../../stores/version-store';
import { buildDiagnosticSections, formatDiagnosticText, type DiagnosticSources } from './diagnostic-info';
import { defaultFixDeps, runFix, runHookUndo, type FixDeps, type FixResult, type InstallKind } from './fix-actions';
import { fetchGraphDbStatus, fetchProxyStatus, fetchSqliteInfo } from './graph-api';
import { fetchDiag, fetchHookUndo, fetchLogs, hookPreview, hookRestore } from './hooks-api';
import { HookPreviewPanel, HookUndoConfirm } from './HookPreviewPanel';
import type { HookPreviewData, HookProfile, HookUndoPoint } from './types';
import {
  conditionalLines,
  hooksLine,
  levelIcon,
  proxyLine,
  serverLine,
  versionLine,
  type SheetAction,
  type SheetLine,
} from './sheet-logic';
import { findStatusItem as findItem, useStatus } from '../../lib/status-api';
import { useAsyncResource } from './use-settings-diag';

/** 상태 API fix 키의 구역 이름 — 이 id 로 줄에 앵커를 단다. */
export const SETTINGS_SECTION_IDS = ['version', 'hooks', 'proxy', 'config'] as const;

export type DiagnosticBundle = Omit<DiagnosticSources, 'status'>;

/** 설정 API 묶음 — 하나가 실패해도 나머지는 쓴다. */
export async function fetchDiagnosticBundle(signal: AbortSignal): Promise<DiagnosticBundle> {
  const settle = <T,>(p: Promise<T>) => p.then((v) => v, () => null);
  const [diag, sqlite, ladybug, proxy, logs] = await Promise.all([
    settle(fetchDiag(signal)),
    settle(fetchSqliteInfo(signal)),
    settle(fetchGraphDbStatus(signal)),
    settle(fetchProxyStatus('auto', signal)),
    settle(fetchLogs(signal)),
  ]);
  return { diag, sqlite, ladybug, proxy, logs };
}

/** 훅 미리보기·되돌리기 서버 호출 — 테스트에서 가짜로 바꾼다. */
export interface HookDeps {
  preview: (profile: HookProfile) => Promise<HookPreviewData>;
  fetchUndo: (signal: AbortSignal) => Promise<HookUndoPoint | null>;
  restore: typeof hookRestore;
}

export const defaultHookDeps: HookDeps = { preview: hookPreview, fetchUndo: fetchHookUndo, restore: hookRestore };

/** 열린 미리보기 — 어느 줄(target)에서 어떤 설치(kind)를 하려는지. data=null 이면 불러오는 중. */
interface PreviewState {
  target: string;
  kind: InstallKind;
  data: HookPreviewData | null;
}

export interface SettingsSheetProps {
  onCopy: (text: string) => void;
  /** 처음 열 때 스크롤할 구역 id(location.hash). */
  focusId?: string;
  bundleFetcher?: (signal: AbortSignal) => Promise<DiagnosticBundle>;
  fixDeps?: FixDeps;
  hookDeps?: HookDeps;
  /** 업데이트 창 열기 — 기본은 AppShell 의 단일 업데이트 모달. */
  onOpenUpdate?: () => void;
  /** 진단 정보 텍스트 첫 줄용(테스트 고정). */
  now?: () => number;
}

const K = 'ui:settings-view.sheet';

type T = (key: string, vars?: Record<string, unknown>) => string;

function StatusLine({
  line,
  t,
  busy,
  result,
  onAction,
  children,
}: {
  line: SheetLine;
  t: T;
  busy: boolean;
  result?: FixResult;
  onAction: (line: SheetLine, action: SheetAction) => void;
  /** 줄 아래 붙는 칸(훅 미리보기). */
  children?: ReactNode;
}) {
  const { action } = line;
  return (
    <div className={`sheet-line sheet-line--${line.level}`} id={line.id} data-line={line.id}>
      <span className="sheet-line-icon" aria-hidden="true">{levelIcon(line.level)}</span>
      <span className="sheet-line-label">{t(line.labelKey, line.labelVars)}</span>
      <span className="sheet-line-message">
        {t(line.messageKey, line.messageVars)}
        {line.hintKey && <span className="sheet-line-hint"> · {t(line.hintKey, line.hintVars)}</span>}
      </span>
      {action && (
        <button
          type="button"
          className="sheet-line-action"
          data-fix={action.kind}
          disabled={busy}
          onClick={() => onAction(line, action)}
        >
          {busy ? t(`${K}.action.working`) : t(action.labelKey)}
        </button>
      )}
      {result && (
        <div className={`sheet-line-result sheet-line-result--${result.tone}`} role="status">
          {levelIcon(result.tone)} {t(result.key, result.vars)}
        </div>
      )}
      {children}
    </div>
  );
}

export function SettingsSheet({
  onCopy,
  focusId,
  bundleFetcher = fetchDiagnosticBundle,
  fixDeps = defaultFixDeps,
  hookDeps = defaultHookDeps,
  onOpenUpdate,
  now = Date.now,
}: SettingsSheetProps): ReactElement {
  const { t: tBase } = useTranslation();
  const t: T = (key, vars) => tBase(key, vars) as unknown as string;
  const openModal = useVersionStore((s) => s.openModal);
  const openUpdate = onOpenUpdate ?? openModal;

  // 다시 읽다 실패해도 줄이 사라지지 않게 이전 값을 둔다. 첫 읽기 실패(서버에 API 없음 등)는 data=null.
  const status = useStatus({ keepLastOnError: true });
  const bundle = useAsyncResource(bundleFetcher);
  const b = bundle.data;

  const undo = useAsyncResource(hookDeps.fetchUndo);
  const undoPoint = undo.data;

  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, FixResult>>({});
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [undoConfirm, setUndoConfirm] = useState(false);

  const recheck = useCallback(() => {
    status.refresh();
    bundle.refetch();
    undo.refetch();
  }, [status.refresh, bundle.refetch, undo.refetch]);

  // ── 줄 만들기 ───────────────────────────────────────────────────────────────
  const lines = useMemo(() => {
    const data = status.data;
    const version = findItem(data, 'version');
    const hooks = findItem(data, 'hooks');
    const proxy = findItem(data, 'proxy');
    const dataBytes = b?.sqlite?.dbSizeBytes != null
      ? b.sqlite.dbSizeBytes + (b.diag?.graph.cacheSizeBytes ?? 0)
      : null;
    return {
      version: version ? versionLine(version, fmtRelative) : null,
      connection: data
        ? [
            ...(hooks ? [hooksLine(hooks, fmtRelative)] : []),
            ...(proxy ? [proxyLine(proxy, fmtRelative)] : []),
            serverLine(findItem(data, 'disk'), findItem(data, 'config'), formatBytes, dataBytes),
          ]
        : [],
      extra: conditionalLines(b?.diag ?? null, b?.ladybug ?? null),
    };
  }, [status.data, b]);

  // ── 앵커로 스크롤 — 줄이 그려진 뒤 한 번 ─────────────────────────────────────
  const ready = !!status.data;
  useEffect(() => {
    if (!ready || !focusId) return;
    document.getElementById(focusId)?.scrollIntoView?.({ block: 'center' });
  }, [ready, focusId]);

  // ── 버튼 ────────────────────────────────────────────────────────────────────
  const runInstall = useCallback(
    async (resultId: string, kind: InstallKind, fingerprint?: string) => {
      setBusy(resultId);
      const r = await runFix(kind, fixDeps, { fingerprint });
      setResults((cur) => ({ ...cur, [resultId]: r }));
      setBusy(null);
      recheck();
    },
    [fixDeps, recheck],
  );

  /** 훅을 건드리는 설치는 미리보기부터. 미리보기를 못 받으면 쓰지 않고 실패 한 줄. */
  const openPreview = useCallback(
    async (target: string, kind: InstallKind) => {
      setPreview({ target, kind, data: null });
      setResults(({ [target]: _drop, ...rest }) => rest);
      try {
        const data = await hookDeps.preview('full');
        setPreview((cur) => (cur && cur.target === target ? { ...cur, data } : cur));
      } catch (err) {
        setPreview(null);
        const error = err instanceof Error ? err.message : String(err);
        setResults((cur) => ({ ...cur, [target]: { tone: 'error', key: `${K}.result.failed`, vars: { error } } }));
      }
    },
    [hookDeps],
  );

  const applyPreview = useCallback(async () => {
    if (!preview?.data) return;
    await runInstall(preview.target, preview.kind, preview.data.fingerprint);
    setPreview(null);
  }, [preview, runInstall]);

  const confirmUndo = useCallback(async () => {
    if (!undoPoint) return;
    setBusy('undo');
    const r = await runHookUndo(undoPoint.backupPath, hookDeps.restore);
    setResults((cur) => ({ ...cur, undo: r }));
    setUndoConfirm(false);
    setBusy(null);
    recheck();
  }, [undoPoint, hookDeps, recheck]);

  const onAction = useCallback(
    (line: SheetLine, action: SheetAction) => {
      if (action.kind === 'copy') onCopy(action.text ?? '');
      else if (action.kind === 'open-update') openUpdate();
      else if (action.kind === 'recheck') recheck();
      else if (action.kind === 'install-hooks') void openPreview(line.id, action.kind);
      else void runInstall(line.id, action.kind);
    },
    [onCopy, openUpdate, recheck, runInstall, openPreview],
  );

  const previewFor = (target: string) =>
    preview?.target === target ? (
      <HookPreviewPanel
        t={t}
        data={preview.data}
        busy={busy === target}
        onApply={() => void applyPreview()}
        onCancel={() => setPreview(null)}
      />
    ) : null;

  const sections = useMemo(
    () => buildDiagnosticSections({ status: status.data, ...(b ?? { diag: null, sqlite: null, ladybug: null, proxy: null, logs: null }) }),
    [status.data, b],
  );
  const copyDiagnostics = () =>
    onCopy(formatDiagnosticText(sections, now(), typeof navigator !== 'undefined' ? navigator.userAgent : ''));

  const renderLine = (line: SheetLine) => (
    <StatusLine
      key={line.id}
      line={line}
      t={t}
      busy={busy === line.id}
      result={results[line.id]}
      onAction={onAction}
    >
      {previewFor(line.id)}
    </StatusLine>
  );

  return (
    <div className="settings-sheet" data-testid="settings-sheet">
      <header className="settings-sheet-head">
        <h2 className="settings-title">{t('ui:settings-view.title')}</h2>
        <button type="button" className="settings-sheet-recheck" data-sheet-recheck onClick={recheck}>
          {t(`${K}.recheck`)}
        </button>
      </header>

      {!status.data && !status.loading && (
        <div className="sheet-line sheet-line--error" role="alert">
          <span className="sheet-line-icon" aria-hidden="true">{levelIcon('error')}</span>
          <span className="sheet-line-message">{t(`${K}.status-failed`)}</span>
        </div>
      )}
      {status.loading && <div className="settings-loading">{t('ui:settings-view.loading')}</div>}

      {lines.version && <section className="settings-sheet-section">{renderLine(lines.version)}</section>}

      {status.data && (
        <section className="settings-sheet-section" aria-labelledby="sheet-connection-title">
          <h3 className="settings-section-title" id="sheet-connection-title">{t(`${K}.connection-title`)}</h3>
          {lines.connection.map(renderLine)}
          {lines.extra.map(renderLine)}
        </section>
      )}

      <section className="settings-sheet-section" id="diagnostics" aria-labelledby="sheet-diagnostics-title">
        <h3 className="settings-section-title" id="sheet-diagnostics-title">{t(`${K}.diagnostics-title`)}</h3>
        <div className="settings-sheet-diag-actions">
          <button type="button" className="settings-action-btn settings-action-primary" data-copy-diagnostics onClick={copyDiagnostics}>
            {t(`${K}.copy-diagnostics`)}
          </button>
          {undoPoint && (
            <button
              type="button"
              className="settings-action-btn settings-action-secondary"
              data-hook-undo
              title={t(`${K}.undo.title`, { when: fmtRelative(undoPoint.createdAt) })}
              disabled={busy === 'undo'}
              onClick={() => setUndoConfirm(true)}
            >
              {t(`${K}.undo.button`)}
            </button>
          )}
        </div>
        {undoConfirm && undoPoint && (
          <HookUndoConfirm
            t={t}
            when={fmtRelative(undoPoint.createdAt)}
            busy={busy === 'undo'}
            onConfirm={() => void confirmUndo()}
            onCancel={() => setUndoConfirm(false)}
          />
        )}
        {results.undo && (
          <div className={`sheet-line-result sheet-line-result--${results.undo.tone}`} role="status" data-undo-result>
            {levelIcon(results.undo.tone)} {t(results.undo.key, results.undo.vars)}
          </div>
        )}
        <details className="settings-details settings-sheet-diag">
          <summary>{t(`${K}.show-diagnostics`)}</summary>
          {sections.map((s) => (
            <div key={s.title} className="settings-sheet-diag-group">
              <div className="settings-card-title">{s.title}</div>
              <dl>
                {s.rows.map(([k, v]) => (
                  <div key={k} className="settings-sheet-diag-row">
                    <dt>{k}</dt>
                    <dd><code>{v}</code></dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
          <div className="settings-sheet-reinstall" id="reinstall">
            <button
              type="button"
              className="settings-action-btn settings-action-secondary"
              data-fix="reinstall"
              disabled={busy === 'reinstall' || preview?.target === 'reinstall'}
              onClick={() => void openPreview('reinstall', 'reinstall')}
            >
              {busy === 'reinstall' ? t(`${K}.action.working`) : t(`${K}.action.reinstall`)}
            </button>
            {previewFor('reinstall')}
            {results.reinstall && (
              <div className={`sheet-line-result sheet-line-result--${results.reinstall.tone}`} role="status">
                {levelIcon(results.reinstall.tone)} {t(results.reinstall.key, results.reinstall.vars)}
              </div>
            )}
          </div>
        </details>
      </section>
    </div>
  );
}
