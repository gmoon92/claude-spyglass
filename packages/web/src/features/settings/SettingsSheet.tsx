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
 * 다시 읽기(C1): [다시 확인] 은 상태를 서버 캐시 없이 새로 판정하고(?fresh=1), 버전도 지금 다시 확인한다
 *   (version-store recheckNow — 조회가 끝나면 사이드바 배지와 이 줄이 같은 값으로 바뀐다). [고치기]·되돌리기 뒤에는
 *   버전은 두고 상태·묶음·되돌리기 지점만 새로 읽는다(서버도 설정을 바꾼 요청 뒤 상태 캐시를 비운다).
 *
 * 연동 설치(E2·프록시): 이벤트 수집·API 사용량 고치기와 연동 다시 설치는 바로 쓰지 않고 미리보기
 *   (InstallPreviewPanel)를 먼저 연다. 다시 설치는 훅·프록시 두 칸을 한 번에 보인다. [적용] 이 미리보기 지문을 보내
 *   그 사이 바뀐 파일은 덮어쓰지 않는다. 설치 백업은 남고, 가장 최근 설치 전으로 돌아가는 [훅 설치 되돌리기]·
 *   [프록시 설치 되돌리기] 가 "문제가 있나요?" 칸에 보인다(되돌릴 것이 있을 때만).
 *
 * @module features/settings/SettingsSheet
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { useScreenEffect, useWhenHidden } from '../../lib/screen-visible';
import { useBeforePaint } from '../../hooks/use-before-paint';
import { Globe } from '../../components/design-system/icons/Globe';
import { Refresh } from '../../components/design-system/icons/Refresh';
import { Copy } from '../../components/design-system/icons/Copy';
import { Chevron } from '../../components/design-system/icons/Chevron';
import { StatusLevelIcon } from '../../components/design-system/icons/StatusLevelIcon';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useTranslation } from 'react-i18next';
import { fmtClock, fmtRelative } from '../../lib/formatters';
import { formatBytes } from '../../lib/settings-format';
import { useVersionStore } from '../../stores/version-store';
import { buildDiagnosticSections, formatDiagnosticText, type DiagnosticSources } from './diagnostic-info';
import { defaultFixDeps, runFix, runHookUndo, type FixDeps, type FixOptions, type FixResult, type InstallKind } from './fix-actions';
import { fetchGraphDbStatus, fetchProxyStatus, fetchProxyUndo, fetchSqliteInfo, fetchStorageUsage, proxyPreview, proxyRestore } from './graph-api';
import { StorageSection } from './StorageSection';
import { CleanupDialog } from './CleanupDialog';
import { fetchCleanupJob, type CleanupJob } from './cleanup-api';
import { copyToClipboard } from '../../lib/clipboard';
import { SheetLineSkeletons } from './SettingsSkeleton';
import { storageRows, type StorageUsage } from './storage-logic';
import { fetchDiag, fetchHookUndo, fetchLogs, hookPreview, hookRestore } from './hooks-api';
import { GraphRestartConfirm, InstallPreviewPanel, UndoConfirm, UNDO_BUTTON_KEYS, isRetiredOnly } from './InstallPreviewPanel';
import type { HookPreviewData, HookProfile, HookUndoPoint, ProxyPreviewData, ProxyShell } from './types';
import {
  conditionalLines,
  hooksLine,
  primaryFixLine,
  proxyLine,
  serverLine,
  versionLine,
  type SheetAction,
  diagnosticLines,
  type SheetLine,
} from './sheet-logic';
import { findStatusItem as findItem, requestStatusRefresh, STATUS_VIEW, useStatus } from '../../lib/status-api';
import { useAsyncResource } from './use-settings-diag';
import { CardNote } from './CardNote';
import { StableFrame } from '../../components/StableFrame';
import { viewKey } from '../../stores/view-store';
import { LangSwitcher } from '../../components/LangSwitcher';
import { PrivacyGuard } from '../../components/PrivacyGuard';

/** 상태 API fix 키의 구역 이름 — 이 id 로 줄에 앵커를 단다. */
/** 오래된 기록 정리가 도는 동안 저장 공간을 다시 읽는 간격(ms) — 단계 표시(정리 중 n/3 단계). */
const CLEANUP_POLL_MS = 1_500;
/** 압축 절약을 서버가 아직 세는 중일 때 저장 공간을 다시 읽는 간격(ms) — 운영 사본에서 6~20초 걸린다. */
const CAS_POLL_MS = 3_000;
/** 이동해 온 줄 강조 시간(ms) — 시안 flashTo 1.4초. */
const FLASH_MS = 1400;
/** 자료가 다 온 뒤 자리를 더 맞추지 않기까지(ms). */
const SETTLE_MS = 300;
/** 사용자가 직접 움직였다고 보는 입력 — 스크롤 막대를 끄는 것은 pointerdown 이다. */
const USER_MOVES = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;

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

