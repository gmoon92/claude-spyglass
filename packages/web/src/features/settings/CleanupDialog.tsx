/**
 * features/settings/CleanupDialog.tsx — [오래된 기록 정리…] 창 (5.1 B1, F32 · 결정 E2 · 개발 대장 조건 3)
 *
 * 시안: 허브 .claude/docs/design/spyglass-layout/review-v4.js cleanupDialog()(기획 검토 1회 반영본), CSS layout.css "오래된 기록 정리 창".
 * 화면 넷(판정은 cleanup-logic.ts cleanupScreen):
 *  - 고르기: 제목 → "이 기간보다 오래된 기록" + 7·30·90일(옆에 지울 세션 수) → 미리보기 세 줄(지울 세션·줄어들 용량·남는 것)
 *    → 안내 한 줄씩(문서 불림 기록은 남습니다 / 지울 기록이 없습니다 + 자동 정리 시각 / 셀 수 없음) → 백업 두 줄 또는
 *    디스크 부족 경고 → [취소] [세션 n개 지우기]. 미리보기를 셀 수 없으면 지우기를 막고 [다시 세기](D1).
 *  - 진행: 단계 셋(백업 만들기·기록 지우기·공간 되찾기, 건너뛴 백업은 '건너뜀') + "정리하는 동안에도 새 기록은 계속 받습니다." + [창 닫기].
 *    창을 닫아도 정리는 계속되고 저장 공간 줄이 단계를 보인다.
 *  - 실패: 1·2단계 → "지운 기록은 없습니다."(나눠 지우다 멈췄으면 "기록 n개를 지웠습니다.") + [다시 시도], 3단계 → "기록은 지웠습니다." + [공간 되찾기 다시](3단계만).
 *  - 끝나면 창을 닫고 알림 한 줄(호출처 onDone).
 * 작업 상태는 이 창이 따로 읽지 않는다 — SettingsSheet 가 저장 공간을 다시 읽어(cleanup_job) job 으로 넘긴다.
 * 창 틀은 [고치기] 미리보기와 같은 .fix-overlay/.fix-dialog(InstallPreviewPanel) — Esc·바깥 누르기·[취소]로 닫고 연 단추로 초점을 돌린다.
 *
 * 의존성: cleanup-api(미리보기·시작·다시), cleanup-logic(판정), 문구 ui:settings-view.sheet.storage.cleanup.*
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { useScreenEffect } from '../../lib/screen-visible';
import { ShellIcon, type ShellIconName } from '../../app/shell/ShellIcon';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { useReturnFocus } from '../../lib/use-return-focus';
import { useFocusTrap } from '../../lib/use-focus-trap';
import { getLocale } from '../../lib/i18n-utils';
import { useAsyncResource } from './use-settings-diag';
import {
  fetchCleanupPreview, startCleanup, startReclaim,
  type CleanupJob, type CleanupPreview, type CleanupStartError, type CleanupStartResult,
} from './cleanup-api';
import { CLEANUP_DAYS, cleanupDiagText, cleanupScreen, firstCleanupDays, stepStates, tooLargeAdvice, type StepState } from './cleanup-logic';

const C = 'ui:settings-view.sheet.storage.cleanup';
/** 열린 직후 바깥 누름을 무시하는 시간(ms) — 여는 단추 두 번 누름. */
const OPEN_GUARD_MS = 400;
/** 값이 없는 칸(0개 기간의 줄어들 용량, 셀 수 없을 때 선택지 옆 수) — 시안 "—". */
const EMPTY = '\u2014';

type T = (key: string, vars?: Record<string, unknown>) => string;

export interface CleanupDialogProps {
  t: T;
  /** 저장 공간 응답의 cleanup_job — 진행·실패 화면을 정한다. */
  job: CleanupJob | null;
  fmtSize: (bytes: number) => string;
  /** 작업을 시작했거나 다시 돌렸다 — 호출처가 저장 공간을 다시 읽기 시작한다. */
  onStarted: (job: CleanupJob) => void;
  /** 정리가 끝났다 — 호출처가 알림 한 줄을 띄운다. 창은 스스로 닫힌다(onClose). */
  onDone: (job: CleanupJob) => void;
  onClose: () => void;
  /** 진단 복사 — 결과 문구를 알린다. */
  onCopy: (text: string) => void;
  /** 미리보기 읽기 — 테스트 주입용. */
  previewFetcher?: (signal: AbortSignal) => Promise<CleanupPreview>;
  /** 시작·다시 — 테스트 주입용. */
  starter?: (input: { days: number; cutoff: number; confirmNoBackup: boolean }) => Promise<CleanupStartResult>;
  reclaimer?: () => Promise<CleanupStartResult>;
}

