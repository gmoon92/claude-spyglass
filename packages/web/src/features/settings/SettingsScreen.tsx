/**
 * features/settings/SettingsScreen.tsx — 「설정」(/settings, /settings#<줄>). 언어와 테마, 연결, 저장 공간, 알림, 이름 가리기, 개발자 패널, 단축키, 문제 알리기
 *
 * 줄과 주소는 settings-rows, 말은 settings-words 가 정한다. 여기서는 읽은 값과 누른 일을 잇는다.
 * 호출 흐름: App.AppRoutes → <SettingsScreen/> → PaneScreen · InstallPreviewPanel · CleanupDialog.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useBack, useLeave, useStay } from '../../app/window/use-return';
import { PaneScreen } from '../../components/pane/PaneScreen';
import { usePaneToast } from '../../components/pane/use-pane-toast';
import { setDevPanels, useDevPanels } from '../../components/panels/panels-store';
import { copyToClipboard } from '../../lib/clipboard';
import { fmtClock } from '../../lib/formatters';
import { whenName } from '../../lib/when';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { setPrivacyMask } from '../../lib/privacy-mask';
import { isInApp } from '../../lib/in-app';
import { formatBytes } from '../../lib/settings-format';
import { requestStatusRefresh, STATUS_VIEW, useStatus, type StatusPayload } from '../../lib/status-api';
import { useSummon } from '../../lib/summon';
import { useHelpStore } from '../../stores/help-store';
import { useVersionStore } from '../../stores/version-store';
import { readView, viewKey } from '../../stores/view-store';
import { themeNames, useTheme, useThemeStore } from '../../themes/theme-store';
import type { AlertKind } from '../alerts/alert-text';
import { CleanupDialog } from './CleanupDialog';
import { shareText } from './diagnostic-info';
import { InstallPreviewPanel } from './InstallPreviewPanel';
import { fetchDiagnosticBundle } from './install-sources';
import { rowOfHash, settingsPath, SETTINGS_ROWS, type SettingsRowId } from './settings-rows';
import { settingsWords } from './settings-words';
import type { SheetAction } from './sheet-logic';
import { useAlerts } from './use-alerts';
import { STORAGE_VIEW, useCleanup } from './use-cleanup';
import { useInstall } from './use-install';
import { useAsyncResource } from './use-settings-diag';

const COPIED_MS = 2_200;

/** 항목마다의 까닭. 마지막 기록의 때처럼 늘 바뀌는 것은 뺀다. */
const shapeOf = (status: StatusPayload | null): string => JSON.stringify(status?.items.map(({ id, reason }) => [id, reason]) ?? []);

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
  /** [다시 확인]을 누를 때의 모습. 다 읽으면 견주고 비운다. */
  const asked = useRef<string | null>(null);
  const [checked, setChecked] = useState<number | null>(null);

  const status = useStatus({ keepLastOnError: true });
  const bundle = useAsyncResource(fetchDiagnosticBundle, viewKey('settings-bundle'));
  const cleanup = useCleanup();
  const [alerts, mute, retryAlerts] = useAlerts();
  const summon = useSummon();
  const dev = useDevPanels();
  const { name: shownTheme } = useTheme();
  const theme = useThemeStore((s) => s.chosen) ?? shownTheme;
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
    () => (bundle.data && !status.loading ? shareText({ status: status.data, ...bundle.data }, Date.now(), navigator.userAgent, privacy.masked ? privacy.content : undefined) : null),
    [bundle.data, status.data, status.loading, privacy],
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
    const was = shapeOf(status.data);
    const reread = (): void => { asked.current = was; requestStatusRefresh(); };
    void useVersionStore.getState().recheckNow().then(reread, reread);
  };
  useEffect(() => {
    if (asked.current === null || !status.data) return;
    setChecked(asked.current === shapeOf(status.data) ? Date.now() : null);
    asked.current = null;
  }, [status.data]);
  const muteKinds = (kinds: readonly AlertKind[]): void => {
    const before = alerts?.muted ?? [];
    const change = (to: readonly AlertKind[], done?: () => void): void => {
      void mute(to).then((ok) => (ok ? done?.() : notify(t('ui:settings-pane.bell.failed'))));
    };
    change(kinds, () => {
      if (Math.abs(kinds.length - before.length) > 1) notify(t('ui:settings-pane.bell.done'), () => change(before));
    });
  };

  const words = settingsWords({
    t, privacy, install, cleanup, alerts, summon, dev, share, copied, app: isInApp(),
    lang: i18n.language, theme: themeNames().length > 1 ? theme : null, ago: (at) => whenName(at, Date.now(), i18n.language), clock: fmtClock, size: formatBytes,
    status: status.loading && !status.data ? undefined : status.data,
    old: {
      status: status.failed && status.data ? readView(STATUS_VIEW)?.at ?? null : null,
      storage: cleanup.failed && cleanup.storage ? readView(STORAGE_VIEW)?.at ?? null : null,
    },
    checked, bundle: bundle.data,
    act: {
      recheck, fix, retryAlerts,
      retryStatus: () => status.refresh({ fresh: true }),
      retryStorage: cleanup.refetch,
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
      dev: setDevPanels,
      terms: useHelpStore.getState().toggle,
      copy: (text) => copy(text, () => setCopied(true)),
    },
  });
  const all = SETTINGS_ROWS.map((id) => ({ id, ...words(id) }));
  const asking = row === 'link' && install.asking !== null;

  return (
    <>
      <PaneScreen
        items={all.map(({ id, name, why, mark }) => ({ id, name, why, mark }))}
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
