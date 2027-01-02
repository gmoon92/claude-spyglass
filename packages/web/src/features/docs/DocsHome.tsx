/**
 * features/docs/DocsHome.tsx — 「문서」의 한눈: 무엇이 되풀이되나, 어느 문서가 일하고 있나
 *
 * 다 읽기 전에는 「없음」이라고 하지 않는다. 못 읽은 것과 없는 것을 가른다.
 * 호출 흐름: DocsScreen → <DocsHome/> → AgainRows · DocsWeave.
 */
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgainRow } from '@spyglass/types';
import { Icon } from '../../components/kit/Icon';
import type { DocUseState } from '../../lib/docs-health-api';
import { AgainRows, type AgainRowsProps } from './again/AgainRows';
import type { AgainActs, AgainFeed } from './again/use-again';
import { cutAt } from './cut-at';
import { DocsFold } from './DocsFold';
import { DocsWeave, useWeave } from './DocsWeave';

/** 접기 전에 보이는 「또」. */
const TOP = 5;

export interface DocsHomeProps {
  feed: AgainFeed;
  acts: AgainActs;
  onAgain: AgainRowsProps['onOpen'];
  onDoc: (id: number, day?: string) => void;
}

export function DocsHome({ feed, acts, onAgain, onDoc }: DocsHomeProps): ReactElement {
  const { t } = useTranslation();
  const { value, live, stopped, failed, again } = feed;
  const weave = useWeave(value?.recorded_from ?? null);
  const docs = (state: DocUseState): number => weave.rows?.filter((r) => r.state === state).length ?? 0;
  const said = live.filter((r) => r.kind === 'said').length;
  const stuck = live.length - said;
  const top = cutAt(live.length, TOP);
  // 쓴 지 며칠 안 됐거나 지난 기록을 세는 중이면 없는 것이 아니라 아직 모르는 것이다.
  const soon = value !== null && (value.recorded_from === null || daysTo(value.recorded_from, value.to) < 7);
  const rows = (list: readonly AgainRow[]): ReactNode => value && <AgainRows rows={list} range={value} acts={acts} onOpen={onAgain} />;
  return (
    <>
      <header className="docs-top kit-num">
        {value && live.length > 0 ? (
          <>
            <h1 className="kit-big">{t('ui:again.word.count', { n: live.length, count: live.length })}</h1>
            <p>{[said > 0 && t('ui:again.word.said-count', { n: said }), stuck > 0 && t('ui:again.word.stuck-count', { n: stuck })].filter(Boolean).join(' · ')}</p>
            {value.filling ? <p className="kit-sub kit-small">{t('ui:again.filling')}</p> : null}
          </>
        ) : value ? (
          <>
            <h1 className="kit-big">{t(value.filling ? 'ui:first.again-filling' : soon ? 'ui:first.again-soon' : 'ui:first.again-none')}</h1>
            {value.filling || soon ? null : <p>{t('ui:again.none-what')}</p>}
          </>
        ) : failed ? (
          <>
            <h1 className="kit-big">{t('ui:unread.head')}</h1>
            <button type="button" className="kit-btn main" onClick={() => { again(); weave.again(); }}>{t('ui:now.down.button')}</button>
          </>
        ) : null}
        {weave.rows && weave.rows.length > 0 && (weave.judged || !weave.counting) ? <p className="docs-count kit-sub kit-small">{t('ui:docs-home.called', { n: docs('used') })}{docs('unused') > 0 ? ` · ${t('ui:docs-home.never', { n: docs('unused') })}` : ''}</p> : null}
      </header>
      {rows(live.slice(0, top))}
      {live.length > top ? <DocsFold name={t('ui:again.rest', { n: live.length - top })}>{rows(live.slice(top))}</DocsFold> : null}
      {stopped.length > 0 ? <DocsFold icon={<Icon name="open" tone="brand" />} name={t('ui:again.stopped-n', { n: stopped.length })}>{rows(stopped)}</DocsFold> : null}
      {value && value.away.length > 0 ? (
        <DocsFold name={t('ui:again.away-n', { n: value.away.length })}>
          <AgainRows rows={value.away} range={value} acts={acts} onOpen={onAgain} away />
        </DocsFold>
      ) : null}
      {/* 둘 다 못 읽었으면 말과 단추는 머리의 하나뿐이고, 그 단추가 둘을 다시 읽는다. */}
      <DocsWeave weave={weave} told={failed && !value} ahead={live[0]?.ahead ?? 0} onDoc={onDoc} />
    </>
  );
}

const daysTo = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