/** 열 때 지켜볼 작업 — 도는 중이거나 공간 되찾기에서 멈춘 작업이면 그 화면으로 연다. */
function initialWatch(job: CleanupJob | null): number | null {
  if (!job) return null;
  return job.state === 'running' || (job.state === 'failed' && job.failed_step === 3) ? job.id : null;
}

function dailyTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

/** 안내 한 줄 — 아이콘 + 사실 하나(+ 작은 보조). 아이콘이 없으면 자리만 둔다(위 줄과 글 시작을 맞춘다). */
function Note({ icon, tone, tip, children, sub }: { icon?: ShellIconName; tone?: string; tip?: string; children: ReactNode; sub?: string }): ReactElement {
  return (
    <p className="subtle" data-tip={tip}>
      {icon ? <ShellIcon name={icon} className={tone ? `tone-${tone}` : ''} /> : <span className="icon" aria-hidden="true" />}
      <span>{children}{sub ? <small>{sub}</small> : null}</span>
    </p>
  );
}

function Kv({ rows }: { rows: Array<{ id: string; label: string; value: string; sub?: string; faint?: boolean; tip?: string; text?: boolean; hold?: string }> }): ReactElement {
  return (
    <dl className="cleanup-kv">
      {rows.map((r) => (
        <div className="cleanup-kv-row" key={r.id} data-cleanup-row={r.id}>
          <dt>{r.label}</dt>
          {/* 글자 값(최근 n일 원본·약 n MB·계산할 수 없음)은 본문 글꼴 — 고정폭이면 한글 사이가 벌어진다(저장 공간 caec5a1a 와 같다). */}
          <dd className={`${r.text ? 'cleanup-kv-text' : 'data-num'}${r.faint ? ' faint' : ''}`} data-hold={r.hold}>{r.value}</dd>
          <dd className="cleanup-kv-sub" data-tip={r.tip}>{r.sub ?? ''}</dd>
        </div>
      ))}
    </dl>
  );
}

const START_ERROR_KEY: Record<CleanupStartError | 'network', string> = {
  busy: `${C}.start-busy`,
  stale_preview: `${C}.start-stale`,
  too_large: `${C}.too-large`,
  backup_unavailable: `${C}.start-failed`,
  backup_no_room: `${C}.start-no-room`,
  bad_days: `${C}.start-failed`,
  network: `${C}.start-failed`,
};