/** 설치 미리보기·되돌리기 서버 호출(훅·프록시) — 테스트에서 가짜로 바꾼다. */
export interface PreviewDeps {
  hookPreview: (profile: HookProfile) => Promise<HookPreviewData>;
  fetchHookUndo: (signal: AbortSignal) => Promise<HookUndoPoint | null>;
  hookRestore: (backupPath: string) => Promise<unknown>;
  proxyPreview: (shell: ProxyShell) => Promise<ProxyPreviewData>;
  fetchProxyUndo: (signal: AbortSignal) => Promise<HookUndoPoint | null>;
  proxyRestore: (backupPath: string) => Promise<unknown>;
}

export const defaultPreviewDeps: PreviewDeps = {
  hookPreview,
  fetchHookUndo,
  hookRestore,
  proxyPreview,
  fetchProxyUndo,
  proxyRestore,
};

/** 설치가 어느 파일을 고치는지 — 미리보기 칸을 정한다. 그래프 엔진 설치는 사용자 파일을 고치지 않아 미리보기 없음. */
function touches(kind: InstallKind): { hooks: boolean; proxy: boolean } {
  return { hooks: kind === 'install-hooks' || kind === 'reinstall', proxy: kind === 'install-proxy' || kind === 'reinstall' };
}

/** 열린 미리보기 — 어느 줄(target)에서 어떤 설치(kind)를 하려는지. 칸 값 null = 불러오는 중, undefined = 칸 없음. */
interface PreviewState {
  target: string;
  kind: InstallKind;
  hook?: HookPreviewData | null;
  proxy?: ProxyPreviewData | null;
}

type UndoKind = 'hooks' | 'proxy';

export interface SettingsSheetProps {
  /** 머리 바로 아래 자리 — 알림·가리기·도움말(app/SettingsTools). */
  tools?: ReactNode;
  onCopy: (text: string) => void;
  /** 처음 열 때 스크롤할 구역 id(location.hash). */
  focusId?: string;
  /**
   * 이동마다 달라지는 값(location.key). 같은 #구역으로 다시 와도 그 줄을 다시 스크롤·강조한다
   * (5.0.0 #5 — 예전엔 focusId 가 그대로라 두 번째 누름부터 강조가 나오지 않았다).
   */
  focusNonce?: string;
  bundleFetcher?: (signal: AbortSignal) => Promise<DiagnosticBundle>;
  /** 저장 공간(GET /api/settings/storage) — 크기를 재느라 느릴 수 있어 다른 줄과 따로 읽는다. 테스트 주입용. */
  storageFetcher?: (signal: AbortSignal) => Promise<StorageUsage>;
  /** 오래된 기록 정리 작업 상태(GET /api/settings/storage/cleanup/job) — 테스트 주입용. */
  cleanupJobFetcher?: () => Promise<CleanupJob | null>;
  fixDeps?: FixDeps;
  previewDeps?: PreviewDeps;
  /** 업데이트 창 열기 — 기본은 AppShell 의 단일 업데이트 모달. */
  onOpenUpdate?: () => void;
  /** 진단 정보 텍스트 첫 줄용(테스트 고정). */
  now?: () => number;
  /** 버전 지금 다시 확인 — 기본은 AppShell 의 단일 버전 폴러(version-store recheckNow). 조회가 끝나면 끝난다. */
  recheckVersion?: () => Promise<void>;
}

const K = 'ui:settings-view.sheet';
const STORAGE_VIEW = viewKey('settings-storage');

/** 기본 버전 재확인 — 렌더마다 새 함수를 만들지 않게 모듈 수준에 둔다. */
const defaultRecheckVersion = (): Promise<void> => useVersionStore.getState().recheckNow();

type T = (key: string, vars?: Record<string, unknown>) => string;

/**
 * 옛 워크트리 훅만 지운 적용의 백업 경로 — 새로고침 뒤에도 그 지점이면 되돌리기 단추를 "옛 워크트리 훅 되돌리기" 로 부른다(C11 W3).
 * 서버 되돌리기 지점(hooks/undo)에는 무엇을 하다 만든 백업인지가 없다. 이 브라우저에서만 기억하는 편의값이라 못 읽으면 일반 이름.
 */
const RETIRED_BACKUP_STORAGE_KEY = 'spyglass.settings.retired-hook-backup';
function readRetiredBackup(): string | null {
  try { return localStorage.getItem(RETIRED_BACKUP_STORAGE_KEY); } catch { return null; }
}
function saveRetiredBackup(path: string): void {
  try { localStorage.setItem(RETIRED_BACKUP_STORAGE_KEY, path); } catch { /* 저장 못 해도 이번 화면에서는 맞다 */ }
}

/**
 * 결과 알림 한 칸 — 상태 아이콘(글자 기호 아님, C11 W1) + 결과 한 줄 + 있으면 다음 줄 안내(noteKey).
 * tabIndex -1: 적용 뒤 [고치기] 가 사라질 때 초점을 이 알림으로 옮긴다(C11 W2).
 */
function ResultNote({ result, t, ...attrs }: { result: FixResult; t: T } & Record<`data-${string}`, string>): ReactElement {
  return (
    <div className={`sheet-line-result sheet-line-result--${result.tone}`} role="status" tabIndex={-1} {...attrs}>
      <StatusLevelIcon level={result.tone} size={14} />
      <span data-result-text="">{t(result.key, result.vars)}</span>
      {result.noteKey && <span className="sheet-line-result-note" data-result-note="">{t(result.noteKey)}</span>}
    </div>
  );
}

