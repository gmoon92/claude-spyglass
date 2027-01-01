/**
 * features/settings/SettingsScreen.tsx — 「설정」(/settings, /settings#<줄>). 연결, 저장 공간, 언어, 알림, 이름 가리기, 단축키, 문제 알리기
 *
 * 줄과 주소는 settings-rows, 말은 settings-words 가 정한다. 여기서는 읽은 값과 누른 일을 잇는다.
 * 호출 흐름: App.AppRoutes → <SettingsScreen/> → PaneScreen · InstallPreviewPanel · CleanupDialog.
 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useBack, useLeave, useStay } from '../../app/window/use-return';
import { PaneScreen } from '../../components/pane/PaneScreen';
import { usePaneToast } from '../../components/pane/use-pane-toast';
import { copyToClipboard } from '../../lib/clipboard';
import { fmtClock, fmtRelative } from '../../lib/formatters';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { setPrivacyMask } from '../../lib/privacy-mask';
import { formatBytes } from '../../lib/settings-format';
import { requestStatusRefresh, useStatus } from '../../lib/status-api';
import { useHelpStore } from '../../stores/help-store';
import { useVersionStore } from '../../stores/version-store';
import { viewKey } from '../../stores/view-store';
import type { AlertKind } from '../alerts/alert-text';
import { CleanupDialog } from './CleanupDialog';
import { shareText } from './diagnostic-info';
import { InstallPreviewPanel } from './InstallPreviewPanel';
import { fetchDiagnosticBundle } from './install-sources';
import { rowOfHash, settingsPath, SETTINGS_ROWS, type SettingsRowId } from './settings-rows';
import { settingsWords } from './settings-words';
import type { SheetAction } from './sheet-logic';
import { useAlerts } from './use-alerts';
import { useCleanup } from './use-cleanup';
import { useInstall } from './use-install';
import { useAsyncResource } from './use-settings-diag';

const COPIED_MS = 2_200;

export function SettingsScreen(): ReactElement {
  const { t: translate, i18n } = useTranslation();
  const t = (key: string, vars?: Record<string, unknown>): string => translate(key, vars) as unknown as string;
  const { hash } = useLocation();
  const privacy = usePrivacyAlias();
  const stay = useStay();
  const leave = useLeave();
  const back = useBack();
  const [toast, notify] = usePaneToast();
  const [copied, setCopied] = useState(false);

  const status = useStatus({ keepLastOnError: true });
  const bundle = useAsyncResource(fetchDiagnosticBundle, viewKey('settings-bundle'));
  const cleanup = useCleanup();
  const [alerts, mute, retryAlerts] = useAlerts();
  // 메뉴 아래의 한 줄도 따로 상태를 읽고 있어 모두 다시 읽게 한다.
  const reload = (): void => { requestStatusRefresh(); bundle.refetch(); cleanup.refetch(); };
  const install = useInstall(reload);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const row = rowOfHash(hash);
  const share = useMemo(
    () => (bundle.data && !status.loading ? shareText({ status: status.data, ...bundle.data }, Date.now(), navigator.userAgent) : null),
    [bundle.data, status.data, status.loading],
  );
  const copy = (text: string, done: () => void): void => {
    void copyToClipboard(text, (label) => (label === 'Copied' ? done() : notify(t('ui:settings-pane.copy-failed'))));
  };
  const fix = (action: SheetAction): void => {
    switch (action.kind) {
      case 'copy': copy(action.text ?? '', () => notify(t('ui:settings-pane.copied'))); break;
      case 'open-update': useVersionStore.getState().openModal(false); break;
      case 'recheck': recheck(); break;
      case 'restart-graph': install.ask('restart-graph'); break;
      default: install.start(action.kind);
    }
  };
  const recheck = (): void => {
    reload();
    void useVersionStore.getState().recheckNow().then(requestStatusRefresh, () => undefined);
  };
  const muteKinds = (kinds: readonly AlertKind[]): void => {
    const before = alerts?.muted ?? [];
    void mute(kinds).then((ok) => {
      if (!ok) notify(t('ui:settings-pane.bell.failed'));
      else if (Math.abs(kinds.length - before.length) > 1) notify(t('ui:settings-pane.bell.done'), () => void mute(before));
    });
  };

  const words = settingsWords({
    t, privacy, install, cleanup, alerts, share, copied,
    lang: i18n.language, ago: fmtRelative, clock: fmtClock, size: formatBytes,
    status: status.loading && !status.data ? undefined : status.data,
    bundle: bundle.data,
    act: {
      recheck, fix, retryAlerts,
      reinstall: () => install.start('reinstall'),
      update: () => useVersionStore.getState().openModal(false),
      ask: install.ask,
      confirm: install.confirm,
      cancel: install.close,
      clean: cleanup.show,
      lang: (lang) => void i18n.changeLanguage(lang),
      mute: muteKinds,
      open: leave,
      mask: setPrivacyMask,
      terms: useHelpStore.getState().toggle,
      copy: (text) => copy(text, () => setCopied(true)),
    },
  });
  const all = SETTINGS_ROWS.map((id) => ({ id, ...words(id) }));
  const asking = row === 'link' && install.asking !== null;

  return (
    <>
      <PaneScreen
        items={all.map(({ id, name, why }) => ({ id, name, why }))}
        selected={row}
        onSelect={(id) => { if (!install.busy) install.close(); stay(settingsPath(id as SettingsRowId)); }}
        detail={all.find((x) => x.id === row)?.detail ?? null}
        back={asking ? { label: t('ui:settings-pane.link.name'), run: () => { if (!install.busy) install.close(); } } : back}
      />
      {install.preview ? (
        <InstallPreviewPanel
          t={t}
          hook={install.preview.hook}
          proxy={install.preview.proxy}
          place={t('ui:settings-pane.link.undo-place')}
          busy={install.busy}
          error={install.refused && t(install.refused.key, install.refused.vars)}
          onApply={install.apply}
          onCancel={install.close}
        />
      ) : null}
      {cleanup.open ? (
        <CleanupDialog
          t={t}
          job={cleanup.job}
          fmtSize={formatBytes}
          onStarted={cleanup.started}
          onDone={cleanup.finished}
          onClose={cleanup.close}
          onCopy={(text) => copy(text, () => notify(t('ui:settings-pane.copied')))}
        />
      ) : null}
      {toast}
    </>
  );
}
