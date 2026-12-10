// features/dashboard/UpdateBadge.tsx — 버전·업데이트 배지(사이드바 아래, 설정 화면 fallback).
//
// 업데이트 흐름(update-flow-plan 4-3): 업데이트 상태는 둘뿐이다.
//   - update   : "업데이트 있음 · v4.16.2" — 누르면 확인 창. 이미 설치돼 다시 시작만 남은 경우·실패 뒤도 같다.
//   - updating : "업데이트 중…" — 누르면 진행 창.
// 그 밖: latest("v4.16.1 · 최신"), check-failed(버전만 — 확인 실패는 툴팁으로만, 경고하지 않음), loading.
// 상태 판정은 features/update/update-model resolveBadge 한 곳. 이 컴포넌트는 라벨·아이콘만 고른다(controlled).

import { memo, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { showTag, type BadgeKind } from '../update/update-model';

export interface UpdateBadgeProps {
  kind: BadgeKind;
  /** 업데이트할 버전(update·updating 라벨). */
  tag?: string | null;
  /** 실행 중 버전(latest·check-failed 라벨). */
  running?: string | null;
  /** 마지막으로 확인에 성공한 시각(unix ms) — check-failed 툴팁. */
  lastCheckedAt?: number | null;
  /** update·updating 일 때 누르면 확인 창. */
  onOpen: () => void;
}

function useLabel(kind: BadgeKind, tag: string, running: string, lastCheckedAt: number | null | undefined) {
  const { t } = useTranslation();
  switch (kind) {
    case 'update':
      return { label: t('ui:update.badge', { tag }), aria: t('ui:update.badge-aria', { tag }) };
    case 'updating':
      return { label: t('ui:update.badge-updating'), aria: t('ui:update.badge-updating') };
    case 'latest':
      return {
        label: t('ui:version-check.latest', { tag: running }),
        aria: t('ui:html.chart-section.update-badge-aria-latest', { tag: running.replace(/^v/, '') }),
      };
    case 'check-failed': {
      const when = lastCheckedAt ? new Date(lastCheckedAt).toLocaleString() : null;
      const title = when
        ? t('ui:version-check.check-failed-title', { when })
        : t('ui:version-check.check-failed-title-never');
      return { label: running, aria: title, title };
    }
    default:
      return { label: t('ui:version-check.loading'), aria: t('ui:html.chart-section.update-badge-aria-loading') };
  }
}

export const UpdateBadge = memo(function UpdateBadge({ kind, tag, running, lastCheckedAt, onOpen }: UpdateBadgeProps): ReactElement {
  const { label, aria, title } = useLabel(kind, showTag(tag), showTag(running), lastCheckedAt) as { label: string; aria: string; title?: string };
  const clickable = kind === 'update' || kind === 'updating';
  return (
    <button
      type="button"
      className={`update-badge update-badge--${kind}`}
      aria-label={aria}
      data-tip={title}
      onClick={clickable ? onOpen : undefined}
      aria-haspopup={clickable ? 'dialog' : undefined}
    >
      {/* update — 패키지 박스 */}
      <svg className="update-badge-icon update-badge-icon--update" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <path d="M7 1L12.5 3.5V10.5L7 13L1.5 10.5V3.5L7 1Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M1.5 3.5L7 6L12.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M7 6V13" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      {/* updating — 돌아가는 화살표 */}
      <svg className="update-badge-icon update-badge-icon--updating" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <path d="M11.5 7A4.5 4.5 0 1 1 9.9 3.55" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M10 1.5V3.75H12.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {/* latest — 체크 원 */}
      <svg className="update-badge-icon update-badge-icon--latest" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="5.25" stroke="currentColor" strokeWidth="1.25" fill="none" />
        <path d="M4.5 7.25L6.25 9L9.5 5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {/* loading·check-failed — 작은 도트(확인 실패는 "최신" 이라 단정하지 않는다) */}
      <svg className="update-badge-icon update-badge-icon--loading" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
        <circle cx="7" cy="7" r="2" fill="currentColor" />
      </svg>
      <span className="update-badge-text">{label}</span>
    </button>
  );
});
