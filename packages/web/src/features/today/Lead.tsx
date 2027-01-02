/**
 * features/today/Lead.tsx — 그림 왼쪽 위의 글: 평소의 몇 배, 사용량과 평소와 내 요청
 *
 * 나를 기다리는 일이 있으면 그것이 큰 자리를 갖고(AskLead) 몇 배는 작은 한 줄이 된다.
 */
import type { ReactElement, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { DayPicture, NowWaiting } from '@spyglass/types';
import { clockName, dayName, usedName, weekdayName } from '../../components/picture/words';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { AskLead } from './AskLead';
import { saidOf, shortName, timesName, type NearLimit, type Sum } from './sums';
import type { Away } from './use-away';
import { Used } from './Used';

export interface LeadProps {
  place: RefObject<HTMLDivElement>;
  /** 기록이 끊겼는지 아직 몰라 보이지 않게 자리만 잡나. 그림이 먼저 선 뒤에 글이 서면 산의 높이가 바뀐다. */
  hold: boolean;
  day: DayPicture;
  sum: Sum;
  /** 나를 기다리는 일, 오래된 것부터. */
  asks: NowWaiting[];
  away: Away | null;
  /** 비운 사이 답이 온 대화와, 다른 Claude 가 맡아 끝낸 일의 수. 아직 모르면 null. */
  came: { answered: number; workers: number } | null;
  /** 사용량을 그림이 가운데에 적는 테마인가. 여기서는 되풀이하지 않는다. */
  round: boolean;
  /** 7일 한도가 거의 찼으면 그 값과 다시 0 이 되는 때. 아니면 null. */
  limit: NearLimit | null;
  onRead: (ask: NowWaiting) => void;
  /** 수로만 적은 나머지 물음을 연다. */
  onMore: () => void;
}

export function Lead({ place, hold, day, sum, asks, away, came, round, limit, onRead, onMore }: LeadProps): ReactElement {
  const { t } = useTranslation();
  const ratio = sum.ratio === null ? null : t('ui:today.ratio', { n: timesName(sum.ratio) });
  const usual = sum.usual === null ? null : { name: t(day.range === 'day' ? 'ui:today.sofar' : 'ui:today.usual'), value: usedName(sum.usual) };
  const count = sum.asks === null ? null : t('ui:today.asks-count', { n: sum.asks.toLocaleString() });

  if (asks.length > 0) {
    return (
      <div className="today-lead" data-ask data-hold={hold || undefined} ref={place}>
        <AskLead asks={asks} onRead={onRead} onMore={onMore} />
        <p className="today-line">
          {ratio && <b>{ratio}</b>}
          {!round && <Used tokens={sum.tokens}>{t('ui:today.used')} {usedName(sum.used)}</Used>}
          {usual && <span>{usual.name} {usual.value}</span>}
          {count && <span>{t('ui:today.asks')} {count}</span>}
        </p>
      </div>
    );
  }
  // 견줄 평소가 없으면 사용량이 큰 글이다. 밑에 또 적지 않는다.
  const isBig = !away && !round && ratio === null && !(day.range === 'day' && sum.used === 0);
  return (
    <div className="today-lead" data-hold={hold || undefined} ref={place}>
      {away ? <AwayWords away={away} came={came} /> : <BigWords day={day} sum={sum} ratio={ratio} round={round} limit={limit} />}
      <dl className="today-nums">
        {!round && !isBig && <div><dt>{t('ui:today.used')}</dt><dd><Used tokens={sum.tokens}>{usedName(sum.used)}</Used></dd></div>}
        {usual && <div><dt>{usual.name}</dt><dd>{usual.value}</dd></div>}
        {count && <div><dt>{t('ui:today.asks')}</dt><dd>{count}</dd></div>}
      </dl>
    </div>
  );
}

function BigWords({ day, sum, ratio, round, limit }: { day: DayPicture; sum: Sum; ratio: string | null; round: boolean; limit: NearLimit | null }): ReactElement {
  const { t } = useTranslation();
  const alias = usePrivacyAlias();
  const said = saidOf(day);
  const share = limit && day.range === 'day' ? <LimitWords limit={limit} /> : said && (said.kind === 'day'
    ? t('ui:today.peak', { day: dayName(said.at), percent: said.percent })
    : t('ui:today.share', { name: shortName(alias.session(day.alias_no[said.id], day.names[said.id])) || t('ui:talks.file.no-ask'), percent: said.percent }));
  const compare = sum.daysLeft > 0 ? t('ui:first.compare', { n: sum.daysLeft, count: sum.daysLeft }) : null;
  const near = limit && day.range === 'day' ? share : null;
  if (day.range === 'day' && sum.used === 0) return <><h1>{t('ui:today.none')}</h1><p>{share ?? compare}</p></>;
  if (ratio) return <><h1>{ratio}</h1><p>{share}</p></>;
  const first = sum.first ? t('ui:first.day-one') : null;
  // 둥근 그림은 가운데에 사용량을 적으므로 여기에 또 적지 않는다.
  if (round) return <><h1>{first ?? compare ?? t('ui:today.used')}</h1><p>{near ?? (first ? compare : share)}</p></>;
  return <><h1><Used tokens={sum.tokens}>{t('ui:today.used')} {usedName(sum.used)}</Used></h1><p>{near ?? compare ?? share}</p></>;
}

function LimitWords({ limit }: { limit: NearLimit }): ReactElement {
  const { t } = useTranslation();
  const { percent, old, resetsAt } = limit;
  return <>{t('ui:panels.limit-seven')} <b>{old ? t('ui:quota.at-least', { pct: percent }) : `${percent}%`}</b> · {t('ui:panels.limit-reset', { when: `${weekdayName(resetsAt)} ${clockName(resetsAt)}` })}</>;
}

function AwayWords({ away, came }: { away: Away; came: LeadProps['came'] }): ReactElement {
  const { t } = useTranslation();
  const lines = came ? [
    t('ui:today.away-came', { n: came.answered }),
    came.workers > 0 ? t('ui:today.away-workers', { n: came.workers }) : null,
    away.days > 7 ? t('ui:today.away-week') : null,
  ] : [];
  return <><h1>{t('ui:today.away', { n: away.days, count: away.days })}</h1>{lines.map((line) => line && <p key={line}>{line}</p>)}</>;
}
