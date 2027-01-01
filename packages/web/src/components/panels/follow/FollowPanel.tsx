/** components/panels/follow/FollowPanel.tsx — 「따라가기」(K16). 켜 두면 새 차례로 데려가고, 지금 다루는 것을 보인다 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { NowRunning } from '@spyglass/types';
import { useNowStore } from '../../../features/now/now-store';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { LoadFailed } from '../../LoadFailed';
import type { PanelPlace } from '../types';

const workingOf = (talkId: string | null | undefined): NowRunning | undefined => useNowStore.getState().data?.running.find((r) => r.sessionId === talkId);

/** 작업 중인 대화에서만 켤 수 있다. 아직 모르면 막지 않는다. */
export const followBlocked = ({ talkId }: PanelPlace): string | null =>
  (useNowStore.getState().data && !workingOf(talkId) ? 'ui:panels.follow-none' : null);

export function FollowPanel({ talkId }: PanelPlace): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const { data, blank, refresh } = useNowStore();
  const talk = data?.running.find((r) => r.sessionId === talkId);
  if (!data) return <div className="panel-say">{blank === 'down' ? <LoadFailed onRetry={refresh} /> : null}</div>;
  if (!talk) return <p className="panel-say">{t('ui:panels.follow-none')}</p>;
  return (
    <p className="panel-pair">
      <b>{talk.doing === null ? t('ui:mac.working') : alias.content(talk.doing)}</b>
      {talk.doing === null ? null : <span>{t('ui:mac.working')}</span>}
    </p>
  );
}
