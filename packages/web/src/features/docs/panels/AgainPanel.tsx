/**
 * features/docs/panels/AgainPanel.tsx — 반복되는 문제 모두, 그 밑에 도구마다의 실패와 걸린 시간
 *
 * 호출 흐름: components/panels/list → <AgainPanel/> → /api/again · ToolsGroup → /api/tool-stats.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AgainResponse, AgainRow } from '@spyglass/types';
import { againPath } from '../../../app/browse-route';
import { PanelFold } from '../../../components/panels/PanelFold';
import { LoadFailed } from '../../../components/LoadFailed';
import { usePrivacyAlias } from '../../../lib/privacy-alias';
import { useLiveRead } from '../../../lib/use-live-read';
import { useSSEStore } from '../../../stores/sse-store';
import { nameWords, rowWords, timesWords } from '../again/again-words';
import { ToolsGroup } from './ToolsGroup';

export function AgainPanel(): ReactElement {
  const { t } = useTranslation();
  const { value, failed, again } = useLiveRead<AgainResponse>('/api/again', true, useSSEStore((s) => s.againMoves));
  const live = value?.rows.filter((r) => !r.stopped) ?? [];
  const stopped = value?.rows.filter((r) => r.stopped) ?? [];
  return (
    <>
      <section className="panel-group" aria-busy={(!value && !failed) || undefined}>
        {failed ? <LoadFailed onRetry={again} /> : null}
        {value && live.length + stopped.length + value.away.length === 0 ? <small>{t(value.filling ? 'ui:again.filling' : 'ui:first.again-none')}</small> : null}
        {live.length > 0 ? <Rows rows={live} /> : null}
        {stopped.length > 0 ? <PanelFold name={t('ui:again.stopped-n', { n: stopped.length })}><Rows rows={stopped} /></PanelFold> : null}
        {value && value.away.length > 0 ? <PanelFold name={t('ui:again.away-n', { n: value.away.length })}><Rows rows={value.away} /></PanelFold> : null}
      </section>
      <ToolsGroup />
    </>
  );
}

function Rows({ rows }: { rows: readonly AgainRow[] }): ReactElement {
  const { t } = useTranslation();
  const hide = usePrivacyAlias();
  return (
    <ul className="panel-turns">
      {rows.map((r) => <li key={r.id}><Link to={againPath(r.id)}><span>{nameWords(hide, r, rowWords(t, hide, r))}</span><small>{timesWords(t, r)}</small></Link></li>)}
    </ul>
  );
}
