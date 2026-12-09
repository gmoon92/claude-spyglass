// features/dashboard/UpdateBadge.tsx — 버전 상태 배지 (P4-09)
//
// 원본: index.html #updateBadge(:356-375, available/latest/loading 3 아이콘 동시 마크업 + 모디파이어 분기) +
//   version-check.js applyBadgeState(:96-129, 모디파이어 클래스 + 라벨 + ARIA).
//   controlled `state` prop 으로 모디파이어 클래스를 선언적으로 도출(명령적 classList.toggle 대체).
//
// 신규 계약: state(resolveBadgeState 결과) + 버전 props 주입. available 일 때만 onOpen 발화(openModal 가드 1:1).
//   3 아이콘은 원본대로 동시 마크업 — CSS 가 모디파이어별 1종만 노출(SSoT 유지).

import { memo, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeTag, tSafe, applyDesktopUpdate, type BadgeState } from './version-check-logic';
import { useDesktopUpdate } from '../../lib/desktop-update';

/** brew 채널 업데이트 명령 — brew-available 배지를 누르면 클립보드로 복사한다. */
export const BREW_UPGRADE_COMMAND = 'brew upgrade spyglass';

/** 복사 완료 표시 유지 시간(ms). */
const COPIED_MS = 1800;

/** i18n 해석 함수 시그니처(tSafe 호환) — useTranslation t 를 래핑해 전달. */
type TFn = (key: string, vars?: Record<string, unknown>) => string;

export interface UpdateBadgeProps {
  /** 배지 상태(resolveBadgeState 결과) — 모디파이어 클래스 분기. */
  state: BadgeState;
  /** 표시용 현재(디스크 설치)/최신 버전(라벨·ARIA 결정). */
  currentVersion?: string;
  latestTag?: string;
  /** 서버가 실제로 돌리는 버전 — latest·check-failed 라벨과 restart 툴팁에 쓴다(없으면 currentVersion). */
  runningVersion?: string;
  /** 마지막으로 확인에 성공한 시각(unix ms) — check-failed 툴팁. */
  lastCheckedAt?: number | null;
  /** available 클릭 시 모달 진입(openModal 결선) — available 이 아니면 no-op. */
  onOpen: () => void;
}

/** 상태별 라벨/ARIA 결정 — applyBadgeState(:106-124) 1:1(tSafe fallback 포함). */
function resolveLabel(
  state: BadgeState,
  currentVersion: string | undefined,
  latestTag: string | undefined,
  runningVersion: string | undefined,
  lastCheckedAt: number | null | undefined,
  t: TFn,
): { label: string; aria: string; title?: string } {
  const running = normalizeTag(runningVersion ?? currentVersion ?? '');
  if (state === 'app-update') {
    const tag = `v${normalizeTag(latestTag ?? '')}`;
    return {
      label: tSafe(t, 'ui:version-check.app-update', { tag }, `Update available · ${tag}`),
      aria: tSafe(t, 'ui:version-check.app-update-aria', { tag }, `Update available — ${tag}. Click to update and restart the app`),
      title: tSafe(t, 'ui:version-check.app-update-title', undefined, 'Click to update, then the app restarts. The app never closes before you click.'),
    };
  }
  if (state === 'app-updating') {
    return {
      label: tSafe(t, 'ui:version-check.updating', undefined, 'Updating…'),
      aria: tSafe(t, 'ui:version-check.updating', undefined, 'Updating…'),
    };
  }
  if (state === 'app-pending') {
    const tag = `v${normalizeTag(latestTag ?? '')}`;
    return {
      label: tSafe(t, 'ui:version-check.app-pending', { tag }, `New ${tag} · update in the app`),
      aria: tSafe(t, 'ui:version-check.app-pending-aria', { tag }, `New version ${tag} — update from the desktop app`),
      title: tSafe(t, 'ui:version-check.app-pending-title', undefined, 'When the desktop app shows the update, click it there to install and restart.'),
    };
  }
  if (state === 'brew-available') {
    const tag = `v${normalizeTag(latestTag ?? '')}`;
    return {
      label: tSafe(t, 'ui:version-check.brew-available', { tag, cmd: BREW_UPGRADE_COMMAND }, `New ${tag} · ${BREW_UPGRADE_COMMAND}`),
      aria: tSafe(t, 'ui:version-check.brew-available-aria', { tag, cmd: BREW_UPGRADE_COMMAND }, `Update available — ${tag}. Click to copy ${BREW_UPGRADE_COMMAND}`),
      title: tSafe(t, 'ui:version-check.brew-available-title', { cmd: BREW_UPGRADE_COMMAND }, `Click to copy: ${BREW_UPGRADE_COMMAND}`),
    };
  }
  if (state === 'restart') {
    const installed = normalizeTag(currentVersion ?? '');
    return {
      label: tSafe(t, 'ui:version-check.restart', { tag: `v${installed}` }, `v${installed} installed · restart needed`),
      aria: tSafe(t, 'ui:version-check.restart-aria', { running, installed }, `Restart needed — running v${running}, installed v${installed}`),
      title: tSafe(t, 'ui:version-check.restart-title', { running, installed }, `Running v${running} · installed v${installed} — restart the server to apply`),
    };
  }
  if (state === 'check-failed') {
    const when = lastCheckedAt ? new Date(lastCheckedAt).toLocaleString() : null;
    return {
      label: tSafe(t, 'ui:version-check.check-failed', { tag: `v${running}` }, `v${running} · check failed`),
      aria: tSafe(t, 'ui:version-check.check-failed-aria', { tag: running }, `Update check failed — running v${running}`),
      title: when
        ? tSafe(t, 'ui:version-check.check-failed-title', { when }, `Could not check for updates. Last successful check: ${when}`)
        : tSafe(t, 'ui:version-check.check-failed-title-never', undefined, 'Could not check for updates (network or GitHub API limit). Retrying automatically.'),
    };
  }
  if (state === 'available') {
    const tag = latestTag ?? '';
    return {
      label: tSafe(t, 'ui:version-check.available', { tag }, `${tag} available`),
      aria: tSafe(t, 'ui:html.chart-section.update-badge-aria-available', { tag: normalizeTag(tag) }, `Update available — v${normalizeTag(tag)}`),
    };
  }
  if (state === 'latest') {
    const tag = runningVersion ?? currentVersion ?? latestTag ?? '';
    const tagN = normalizeTag(tag);
    return {
      label: tSafe(t, 'ui:version-check.latest', { tag: `v${tagN}` }, `v${tagN} · Up to date`),
      aria: tSafe(t, 'ui:html.chart-section.update-badge-aria-latest', { tag: tagN }, `Up to date — v${tagN}`),
    };
  }
  return {
    label: tSafe(t, 'ui:version-check.loading', undefined, 'Checking…'),
    aria: tSafe(t, 'ui:html.chart-section.update-badge-aria-loading', undefined, 'Checking for updates'),
  };
}

