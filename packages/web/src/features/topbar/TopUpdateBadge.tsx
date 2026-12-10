/**
 * features/topbar/TopUpdateBadge.tsx — 상단 줄 업데이트 배지 (주 화면 v4 T-3 · U-3)
 *
 * 입력: 기획자 대장이 컨펌한 시안(prototype.js updateBadge()) · 대응표 T-3 "업데이트 있음 배지는 이 한 곳" ·
 *   U-3 "실패해도 배지가 업데이트 있음 → 실패 뒤 배지 업데이트 실패(오류 색)" · 기획 대장 결정(msg_b7d79e1757c1) — 상단 줄 오른쪽
 *   배지 하나, 누르면 같은 확인 창(store.openModal). 왼쪽 아래 버전 배지(SidebarVersionFooter)는 없앴다.
 *
 * 책임: 업데이트 상태(version-store.update — 서버 + 데스크톱 앱 다리 합친 값)로 배지 하나.
 *   있음 → 파랑 "업데이트 있음"(툴팁 버전) / 진행 중 → "업데이트 중"(누를 수 없음) / 실패 → 빨강 "업데이트 실패"(툴팁 다시 시도).
 *   그 밖에는 그리지 않는다. 문구에 가운데점을 쓰지 않는다 — "다시 시도" 는 툴팁(시안 그대로).
 *
 * 의존성: stores/version-store, react-i18next, app/shell/ShellIcon. 호출 흐름: AppShell → AppStatusBar actions → <TopUpdateBadge/>
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateInfo } from '@spyglass/types';
import { useVersionStore } from '../../stores/version-store';
import { ShellIcon } from '../../app/shell/ShellIcon';

export type TopUpdateKind = 'available' | 'installing' | 'failed';

export function topUpdateKind(info: UpdateInfo): TopUpdateKind | null {
  if (info.state === 'installing') return 'installing';
  if (info.state === 'failed') return 'failed';
  if (info.state === 'available') return 'available';
  return null;
}

export function TopUpdateBadge(): ReactElement | null {
  const { t } = useTranslation();
  const update = useVersionStore((s) => s.update);
  const openModal = useVersionStore((s) => s.openModal);
  // 창이 열렸는지 여는 단추가 알린다(5.0.1 U2).
  const modalOpen = useVersionStore((s) => s.modalOpen);
  const kind = topUpdateKind(update);
  if (!kind) return null;
  if (kind === 'installing') {
    return (
      <span className="top-badge info" data-top-update="installing" role="status">
        <ShellIcon name="pending" />
        <span>{t('ui:top.update.installing')}</span>
      </span>
    );
  }
  const failed = kind === 'failed';
  return (
    <button
      type="button"
      className={`top-badge ${failed ? 'danger' : 'info'}`}
      data-top-update={kind}
      aria-haspopup="dialog"
      aria-expanded={modalOpen}
      data-tip={failed ? t('ui:top.update.retry-tip') : update.version ?? undefined}
      onClick={() => openModal(false)}
    >
      <ShellIcon name={failed ? 'error' : 'refresh'} />
      <span>{t(failed ? 'ui:top.update.failed' : 'ui:top.update.available')}</span>
    </button>
  );
}
