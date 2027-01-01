/** features/today/RewindLead.tsx — 되감은 동안의 큰 글과 아래 한 줄. 모두 그 시각까지의 것이다. */
import type { ReactElement, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { DayHours, RewindAsk } from '@spyglass/types';
import type { RewindSum } from '../../components/frame/rewind';
import { Icon } from '../../components/kit/Icon';
import { clockName, usedName } from '../../components/picture/words';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { timesName } from './sums';

export function RewindLead({ place, until, sum, round }: { place: RefObject<HTMLDivElement>; until: number; sum: RewindSum; round: boolean }): ReactElement {
  const { t } = useTranslation();
  const when = sum.yesterday ? `${t('ui:picture.yesterday')} ${clockName(until)}` : clockName(until);
  return (
    <div className="today-lead" ref={place}>
      <h1>{sum.ratio === null ? t('ui:rewind.until', { when }) : t('ui:rewind.until-ratio', { when, ratio: timesName(sum.ratio) })}</h1>
      <dl className="today-nums">
        {!round && <div><dt>{t('ui:today.used')}</dt><dd>{usedName(sum.used)}</dd></div>}
        {sum.usual !== null && sum.ratio !== null && <div><dt>{t('ui:today.sofar')}</dt><dd>{usedName(sum.usual)}</dd></div>}
        <div><dt>{t('ui:today.asks')}</dt><dd>{t('ui:today.asks-count', { n: sum.asks.toLocaleString() })}</dd></div>
      </dl>
    </div>
  );
}

export function RewindAskLine({ ask, day, onOpen }: { ask: RewindAsk | null; day: DayHours; onOpen: (ask: RewindAsk) => void }): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  if (!ask) return <p className="today-strip"><span><b>{t('ui:rewind.ask-none')}</b></span></p>;
  const layer = day.talks.indexOf(ask.talkId) + 1;
  return (
    <button type="button" className="today-strip" onClick={() => onOpen(ask)}>
      <i className="today-layer" style={{ background: layer > 0 ? `var(--t${layer})` : 'var(--rest)' }} />
      <span><b>{ask.text === null ? t('ui:rewind.ask') : alias.input(ask.text)}</b><small>{t('ui:rewind.ask')} · {clockName(ask.at)}</small></span>
      <Icon name="go" />
    </button>
  );
}