/**
 * 버전 상태 배지 — #updateBadge 1:1. available 클릭 시에만 onOpen.
 * memo: AppShell 로컬 state(connected/leftPanelHidden/modalOpen) 변화로부터 격리 — 폴링 결과(state/version)
 *   불변 시 재렌더 생략(props 안정 전제: 호출처가 onOpen/t 를 안정 참조로 주입).
 */
export const UpdateBadge = memo(function UpdateBadge({
  state: serverState, currentVersion, latestTag: serverLatestTag, runningVersion, lastCheckedAt, onOpen,
}: UpdateBadgeProps): ReactElement {
  const { t: tBase } = useTranslation();
  const t: TFn = (key, vars) => tBase(key, vars) as unknown as string;
  // 데스크톱 앱 안이면 앱의 제안(누르면 설치·다시 시작)이 우선한다. 브라우저에서는 desktop.state 가 null.
  const desktop = useDesktopUpdate();
  const state = applyDesktopUpdate(serverState, desktop.state);
  const latestTag = desktop.state?.available && desktop.state.version ? desktop.state.version : serverLatestTag;
  const { label, aria, title } = resolveLabel(state, currentVersion, latestTag, runningVersion, lastCheckedAt, t);
  // brew-available 클릭 → 명령 복사 후 잠깐 "복사됨" 표시(모달 없음 — brew 는 터미널에서 업그레이드).
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const onClick = () => {
    if (state === 'available') {
      onOpen();
      return;
    }
    if (state === 'app-update') {
      desktop.apply(); // 앱이 활성 세션 확인 → 설치 → 다시 시작
      return;
    }
    if (state === 'brew-available') {
      const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      clip?.writeText(BREW_UPGRADE_COMMAND).then(() => setCopied(true), () => {});
    }
  };
  const text = copied && state === 'brew-available'
    ? tSafe(t, 'ui:version-check.brew-copied', { cmd: BREW_UPGRADE_COMMAND }, `Copied: ${BREW_UPGRADE_COMMAND}`)
    : label;
  const className = `update-badge update-badge--${state}`;
  return (
    <button
      type="button"
      className={className}
      aria-label={aria}
      title={title}
      onClick={onClick}
    >
      {/* available — 패키지 박스 + 위로 가는 흐름 */}
      <svg className="update-badge-icon update-badge-icon--available update-badge-icon--brew-available update-badge-icon--app-update update-badge-icon--app-pending" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <path d="M7 1L12.5 3.5V10.5L7 13L1.5 10.5V3.5L7 1Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M1.5 3.5L7 6L12.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M7 6V13" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      {/* latest — 체크 마크 */}
      <svg className="update-badge-icon update-badge-icon--latest" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="5.25" stroke="currentColor" strokeWidth="1.25" fill="none" />
        <path d="M4.5 7.25L6.25 9L9.5 5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {/* restart — 다시 시작(순환 화살표) */}
      <svg className="update-badge-icon update-badge-icon--restart" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <path d="M11.5 7A4.5 4.5 0 1 1 9.9 3.55" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M10 1.5V3.75H12.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {/* check-failed — 확인 실패(느낌표 원) */}
      <svg className="update-badge-icon update-badge-icon--check-failed" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="5.25" stroke="currentColor" strokeWidth="1.25" fill="none" />
        <path d="M7 4V7.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="7" cy="9.75" r="0.75" fill="currentColor" />
      </svg>
      {/* loading — 작은 도트 */}
      <svg className="update-badge-icon update-badge-icon--loading update-badge-icon--app-updating" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="2" fill="currentColor" />
      </svg>
      <span className="update-badge-text">{text}</span>
    </button>
  );
});
