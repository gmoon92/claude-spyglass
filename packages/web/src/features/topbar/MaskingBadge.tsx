/**
 * features/topbar/MaskingBadge.tsx — 상단 줄 "가리는 중" 표시 (주 화면 v4 T-4 · E5)
 *
 * 책임: 가리기가 켜져 있으면 상단 줄 오른쪽에 "가리는 중"(누를 수 없는 표시 — 끄기는 레일 가리기 버튼). 꺼져 있으면 없음.
 *   화면 공유 중 지금 가려져 있는지 어느 화면에서든 한눈에 보이게(시안 statusBar()).
 * 의존성: lib/privacy-mask(usePrivacyMask), react-i18next, app/shell/ShellIcon. 호출 흐름: AppShell → AppStatusBar actions
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { usePrivacyMask } from '../../lib/privacy-mask';
import { ShellIcon } from '../../app/shell/ShellIcon';

export function MaskingBadge(): ReactElement | null {
  const { t } = useTranslation();
  const [on] = usePrivacyMask();
  if (!on) return null;
  return (
    <span className="top-badge masking" data-top-masking="">
      <ShellIcon name="eye-off" />
      <span>{t('ui:rail.mask-on')}</span>
    </span>
  );
}