export function CleanupDialog(props: CleanupDialogProps): ReactElement {
  const { t, job, fmtSize, onStarted, onDone, onClose, onCopy } = props;
  const [masked] = usePrivacyMask();
  const titleId = useId();
  const firstRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  /** 연 시각 — 여는 단추를 빠르게 두 번 누르면 두 번째 누름이 배경(바깥)에 떨어져 창이 바로 닫혔다(5.1.0 2차 경미). */
  const openedAt = useRef(performance.now());
  useReturnFocus();
  // Tab 이 창 밖(뒤 화면)으로 나가지 않게(5.1.0 2차 B1-3 — [고치기] 창과 같은 lib/use-focus-trap).
  useFocusTrap(boxRef);

  const preview = useAsyncResource(props.previewFetcher ?? fetchCleanupPreview);
  const [days, setDays] = useState<number | null>(null);
  const [watching, setWatching] = useState<number | null>(() => initialWatch(job));
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  /** 누른 뒤 서버가 409 too_large(미리보기 뒤 기록이 늘어남) — 지우기 단계 실패 창으로 보인다. */
  const [tooLargeAfterStart, setTooLargeAfterStart] = useState(false);

  // 미리보기가 처음 오면 처음 기간을 정한다(그 뒤 다시 세도 사용자가 고른 기간은 그대로).
  useEffect(() => {
    if (preview.data && days === null) setDays(firstCleanupDays(preview.data.periods));
  }, [preview.data, days]);

  // 지켜보던 작업이 끝나면 닫고 알린다(한 번만 — 닫히기 전 다시 그려져도 알림이 겹치지 않게).
  const doneRef = useRef<number | null>(null);
  useEffect(() => {
    if (job && job.id === watching && job.state === 'done' && doneRef.current !== job.id) {
      doneRef.current = job.id;
      onDone(job);
      onClose();
    }
  }, [job, watching, onDone, onClose]);

  const screen = cleanupScreen(job, watching);

  // 화면이 바뀌면 그 화면의 첫 단추로 — 누른 뒤 409 실패 창(tooLargeAfterStart)과 [다시 세기] 로 돌아올 때도(5.1.0 2차 B1-2:
  //   [screen] 만 보면 그 전환을 놓쳐 초점이 BODY 로 빠졌다).
  useEffect(() => { firstRef.current?.focus(); }, [screen, tooLargeAfterStart]);
  useScreenEffect(() => {
    // capture — 전역 Esc 체인(상세 닫기 등)보다 먼저 받아 창만 닫는다. 닫아도 정리는 계속된다.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); e.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const handleStart = useCallback(async (result: Promise<CleanupStartResult>): Promise<void> => {
    setBusy(true);
    setStartError(null);
    const r = await result;
    setBusy(false);
    if (r.ok) {
      setWatching(r.job.id);
      onStarted(r.job);
      return;
    }
    if (r.error === 'too_large') { setTooLargeAfterStart(true); return; }
    setStartError(t(START_ERROR_KEY[r.error]));
    if (r.error === 'stale_preview' || r.error === 'backup_no_room') preview.refetch();
  }, [onStarted, preview, t]);

  const run = (): void => {
    const p = preview.data?.periods.find((x) => x.days === days);
    if (!p || !preview.data) return;
    void handleStart((props.starter ?? startCleanup)({ days: p.days, cutoff: p.cutoff, confirmNoBackup: !preview.data.backup.possible }));
  };
  const reclaim = (): void => { void handleStart((props.reclaimer ?? startReclaim)()); };
  const retry = (): void => { setWatching(null); preview.refetch(); };
  const recountAfterTooLarge = (): void => { setTooLargeAfterStart(false); setStartError(null); preview.refetch(); };

  let body: ReactNode;
  if (tooLargeAfterStart) {
    body = (
      <>
        <h2 id={titleId}>{t(`${C}.failed-title`)}</h2>
        <div className="cleanup-note" data-cleanup-failed="too-large">
          <Note icon="ok" tone="good">{t(`${C}.failed-nothing`)}</Note>
          <Note>{t(`${C}.too-large`)}</Note>
        </div>
        <div className="fix-actions">
          <button type="button" className="control quiet" onClick={onClose}><ShellIcon name="close" /><span>{t(`${C}.close`)}</span></button>
          <button ref={firstRef} type="button" className="control primary" data-cleanup-recalc onClick={recountAfterTooLarge}>
            <ShellIcon name="refresh" /><span>{t(`${C}.recalc`)}</span>
          </button>
        </div>
      </>
    );
  } else if (screen === 'progress' && job) {
    const states = stepStates(job);
    const steps: Array<[string, string]> = [
      [`${C}.step-backup`, `${C}.step-backup-sub`],
      [`${C}.step-remove`, `${C}.step-remove-sub`],
      [`${C}.step-reclaim`, `${C}.step-reclaim-sub`],
    ];
    const stateKey: Record<StepState, string> = { done: `${C}.state-done`, now: `${C}.state-now`, wait: `${C}.state-wait`, skipped: `${C}.state-skipped` };
    body = (
      <>
        <h2 id={titleId}>{t(`${C}.progress-title`)}</h2>
        <ol className="cleanup-steps" aria-live="polite" data-cleanup-steps>
          {steps.map(([label, sub], i) => {
            const s = states[i];
            return (
              <li key={label} className={s === 'done' ? 'is-done' : s === 'now' ? 'is-now' : ''} data-step-state={s} aria-current={s === 'now' ? 'step' : undefined}>
                <span>{s === 'done' ? <ShellIcon name="ok" /> : i + 1}</span>
                <div><b>{t(label)}</b><p>{t(s === 'skipped' ? `${C}.step-skipped-sub` : sub)}</p></div>
                <small>{t(stateKey[s])}</small>
              </li>
            );
          })}
        </ol>
        <p className="cleanup-steps-note"><ShellIcon name="info" />{t(`${C}.keep-collecting`)}</p>
        <div className="fix-actions">
          <button ref={firstRef} type="button" className="control quiet" data-cleanup-close onClick={onClose}>
            <ShellIcon name="close" /><span>{t(`${C}.close-window`)}</span>
          </button>
        </div>
      </>
    );
  } else if ((screen === 'failed-remove' || screen === 'failed-reclaim') && job) {
    const late = screen === 'failed-reclaim';
    body = (
      <>
        <h2 id={titleId}>{t(late ? `${C}.reclaim-failed-title` : `${C}.failed-title`)}</h2>
        <div className="cleanup-note" data-cleanup-failed={late ? 3 : job.failed_step ?? 2}>
          {late ? (
            <>
              <Note icon="ok" tone="good" sub={t(`${C}.reclaim-failed-count`, { count: job.deleted_sessions ?? 0 })}>{t(`${C}.reclaim-failed-removed`)}</Note>
              <Note icon="warn" tone="warn">{t(`${C}.reclaim-failed-space`)}</Note>
            </>
          ) : job.removed_rows !== undefined && job.removed_rows !== 0 ? (
            <>
              <Note icon="warn" tone="warn">{job.removed_rows == null ? t(`${C}.failed-partly-unknown`) : t(`${C}.failed-partly`, { count: job.removed_rows })}</Note>
              <Note>{t(`${C}.failed-resume`)}</Note>
            </>
          ) : (
            <>
              <Note icon="ok" tone="good">{t(`${C}.failed-nothing`)}</Note>
              <Note>{t(job.error === 'too_large' ? `${C}.too-large` : `${C}.failed-same`)}</Note>
            </>
          )}
        </div>
        {startError ? <p className="fix-error" role="alert"><ShellIcon name="error" />{startError}</p> : null}
        <div className="fix-actions">
          <button type="button" className="control quiet" onClick={onClose}><ShellIcon name="close" /><span>{t(`${C}.close`)}</span></button>
          <button type="button" className="control quiet" data-cleanup-copy onClick={() => onCopy(cleanupDiagText(job))}>
            <ShellIcon name="copy" /><span>{t(`${C}.copy-diag`)}</span>
          </button>
          <button ref={firstRef} type="button" className="control primary" disabled={busy}
            data-cleanup-again={late ? 'reclaim' : 'retry'} onClick={late ? reclaim : retry}>
            <ShellIcon name="refresh" /><span>{t(late ? `${C}.reclaim-again` : `${C}.retry`)}</span>
          </button>
        </div>
        <details className="fold">
          <summary><ShellIcon name="chevron-down" />{t(`${C}.details`)}</summary>
          <p className="fix-lines">{job.error ?? ''}</p>
        </details>
      </>
    );
  } else {
    body = <ChooseBody {...{ t, titleId, firstRef, preview: preview.data, failed: preview.status === 'error', loading: preview.status === 'loading' && !preview.data,
      days, setDays, busy, startError, masked, fmtSize, onClose, onRun: run, onRecalc: () => { setStartError(null); preview.refetch(); }, onCopy }} />;
  }

  return (
    <div className="fix-overlay" data-fix-overlay onPointerDown={(e) => {
      // 열린 직후 0.4초 안의 바깥 누름은 여는 단추를 두 번 누른 것 — 무시한다.
      if (e.target === e.currentTarget && performance.now() - openedAt.current > OPEN_GUARD_MS) onClose();
    }}>
      <div ref={boxRef} className="fix-dialog cleanup-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} data-cleanup-dialog={screen}>
        {body}
      </div>
    </div>
  );
}