function StatusLine({
  line,
  t,
  busy,
  result,
  onAction,
  primary = false,
  children,
}: {
  line: SheetLine;
  t: T;
  busy: boolean;
  /** 화면당 대표 색 단추 하나(S8 — primaryFixLine). */
  primary?: boolean;
  result?: FixResult;
  onAction: (line: SheetLine, action: SheetAction) => void;
  /** 줄 아래 붙는 칸(훅 미리보기). */
  children?: ReactNode;
}) {
  const { action } = line;
  return (
    <div className={`sheet-line sheet-line--${line.level}`} id={line.id} data-line={line.id}>
      <span className="sheet-line-icon" aria-hidden="true"><StatusLevelIcon level={line.level} /></span>
      <span className="sheet-line-label">{t(line.labelKey, line.labelVars)}</span>
      {/* 값 / 설명 두 칸 — 가운데점으로 잇지 않는다(5.0.0 설정 최소안 ①). */}
      <span className="sheet-line-message">{t(line.messageKey, line.messageVars)}</span>
      {line.hintKey && <span className="sheet-line-hint">{t(line.hintKey, line.hintVars)}</span>}
      {action && (
        <button
          type="button"
          className={`sheet-line-action${primary ? ' is-primary' : ''}`}
          data-fix={action.kind}
          disabled={busy}
          onClick={() => onAction(line, action)}
        >
          {busy ? t(`${K}.action.working`) : t(action.labelKey)}
        </button>
      )}
      {result && <ResultNote result={result} t={t} />}
      {children}
    </div>
  );
}

/**
 * 그 줄을 화면 가운데에 보이고 한 번 강조한다.
 * 줄은 제 자료가 온 뒤에야 그려지고 위 칸도 늦게 와 높이를 바꾸므로, 다 올 때까지(settled) 그릴 때마다 자리를 다시 맞춘다.
 * 사용자가 그사이 움직이면 그만둔다 — 보던 곳에서 끌어오지 않는다.
 */
