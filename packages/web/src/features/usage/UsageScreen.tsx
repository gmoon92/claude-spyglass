/**
 * features/usage/UsageScreen.tsx — 「사용량」(/usage, /usage/<줄>). 오늘, 비싼 부탁, 길어진 대화, 지난주, 한도, 요청 기록
 *
 * 값은 usage-data 가 읽고, 줄과 말은 usage-rows 가 정한다. 모르는 줄의 주소면 첫 줄이다.
 * 호출 흐름: App.AppRoutes → <UsageScreen/> → PaneScreen.
 */
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { PaneBars, PaneSay } from '../../components/pane/PaneMiddle';
import { PaneRows } from '../../components/pane/PaneRows';
import { PaneScreen, type PaneAction, type PaneDetail } from '../../components/pane/PaneScreen';
import { usePaneToast } from '../../components/pane/use-pane-toast';
import { USAGE_PATH } from '../../app/app-mode-route';
import { useBack, useLeave, useStay } from '../../app/window/use-return';
import { copyToClipboard } from '../../lib/clipboard';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { useUsageData } from './usage-data';
import { usageRows, type UsageDetail } from './usage-rows';

const K = 'ui:usageView';

export function UsageScreen(): ReactElement {
  const { t, i18n } = useTranslation();
  const privacy = usePrivacyAlias();
  const { pathname } = useLocation();
  const leave = useLeave();
  const stay = useStay();
  const back = useBack();
  const [toast, notify] = usePaneToast();
  const [failedOnly, setFailedOnly] = useState(false);
  const [data, retry] = useUsageData(failedOnly);

  const rows = usageRows(data, { t, locale: i18n.language, privacy, now: Date.now() });
  const asked = pathname.slice(USAGE_PATH.length + 1);
  const current = rows.find((r) => r.id === asked) ?? rows[0];

  const go = (path: string): void => (path.startsWith(`${USAGE_PATH}/`) ? stay(path) : leave(path));
  const copy = (text: string): void => {
    const done = t(`${K}.copied`);
    void copyToClipboard(text, (label) => notify(label === done ? done : t(`${K}.copy-failed`)), done);
  };
  const actionOf = (button: NonNullable<UsageDetail['button']>): PaneAction =>
    ({ label: button.label, run: () => ('copy' in button ? copy(button.copy) : go(button.path)) });
  const only = { label: failedOnly ? t(`${K}.requests.show-all`) : t(`${K}.requests.only-failed`), run: () => setFailedOnly(!failedOnly) };
  const paneOf = ({ head, todo, say, bars, calls, button, more }: UsageDetail): PaneDetail => ({
    head,
    todo,
    middle: bars ? <PaneBars {...bars} />
      : say ? <PaneSay text={say} />
        : calls ? <PaneRows rows={calls.map(({ id, name, why, path }) => ({ id, name, why, copy: { id }, run: () => go(path) }))} /> : undefined,
    action: button && actionOf(button),
    more: more && { lead: more.lead, links: more.failedOnly ? [only] : more.links?.map(({ label, path }) => ({ label, run: () => go(path) })) },
  });

  return (
    <>
      <PaneScreen
        items={rows.map(({ id, name, why }) => ({ id, name, why }))}
        selected={current?.id ?? null}
        onSelect={(id) => stay(`${USAGE_PATH}/${id}`)}
        detail={current?.detail ? paneOf(current.detail) : null}
        empty={{ head: t(`${K}.failed`), action: { label: t(`${K}.retry`), run: retry }, alone: true }}
        back={back}
      />
      {toast}
    </>
  );
}
