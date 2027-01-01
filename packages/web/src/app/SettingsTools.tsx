/**
 * app/SettingsTools.tsx — 설정 맨 위의 알림 · 가리기 · 도움말
 *
 * 맨 위 줄과 레일에 있던 셋이다. 모양은 assets/css/window.css .settings-tools.
 * 호출 흐름: SettingsLayout → SettingsSheet tools 자리.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertsButton } from '../features/alerts/AlertsButton';
import { useHelpStore } from '../stores/help-store';
import { PrivacyMaskButton } from './PrivacyMaskButton';
import { ShellIcon } from './shell/ShellIcon';
import { useOpenRoute } from './use-open-route';

export function SettingsTools(): ReactElement {
  const { t } = useTranslation();
  const openRoute = useOpenRoute();
  const open = useHelpStore((s) => s.open);
  const toggle = useHelpStore((s) => s.toggle);
  return (
    <div className="settings-tools" role="group" aria-label={t('ui:window.tools')}>
      <AlertsButton onGo={openRoute} />
      <PrivacyMaskButton />
      <button type="button" data-help-open="" aria-haspopup="dialog" aria-expanded={open} onClick={toggle}>
        <ShellIcon name="help" />
        <span>{t('ui:top.help')}</span>
      </button>
    </div>
  );
}