interface ChooseProps {
  t: T;
  titleId: string;
  firstRef: RefObject<HTMLButtonElement>;
  preview: CleanupPreview | null;
  failed: boolean;
  loading: boolean;
  days: number | null;
  setDays: (d: number) => void;
  busy: boolean;
  startError: string | null;
  masked: boolean;
  fmtSize: (bytes: number) => string;
  onClose: () => void;
  onRun: () => void;
  onRecalc: () => void;
  onCopy: (text: string) => void;
}

function ChooseBody({ t, titleId, firstRef, preview, failed, loading, days, setDays, busy, startError, masked, fmtSize, onClose, onRun, onRecalc, onCopy }: ChooseProps): ReactElement {
  const shown = days ?? 90;
  const period = preview?.periods.find((p) => p.days === shown) ?? null;
  const calc = !failed && period !== null;
  const none = calc && period.sessions === 0;
  // 한 번에 지우기에는 많다 — 단추를 끄고 미리보기 아래 두 줄(행 수는 말하지 않는다, 기획 확정 문구).
  const tooLarge = calc && !none && period.too_large === true;
  const advice = tooLarge && preview ? tooLargeAdvice(preview.periods, shown) : null;
  const noBackup = calc && preview !== null && !preview.backup.possible;
  // 멈춘 정리의 백업을 지킬 자리가 없다 — 백업 없이 지우기도 막는다.
  const noRoom = noBackup && preview.backup.unfinished === true;
  const uncountable = t(`${C}.uncountable`);
  const leftRow = { id: 'left', label: t(`${C}.left`), value: t(`${C}.left-raw`, { days: shown }), hold: t(`${C}.left-raw`, { days: 90 }), sub: t(`${C}.left-summary`), tip: t(`${C}.left-tip`), text: true };
  const rows = !calc
    ? [
        { id: 'sessions', label: t(`${C}.sessions`), value: loading ? '' : uncountable, faint: true, text: true },
        { id: 'size', label: t(`${C}.size`), value: loading ? '' : uncountable, faint: true, text: true },
        leftRow,
      ]
    : [
        { id: 'sessions', label: t(`${C}.sessions`), value: t(`${C}.count`, { count: period.sessions }), sub: t(`${C}.sessions-sub`, { days: shown }), faint: none },
        {
          id: 'size', label: t(`${C}.size`), faint: none, text: !none,
          value: none ? EMPTY : t(`${C}.size-value`, { size: fmtSize(period.estimated_bytes) }),
          sub: none || period.after_bytes == null ? '' : t(`${C}.size-after`, { size: fmtSize(period.after_bytes) }),
        },
        leftRow,
      ];
  const backupTip = t(`${C}.backup-tip`, { path: masked ? t('ui:privacy.path') : (preview?.backup.path ?? '') });
  // 높이 틀의 한 줄 — 글은 CSS 가 그려 textContent·화면 읽기에는 없다.
  const hold = (text: string): ReactElement => <p className="subtle"><span className="icon" /><span data-hold={text} /></p>;

  return (
    <>
      <h2 id={titleId}>{t(`${C}.title`)}</h2>
      <div className="cleanup-days">
        <span id={`${titleId}-days`}>{t(`${C}.days-label`)}</span>
        <div className="segmented" role="group" aria-labelledby={`${titleId}-days`}>
          {CLEANUP_DAYS.map((d) => {
            const p = preview?.periods.find((x) => x.days === d);
            return (
              <button key={d} type="button" aria-pressed={shown === d} data-cleanup-days={d} onClick={() => setDays(d)}
                data-too-large={p?.too_large ? 'true' : undefined} data-tip={p?.too_large ? t(`${C}.too-large-tip`) : undefined}>
                {t(`${C}.days-option`, { days: d })}
                <span className="data-num faint">{failed ? EMPTY : !p ? '' : t(`${C}.count`, { count: p.sessions })}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="cleanup-preview" aria-live="polite" aria-busy={loading}>
        <Kv rows={rows} />
      </div>
      {/* 안내 칸 — 세는 중·지울 것 없음·원본 요청 줄의 유무로 창 높이가 바뀌지 않게, 보통 때의 가장 긴 모양을 안 보이게 깔아 둔다. */}
      <div className="cleanup-note-stack">
        <div className="cleanup-hold" aria-hidden="true">
          <div className="cleanup-note">{hold(t(`${C}.calls-kept`))}</div>
          <div className="cleanup-note">
            {hold(t(`${C}.backup`))}
            {hold(t(`${C}.backup-replace`))}
            {hold(t(`${C}.backup-without-originals`, { days: shown }))}
          </div>
        </div>
        <div>
          {loading ? (
            <div className="cleanup-note" role="status" data-cleanup-counting>
              <Note icon="pending">{t(`${C}.counting`)}</Note>
            </div>
          ) : (
            <div className="cleanup-note">
              {!calc ? (
                <>
                  <Note icon="error" tone="error">{t(`${C}.calc-failed`)}</Note>
                  <Note>{t(`${C}.calc-only`)}</Note>
                </>
              ) : tooLarge ? (
                <div data-cleanup-too-large={advice ?? undefined}>
                  <Note icon="warn" tone="warn">{t(`${C}.too-large`)}</Note>
                  <Note>{t(advice === 'longer' ? `${C}.too-large-longer` : `${C}.too-large-no-split`)}</Note>
                </div>
              ) : none ? (
                <>
                  <Note icon="info">{t(`${C}.none`)}</Note>
                  <Note>{t(`${C}.none-auto`, { time: dailyTime(preview!.auto.next_after) })}</Note>
                </>
              ) : (
                <Note icon="ok" tone="good" tip={t(`${C}.calls-kept-tip`)}>{t(`${C}.calls-kept`)}</Note>
              )}
            </div>
          )}
          {calc && !none && !tooLarge ? (
            noRoom ? (
              <aside className="cleanup-warning" data-cleanup-no-room>
                <ShellIcon name="warn" />
                <div>
                  <p>{t(`${C}.no-room`, { free: fmtSize(preview!.backup.free_bytes ?? 0) })}</p>
                  <p>{t(`${C}.no-room-need`, { need: fmtSize(preview!.backup.required_bytes ?? preview!.backup.needed_bytes) })}</p>
                </div>
              </aside>
            ) : noBackup ? (
              <aside className="cleanup-warning" data-cleanup-no-backup>
                <ShellIcon name="warn" />
                <div>
                  <p>{t(`${C}.no-backup`, { free: preview!.backup.free_bytes == null ? uncountable : fmtSize(preview!.backup.free_bytes) })}</p>
                  <p>{t(`${C}.no-backup-undo`)}</p>
                </div>
              </aside>
            ) : (
              <div className="cleanup-note" data-cleanup-backup>
                <Note icon="ok" tone="good" tip={backupTip}>{t(`${C}.backup`)}</Note>
                <Note tip={backupTip}>{t(preview!.backup.unfinished ? `${C}.backup-keep` : `${C}.backup-replace`)}</Note>
                {period.archive_files ? (
                  <Note icon="warn" tone="warn" tip={t(`${C}.backup-without-originals-tip`)}>{t(`${C}.backup-without-originals`, { days: period.days })}</Note>
                ) : null}
              </div>
            )
          ) : null}
        </div>
      </div>
      {startError ? <p className="fix-error" role="alert" data-cleanup-start-error><ShellIcon name="error" />{startError}</p> : null}
      <div className="fix-actions">
        <button ref={firstRef} type="button" className="control quiet" data-cleanup-cancel onClick={onClose}>
          <ShellIcon name="close" /><span>{t(`${C}.cancel`)}</span>
        </button>
        {failed ? (
          <button type="button" className="control primary" data-cleanup-recalc onClick={onRecalc}>
            <ShellIcon name="refresh" /><span>{t(`${C}.recalc`)}</span>
          </button>
        ) : (
          <>
            {advice === 'no-split' && period ? (
              <button type="button" className="control quiet" data-cleanup-copy
                onClick={() => onCopy(['spyglass cleanup too large', `days: ${period.days}`, `sessions: ${period.sessions}`, `cutoff: ${period.cutoff}`].join('\n'))}>
                <ShellIcon name="copy" /><span>{t(`${C}.copy-diag`)}</span>
              </button>
            ) : null}
          <button type="button" className="control primary" data-cleanup-run disabled={!calc || none || tooLarge || noRoom || busy} onClick={onRun}>
            <span>{
              !calc || none ? t(`${C}.run-none`)
                : noBackup && !noRoom ? t(`${C}.run-no-backup`, { count: period.sessions })
                  : t(`${C}.run`, { count: period.sessions })
            }</span>
          </button>
          </>
        )}
      </div>
    </>
  );
}
