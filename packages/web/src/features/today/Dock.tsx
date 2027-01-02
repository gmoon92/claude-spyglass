/**
 * features/today/Dock.tsx — 그림 아래: 가장 잦은 반복되는 문제 한 줄과 답이 온 대화 셋
 *
 * 없는 것은 자리를 만들지 않는다. 있는지 아직 모르는 것은 같은 크기의 보이지 않는 자리를 둔다. 그림이 먼저 선 뒤에 오면 땅이 그만큼 오르기 때문이다.
 * 비웠다 온 날은 답이 온 대화가 먼저다. 메뉴가 좁아지면 많이 쓴 대화의 이름이 여기로 내려온다.
 */
import type { ReactElement, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgainRow, TalkMinis } from '@spyglass/types';
import { useFrameStore } from '../../components/frame/frame-store';
import { TopTalks } from '../../components/frame/TopTalks';
import { useTopToday } from '../../components/frame/use-day';
import { Icon } from '../../components/kit/Icon';
import { Picture } from '../../components/picture/Picture';
import { miniWeight } from '../../components/picture/values';
import { whenName } from '../../components/picture/words';
import { usePrivacyAlias } from '../../lib/privacy-alias';
import { wallWords } from '../../lib/wall-words';
import { leftSays } from '../now/now-words';
import type { FoldRow } from '../now/now-rows';
import type { Glance } from './use-glance';

/** 줄 전체가 단추라 그 안의 그림은 초점도 누름도 받지 않는다. React 18 의 형에는 inert 가 없다. */
const STILL = { inert: '' } as object;
/** 자리를 잴 때 쓰는 가장 긴 수. 좁은 창에서는 문장이 두 줄이 된다. */
const LONGEST = { days: 30, count: 30, times: 999, talks: 99 };

export interface DockProps {
  place: RefObject<HTMLDivElement>;
  /** 아직 세우지 않고 자리에만 두나(use-stand.ts). */
  waiting?: boolean;
  /** 아직 답이 오지 않아 있는지 모르는 것. */
  unsure: Glance['unsure'];
  again: AgainRow | null;
  cards: FoldRow[];
  /** 읽는 중이면 null. 한 것이 없는 대화에는 그릴 것이 없다. */
  minis: TalkMinis['talks'] | null;
  /** 이름을 메뉴 대신 여기에 적나. */
  names: boolean;
  /** 비웠다 왔나. */
  away: boolean;
  /** 되감은 동안 반복되는 문제의 자리에 서는 줄. 반복되는 문제가 없던 날에 새로 세우면 손잡이를 덮으므로 그때는 없다. */
  then: ReactElement | null;
  onAgain: (row: AgainRow) => void;
  onCard: (row: FoldRow) => void;
}

export function Dock({ place, waiting, unsure, again, cards, minis, names, away, then, onAgain, onCard }: DockProps): ReactElement {
  const { t, i18n } = useTranslation();
  const alias = usePrivacyAlias();
  const now = Date.now();
  const top = useTopToday(true);
  const unread = useFrameStore((s) => s.day.value === null && s.day.waiting);
  const most = Math.max(0, ...cards.map((c) => (minis?.[c.sessionId] ? miniWeight(minis[c.sessionId]) : 0)));

  const strip = again ? then ?? (
    <button type="button" className="today-strip" onClick={() => onAgain(again)}>
      {again.kind === 'said' ? <Icon name="again" tone="said" /> : <Icon name="wall" tone="stuck" />}
      <span>
        <b>{again.kind === 'said' ? t('ui:today.again-said', { name: alias.input(again.name) }) : t('ui:today.again-stuck', { name: wallWords(t, again.explain, again.tool).name })}</b>
        <small>{t(again.kind === 'said' ? 'ui:today.save-said' : 'ui:today.save-stuck', { days: again.days, count: again.days, times: again.times, talks: again.talks })}</small>
      </span>
      <span className="today-road" {...STILL}><Picture kind="path" data={again} label="" /></span>
      <Icon name="go" />
    </button>
  ) : unsure.again && (
    <div className="today-strip" data-hold aria-hidden="true">
      <Icon name="wall" />
      <span><b>&nbsp;</b><small>{t('ui:today.save-stuck', LONGEST)}</small></span>
      <span className="today-road" />
      <Icon name="go" />
    </div>
  );
  const back = cards.length > 0 ? (
    <div className="today-cards">
      {cards.map((c) => {
        const mini = minis?.[c.sessionId];
        const why = c.kind === 'finished' ? t('ui:today.answered', { ago: whenName(c.at, now, i18n.language, 'short') }) : `${leftSays(t, i18n.language, c).why} · ${whenName(c.at, now, i18n.language, 'short')}`;
        return (
          <button key={c.key} type="button" onClick={() => onCard(c)}>
            {(minis === null || !!mini?.cells.length) && <span className="today-mini">{mini && <Picture kind="talkMini" data={{ id: c.sessionId, mini, most, at: top?.indexOf(c.sessionId), until: c.at }} label="" />}</span>}
            <span><b>{alias.input(c.name ?? t('ui:talks.file.no-ask'))}</b><small>{why}</small></span>
          </button>
        );
      })}
    </div>
  ) : unsure.cards && (
    <div className="today-cards" data-hold aria-hidden="true"><button type="button" disabled><span className="today-mini" /></button></div>
  );
  return (
    <div className="today-dock" ref={place} data-waiting={waiting || undefined}>
      {names && (unread ? <div className="today-names" /> : <TopTalks few />)}
      {away ? <>{back}{strip}</> : <>{strip}{back}</>}
    </div>
  );
}