function useJumpTo(id: string | undefined, nonce: string | undefined, settled: boolean): void {
  const jump = useRef<{ id: string; nonce: string | undefined; done: boolean; flashed: boolean } | null>(null);
  const flashTimer = useRef<number | undefined>(undefined);

  useBeforePaint(() => {
    if (!id) { jump.current = null; return undefined; }
    // 숨겼다 다시 보인 화면에서도 이 effect 가 돈다 — 같은 이동이면 보던 자리를 그대로 둔다.
    if (jump.current?.id !== id || jump.current.nonce !== nonce) jump.current = { id, nonce, done: false, flashed: false };
    const mine = jump.current;
    const stop = (): void => { mine.done = true; };
    for (const type of USER_MOVES) window.addEventListener(type, stop, { capture: true, passive: true });
    return () => { for (const type of USER_MOVES) window.removeEventListener(type, stop, { capture: true }); };
  }, [id, nonce]);

  useBeforePaint(() => {
    const mine = jump.current;
    if (!mine || mine.done) return;
    const el = document.getElementById(mine.id);
    if (!el) return;
    el.scrollIntoView?.({ block: 'center' });
    if (mine.flashed) return;
    mine.flashed = true;
    // 모양은 shell.css .is-flash. 이미 붙어 있으면 떼고 다시 그려야(offsetWidth 읽기) 애니메이션이 처음부터 다시 돈다.
    el.classList.remove('is-flash');
    void el.offsetWidth;
    el.classList.add('is-flash');
    window.clearTimeout(flashTimer.current); // 앞 강조의 끝이 이 강조를 지우지 않게
    flashTimer.current = window.setTimeout(() => el.classList.remove('is-flash'), FLASH_MS);
  });

  // 다시 열린 화면은 지난번에 다 온 상태로 시작해 곧바로 다시 읽는다 — 잠깐 기다려 그것까지 온 뒤에 끝낸다.
  useEffect(() => {
    if (!settled) return undefined;
    const timer = window.setTimeout(() => { if (jump.current?.flashed) jump.current.done = true; }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [id, nonce, settled]);
}

export function SettingsSheet({
  tools,
  onCopy,
  focusId,
  focusNonce,
  bundleFetcher = fetchDiagnosticBundle,
  storageFetcher = fetchStorageUsage,
  cleanupJobFetcher = fetchCleanupJob,
  fixDeps = defaultFixDeps,
  previewDeps = defaultPreviewDeps,
  onOpenUpdate,
  now = Date.now,
  recheckVersion = defaultRecheckVersion,
}: SettingsSheetProps): ReactElement {
  const { t: tBase } = useTranslation();
  const t: T = (key, vars) => tBase(key, vars) as unknown as string;
  const openModal = useVersionStore((s) => s.openModal);
  const openStoreUpdate = useCallback(() => openModal(false), [openModal]);
  const openUpdate = onOpenUpdate ?? openStoreUpdate;

  // 다시 읽다 실패해도 줄이 사라지지 않게 이전 값을 둔다. 첫 읽기 실패(서버에 API 없음 등)는 data=null.
  const status = useStatus({ keepLastOnError: true });
  const bundle = useAsyncResource(bundleFetcher, viewKey('settings-bundle'));
  const b = bundle.data;
  const storage = useAsyncResource(storageFetcher, STORAGE_VIEW);

  const hookUndo = useAsyncResource(previewDeps.fetchHookUndo, viewKey('settings-undo', 'hooks'));
  const proxyUndo = useAsyncResource(previewDeps.fetchProxyUndo, viewKey('settings-undo', 'proxy'));
  const undoPoints: Record<UndoKind, HookUndoPoint | null> = { hooks: hookUndo.data, proxy: proxyUndo.data };

  const [busy, setBusy] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, FixResult>>({});
  const [preview, setPreview] = useState<PreviewState | null>(null);
  /** [고치기] 창 안에 보일 적용 실패 이유. */
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [undoConfirm, setUndoConfirm] = useState<UndoKind | null>(null);
  // 옛 워크트리 훅만 지운 적용의 백업 — 지금 되돌리기 지점이 이것이면 단추·확인 문구를 옛 훅 기준으로(C11 W3).
  const [retiredBackup, setRetiredBackup] = useState<string | null>(readRetiredBackup);
  const hookUndoRetired = undoPoints.hooks != null && undoPoints.hooks.backupPath === retiredBackup;
  // 적용 성공으로 창이 닫힌 줄 — 그 줄의 결과 알림에 초점을 둔다(C11 W2).
  const [focusResult, setFocusResult] = useState<string | null>(null);
  // 관계 그래프 [다시 시작] 확인 칸이 열린 줄 id — 확인 한 번 뒤에만 다시 시작한다.
  const [graphConfirm, setGraphConfirm] = useState<string | null>(null);

  // 오래된 기록 정리(5.1 B1) — 창은 이 시트가 연다. 처음 상태는 저장 공간 응답의 cleanup_job, 도는 동안은 작업 상태만 주는
  //   가벼운 길(/api/settings/storage/cleanup/job)을 1.5초마다 읽는다 — 저장 공간 응답은 폴더 크기를 재고, 정리 뒤에는 압축 통계를
  //   다시 계산해(운영 사본 15~20초) 진행 표시가 멈춰 보였다. 끝나면 저장 공간을 한 번 다시 읽는다. 결과 한 줄은 저장 공간 묶음 안에.
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [liveJob, setLiveJob] = useState<CleanupJob | null>(null);
  const storedJob = storage.data?.cleanup_job ?? null;
  // 더 새 작업(id 가 크거나 같으면 지금 읽은 쪽)을 쓴다.
  const cleanupJob = liveJob && (!storedJob || liveJob.id >= storedJob.id) ? liveJob : storedJob;
  const cleanupRunning = cleanupJob?.state === 'running';
  // 옛 서버(정리 API 없음)는 cleanup_job 키가 없다 — 단추를 두지 않는다.
  const cleanupSupported = storage.data != null && 'cleanup_job' in storage.data;
  useScreenEffect(() => {
    if (!cleanupRunning) return undefined;
    let alive = true;
    const id = window.setInterval(() => {
      cleanupJobFetcher().then((j) => {
        if (!alive) return;
        setLiveJob(j);
        if (j && j.state !== 'running') storage.refetch();
      }).catch(() => { /* 다음 차례에 다시 */ });
    }, CLEANUP_POLL_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [cleanupRunning, cleanupJobFetcher, storage.refetch]);
  // 압축 절약을 서버가 배경에서 세는 중이면("계산 중") 다 셀 때까지 저장 공간을 다시 읽는다.
  const casComputing = storage.data?.saved_state === 'computing';
  useScreenEffect(() => {
    if (!casComputing) return undefined;
    const id = window.setTimeout(storage.refetch, CAS_POLL_MS);
    return () => window.clearTimeout(id);
  }, [casComputing, storage.data, storage.refetch]);
  const openCleanup = useCallback(() => {
    // 도는 중이면 창 대신 한 줄 — 창을 닫아도 정리는 계속된다(시안 prototype.js action 'cleanup').
    if (cleanupRunning) { setCleanupNotice(t('ui:settings-view.sheet.storage.cleanup.running-announce')); return; }
    setCleanupNotice(null);
    setCleanupOpen(true);
  }, [cleanupRunning, t]);
  const closeCleanup = useCallback(() => setCleanupOpen(false), []);
  const cleanupStarted = useCallback((job: CleanupJob) => { setLiveJob(job); }, []);
  const cleanupDone = useCallback((job: CleanupJob) => {
    // 줄어든 용량은 화면 "사용" 과 같은 기준(job.freed_bytes — DB 본체 + WAL + 압축 보관)일 때만 덧붙인다(시안 끝 알림).
    const removed = job.freed_bytes != null && job.freed_bytes > 0
      ? t('ui:settings-view.sheet.storage.cleanup.done-announce-size', { count: job.deleted_sessions ?? 0, size: formatBytes(job.freed_bytes) })
      : t('ui:settings-view.sheet.storage.cleanup.done-announce', { count: job.deleted_sessions ?? 0 });
    setCleanupNotice(job.kept_backups
      ? `${removed} ${t('ui:settings-view.sheet.storage.cleanup.done-backups', { count: job.kept_backups.count, size: formatBytes(job.kept_backups.bytes) })}`
      : removed);
  }, [t]);
  const cleanupCopy = useCallback((text: string) => {
    void copyToClipboard(text, setCleanupNotice, t('ui:settings-view.sheet.storage.cleanup.copied'));
  }, [t]);

  // [고치기]·되돌리기 뒤 — 바뀐 파일 기준으로 다시 읽는다. 버전은 그대로라 다시 확인하지 않는다(GitHub 호출 아낌).
  // 상태는 status.refresh 가 아니라 requestStatusRefresh — 상단 줄(useTopStatus)도 따로 useStatus 를 쥐고 있어서
  // 이 화면 것만 다시 읽으면 상단 칩이 60초 주기까지 고치기 전 상태로 남는다(5.1 C1, R3). 이 화면의 useStatus 도 같은 이벤트로 다시 읽는다.
  const reload = useCallback(() => {
    requestStatusRefresh();
    bundle.refetch();
    storage.refetch();
    hookUndo.refetch();
    proxyUndo.refetch();
  }, [bundle.refetch, storage.refetch, hookUndo.refetch, proxyUndo.refetch]);

  // [다시 확인] — 파일을 직접 고친 뒤나 "확인 실패" 를 보고 누른다. 버전 조회가 끝나면 상태를 한 번 더 새로 읽는다(상단 버전 배지도 같이).
  const recheck = useCallback(() => {
    reload();
    void recheckVersion().then(() => requestStatusRefresh(), () => {});
  }, [reload, recheckVersion]);

  // ── 줄 만들기 ───────────────────────────────────────────────────────────────
  const lines = useMemo(() => {
    const data = status.data;
    const version = findItem(data, 'version');
    const hooks = findItem(data, 'hooks');
    const proxy = findItem(data, 'proxy');
    // 서버 줄의 용량 — 저장 공간 묶음의 「사용」과 같은 값(GET /api/settings/storage total_bytes, 5.2 R8).
    const storageBytes = storage.data?.total_bytes ?? null;
    return {
      version: version ? versionLine(version, fmtRelative) : null,
      connection: data
        ? [
            ...(hooks ? [hooksLine(hooks, fmtRelative)] : []),
            ...(proxy ? [proxyLine(proxy, fmtRelative)] : []),
            serverLine(findItem(data, 'disk'), findItem(data, 'config'), formatBytes, storageBytes),
          ]
        : [],
      // 훅 이벤트를 받은 적이 있으면 Claude Code·curl 은 훅 셸에 있다 — 서버 PATH 기준 도구 없음 오경보를 막는다.
      extra: conditionalLines(b?.diag ?? null, b?.ladybug ?? null, typeof hooks?.detail.lastEventAt === 'number'),
    };
  }, [status.data, b, storage.data?.total_bytes]);

  // ── 앵커로 스크롤 ───────────────────────────────────────────────────────────
  useJumpTo(
    focusId,
    focusNonce,
    (status.data !== null || status.failed)
      && [bundle.status, storage.status, hookUndo.status, proxyUndo.status].every((s) => s !== 'loading'),
  );

  // ── 버튼 ────────────────────────────────────────────────────────────────────
  const runInstall = useCallback(
    async (resultId: string, kind: InstallKind, opts: FixOptions = {}) => {
      setBusy(resultId);
      const r = await runFix(kind, fixDeps, opts);
      setResults((cur) => ({ ...cur, [resultId]: r }));
      setBusy(null);
      reload();
      return r;
    },
    [fixDeps, reload],
  );

  /** 사용자 파일을 고치는 설치는 미리보기부터. 한 칸이라도 못 받으면 쓰지 않고 실패 한 줄. */
  const openPreview = useCallback(
    async (target: string, kind: InstallKind) => {
      const what = touches(kind);
      setPreview({ target, kind, hook: what.hooks ? null : undefined, proxy: what.proxy ? null : undefined });
      setResults(({ [target]: _drop, ...rest }) => rest);
      try {
        const [hook, proxy] = await Promise.all([
          what.hooks ? previewDeps.hookPreview('full') : Promise.resolve(undefined),
          what.proxy ? previewDeps.proxyPreview('auto') : Promise.resolve(undefined),
        ]);
        setPreview((cur) => (cur && cur.target === target ? { ...cur, hook, proxy } : cur));
      } catch (err) {
        setPreview(null);
        const error = err instanceof Error ? err.message : String(err);
        setResults((cur) => ({ ...cur, [target]: { tone: 'error', key: `${K}.result.failed`, vars: { error } } }));
      }
    },
    [previewDeps],
  );

  const applyPreview = useCallback(async () => {
    if (!preview || preview.hook === null || preview.proxy === null) return;
    setPreviewError(null);
    const r = await runInstall(preview.target, preview.kind, {
      fingerprint: preview.hook?.fingerprint,
      proxyFingerprint: preview.proxy?.fingerprint,
      retiredOnly: preview.proxy === undefined && isRetiredOnly(preview.hook),
    });
    // 실패하면 창을 닫지 않고 이유를 창 안에(인터랙션 표). 주의(그 사이 파일이 바뀜 등)도 같은 자리 — 다시 열어 보면 된다.
    if (r.tone === 'error' || r.tone === 'warn') { setPreviewError(t(r.key, r.vars)); return; }
    if (r.retiredBackup) { setRetiredBackup(r.retiredBackup); saveRetiredBackup(r.retiredBackup); }
    setPreview(null);
    setFocusResult(preview.target);
  }, [preview, runInstall, t]);

  // 창이 닫히면 useReturnFocus 가 연 [고치기] 로 초점을 돌리지만, 상태를 다시 읽으면 그 단추가 사라져 초점이 상단 줄로 빠졌다.
  // 같은 커밋에서 창의 정리(effect cleanup)가 먼저 돌고 이 effect 가 뒤에 돌아 결과 알림이 초점을 갖는다.
  useEffect(() => {
    if (!focusResult) return;
    const el = document.querySelector<HTMLElement>(`[data-line="${focusResult}"] .sheet-line-result, #${focusResult} .sheet-line-result`);
    el?.focus();
    setFocusResult(null);
  }, [focusResult]);
  const closePreview = useCallback(() => { setPreview(null); setPreviewError(null); }, []);
  useWhenHidden(() => {
    closeCleanup();
    closePreview();
    setUndoConfirm(null);
    setGraphConfirm(null);
  });

  const confirmUndo = useCallback(async () => {
    const kind = undoConfirm;
    const point = kind ? undoPoints[kind] : null;
    if (!kind || !point) return;
    const resultId = kind === 'proxy' ? 'proxy-undo' : 'undo';
    setBusy(resultId);
    const r = kind === 'proxy'
      ? await runHookUndo(point.backupPath, previewDeps.proxyRestore, 'proxy-undo-ok')
      : await runHookUndo(point.backupPath, previewDeps.hookRestore);
    setResults((cur) => ({ ...cur, [resultId]: r }));
    setUndoConfirm(null);
    setBusy(null);
    reload();
  }, [undoConfirm, undoPoints.hooks, undoPoints.proxy, previewDeps, reload]);

  const onAction = useCallback(
    (line: SheetLine, action: SheetAction) => {
      if (action.kind === 'copy') onCopy(action.text ?? '');
      else if (action.kind === 'open-update') openUpdate();
      else if (action.kind === 'recheck') recheck();
      else if (action.kind === 'restart-graph') {
        setResults(({ [line.id]: _drop, ...rest }) => rest);
        setGraphConfirm(line.id);
      } else if (touches(action.kind).hooks || touches(action.kind).proxy) void openPreview(line.id, action.kind);
      else void runInstall(line.id, action.kind);
    },
    [onCopy, openUpdate, recheck, runInstall, openPreview],
  );

  const confirmGraphRestart = useCallback(async () => {
    if (!graphConfirm) return;
    await runInstall(graphConfirm, 'restart-graph');
    setGraphConfirm(null);
  }, [graphConfirm, runInstall]);

  const previewFor = (target: string) =>
    graphConfirm === target ? (
      <GraphRestartConfirm
        t={t}
        busy={busy === target}
        onConfirm={() => void confirmGraphRestart()}
        onCancel={() => setGraphConfirm(null)}
      />
    ) : preview?.target === target ? (
      <InstallPreviewPanel
        t={t}
        hook={preview.hook}
        proxy={preview.proxy}
        busy={busy === target}
        error={previewError}
        onApply={() => void applyPreview()}
        onCancel={closePreview}
      />
    ) : null;

  // 저장 공간 줄 — 디스크 여유 색은 상태 API disk 판정, 원본 보관 일수는 정리 기록 → 진단 보관 기간 순.
  const storageView = useMemo(
    () =>
      storage.data
        ? storageRows({ ...storage.data, cleanup_job: cleanupJob }, {
            diskLevel: findItem(status.data, 'disk')?.level ?? 'ok',
            retentionDays: b?.diag?.retention?.days ?? null,
            retentionPending: b === null && bundle.status === 'loading',
            fmtSize: formatBytes,
            fmtTime: fmtClock,
          })
        : null,
    [storage.data, cleanupJob, status.data, b, bundle.status],
  );

  const sections = useMemo(
    () => buildDiagnosticSections({ status: status.data, ...(b ?? { diag: null, sqlite: null, ladybug: null, proxy: null, logs: null }) }),
    [status.data, b],
  );
  // 가리기(4.17 E5)가 켜져 있으면 복사도 가린다 — 화면 진단 행과 같은 규칙으로 값마다 '내용 가림'(이름은 그대로).
  const copyDiagnostics = () => {
    const out = privacy.masked
      ? sections.map((s) => ({ ...s, rows: s.rows.map(([k, v]) => [k, privacy.content(String(v))] as [string, string]) }))
      : sections;
    onCopy(formatDiagnosticText(out, now(), typeof navigator !== 'undefined' ? navigator.userAgent : ''));
  };

  const primaryId = useMemo(
    () => (lines ? primaryFixLine([...(lines.version ? [lines.version] : []), ...lines.connection, ...lines.extra]) : null),
    [lines],
  );
  const privacy = usePrivacyAlias();
  /** 상태 첫 응답 전 — 카드 줄 자리를 스켈레톤으로(다시 확인 중에는 이전 값을 그대로 둔다). */
  const pending = status.loading && !status.data;
  const diagLines = useMemo(() => diagnosticLines(status.data?.diagnostics ?? []), [status.data]);
  const renderLine = (line: SheetLine) => (
    <StatusLine
      key={line.id}
      line={line}
      t={t}
      busy={busy === line.id}
      primary={line.id === primaryId}
      result={results[line.id]}
      onAction={onAction}
    >
      {previewFor(line.id)}
    </StatusLine>
  );

  const hookUndoTip = undoPoints.hooks ? t(hookUndoRetired ? 'ui:settings-view.sheet.retired-undo.title' : 'ui:settings-view.sheet.undo.title', { when: fmtRelative(undoPoints.hooks.createdAt) }) : undefined;
  const proxyUndoTip = undoPoints.proxy ? t(`${K}.proxy-undo.title`, { when: fmtRelative(undoPoints.proxy.createdAt) }) : undefined;
  return (
    <div className="settings-sheet" data-testid="settings-sheet">
      <header className="settings-sheet-head">
        <h2 className="settings-title">{t('ui:settings-view.title')}</h2>
        <button type="button" className="settings-sheet-recheck" data-sheet-recheck onClick={recheck}>
          <Refresh size={14} />
          {t(`${K}.recheck`)}
        </button>
      </header>
      {tools}

      {!status.data && !status.loading && (
        <div className="sheet-line sheet-line--error" role="alert">
          <span className="sheet-line-icon" aria-hidden="true"><StatusLevelIcon level="error" /></span>
          <span className="sheet-line-message">{t(`${K}.status-failed`)}</span>
        </div>
      )}
      {/* 카드 넷(5.0.1 ST-1, 시안 foundation.html?page=settings): 연결 / 저장 공간 / 진단 / 화면.
          연결 — 버전이 첫 줄, 이벤트 수집·사용량 수집·서버(5.0.0 설정 최소안 ②), 설치 안내 줄. */}
      {/* 응답 전에도 카드 제목과 줄 자리를 먼저 잡는다(ST7) — 응답이 오며 카드가 끼어들어 아래를 밀지 않게. */}
      {(status.data || pending) && (
        <section className="settings-sheet-section settings-card" aria-labelledby="sheet-connection-title">
          <h3 className="settings-section-title" id="sheet-connection-title">{t(`${K}.connection-title`)}</h3>
          {/* 연결 상태는 1분마다 다시 읽는다 — 시각이 깜빡이지 않게 실패했을 때만 보인다. */}
          {status.data && status.failed ? <CardNote view={STATUS_VIEW} failed={status.failed} onRetry={() => status.refresh({ fresh: true })} /> : null}
          {pending ? (
            <SheetLineSkeletons count={4} label={t('ui:settings-view.loading')} />
          ) : (
            <>
              {lines.version && renderLine(lines.version)}
              {lines.connection.map(renderLine)}
              {lines.extra.filter((l) => l.id !== 'graph').map(renderLine)}
            </>
          )}
        </section>
      )}

      <StorageSection
        t={t}
        rows={storageView}
        loading={storage.status === 'loading'}
        failed={storage.status === 'error' && !storage.data}
        cleanupRunning={cleanupRunning}
        onCleanup={cleanupSupported ? openCleanup : undefined}
        note={<CardNote view={STORAGE_VIEW} failed={storage.status === 'error'} onRetry={storage.refetch} />}
        notice={cleanupNotice}
      />
      {cleanupOpen ? (
        <CleanupDialog
          t={t}
          job={cleanupJob}
          fmtSize={formatBytes}
          onStarted={cleanupStarted}
          onDone={cleanupDone}
          onClose={closeCleanup}
          onCopy={cleanupCopy}
        />
      ) : null}

      <section className="settings-sheet-section settings-card" id="diagnostics" aria-labelledby="sheet-diagnostics-title">
        <h3 className="settings-section-title" id="sheet-diagnostics-title">{t(`${K}.diagnostics-title`)}</h3>
        {/* 관계 그래프 줄은 시안대로 진단 카드 첫 줄(늘 보인다, 멈추면 [다시 시작] — conditionalLines). */}
        {pending ? (
          // 관계 그래프 줄 + 진단 줄 둘(API 응답·한도 정보) 자리.
          <SheetLineSkeletons count={3} />
        ) : (
          <>
            {/* 관계 그래프 줄은 진단 묶음이 와야 안다 — 뒤늦게 끼어들지 않게 자리를 먼저 잡는다. */}
            {b === null && bundle.status === 'loading' ? <SheetLineSkeletons count={1} /> : null}
            {lines.extra.filter((l) => l.id === 'graph').map(renderLine)}
            {/* 수집기 자기 진단(4.17 F11) — API 응답·한도 정보. 상단 줄에는 띄우지 않고 여기에만 그린다. */}
            {diagLines.map(renderLine)}
          </>
        )}
        {/* 진단 정보 — 다른 줄과 같은 칸: 이름 / (값 없음) / 설명 / 오른쪽 [복사](5.0.1 대조 ST3). 대표 색이 아닌 quiet. */}
        <div className="sheet-line sheet-line--info" data-line="diag-info">
          <span className="sheet-line-icon" aria-hidden="true"><Copy /></span>
          <span className="sheet-line-label">{t(`${K}.diag-info.label`)}</span>
          <span className="sheet-line-message" />
          <span className="sheet-line-hint">{t(`${K}.diag-info.hint`)}</span>
          <button type="button" className="sheet-line-action is-quiet" data-copy-diagnostics onClick={copyDiagnostics}>
            <Copy />
            {t(`${K}.diag-info.copy`)}
          </button>
        </div>
        <StableFrame id="settings-undo" guess={0} pending={!undoPoints.hooks && !undoPoints.proxy && (hookUndo.status === 'loading' || proxyUndo.status === 'loading')}>
        {(undoPoints.hooks || undoPoints.proxy) && (
        <div className="settings-sheet-diag-actions">
          {undoPoints.hooks && (
            <button
              type="button"
              className="settings-action-btn settings-action-secondary"
              data-undo="hooks"
              data-tip={hookUndoTip}
              aria-description={hookUndoTip}
              disabled={busy === 'undo'}
              onClick={() => setUndoConfirm('hooks')}
            >
              {/* 이름 = [고치기] 창 안내 문장이 가리킨 단추 이름(InstallPreviewPanel UNDO_BUTTON_KEYS). */}
              {t(hookUndoRetired ? UNDO_BUTTON_KEYS.retired : UNDO_BUTTON_KEYS.hooks)}
            </button>
          )}
          {undoPoints.proxy && (
            <button
              type="button"
              className="settings-action-btn settings-action-secondary"
              data-undo="proxy"
              data-tip={proxyUndoTip}
              aria-description={proxyUndoTip}
              disabled={busy === 'proxy-undo'}
              onClick={() => setUndoConfirm('proxy')}
            >
              {t(UNDO_BUTTON_KEYS.proxy)}
            </button>
          )}
        </div>
        )}
        </StableFrame>
        {undoConfirm && undoPoints[undoConfirm] && (
          <UndoConfirm
            t={t}
            kind={undoConfirm}
            when={fmtRelative(undoPoints[undoConfirm]!.createdAt)}
            busy={busy === (undoConfirm === 'proxy' ? 'proxy-undo' : 'undo')}
            retired={undoConfirm === 'hooks' && hookUndoRetired}
            onConfirm={() => void confirmUndo()}
            onCancel={() => setUndoConfirm(null)}
          />
        )}
        {(['undo', 'proxy-undo'] as const).map((id) =>
          results[id] ? (
            <ResultNote key={id} result={results[id]} t={t} data-undo-result={id === 'undo' ? 'hooks' : 'proxy'} />
          ) : null,
        )}
        <details className="settings-details settings-sheet-diag">
          <summary><Chevron className="ds-chevron settings-details-chevron" size={10} />{t(`${K}.show-diagnostics`)}</summary>
          {sections.map((s) => (
            <div key={s.title} className="settings-sheet-diag-group">
              <div className="settings-card-title">{s.title}</div>
              <dl>
                {s.rows.map(([k, v]) => (
                  <div key={k} className="settings-sheet-diag-row">
                    <dt>{k}</dt>
                    <dd><code><PrivacyGuard kind="content">{v}</PrivacyGuard></code></dd>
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
            {results.reinstall && <ResultNote result={results.reinstall} t={t} />}
          </div>
        </details>
      </section>
      {/* 화면 카드 — 화면 언어 한 줄(5.0.0 설정 최소안 ③). 홈 머리의 언어 고르기와 같은 컴포넌트(LangSwitcher). */}
      <section className="settings-sheet-section settings-card" aria-labelledby="sheet-display-title">
        <h3 className="settings-section-title" id="sheet-display-title">{t(`${K}.display-title`)}</h3>
        {/* 언어 — 지구 아이콘 / 이름 / 고르기 / '이 브라우저에 저장'(5.0.1 대조 ST6). 시안의 '자동(브라우저 언어)' 선택지는 아직 없다. */}
        <div className="sheet-line sheet-line--info" data-line="language" id="language">
          <span className="sheet-line-icon" aria-hidden="true"><Globe /></span>
          <span className="sheet-line-label">{t(`${K}.language.label`)}</span>
          <span className="sheet-line-message"><LangSwitcher /></span>
          <span className="sheet-line-hint">{t(`${K}.language.hint`)}</span>
        </div>
      </section>
    </div>
  );
}
