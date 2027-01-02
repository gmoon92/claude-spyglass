/** features/star/star-notice.ts — GitHub 별을 부탁하는 카드의 글과, 부탁할 때가 아닌 때(순수). 두 번째 카드가 마지막이다. */
import type { Notice } from '../../components/notice';
import type { Star } from './use-star';

const NEARLY_FULL = 85;

export interface Around {
  /** 업데이트의 카드가 있거나 막 끝났다. */
  update: boolean;
  /** 내 입력을 기다리는 대화의 수. 아직 모르면 null. */
  todo: number | null;
  /** 첫 화면이 연결이나 첫 기록을 크게 말하고 있다. */
  blank: boolean;
  /** 한도마다 쓴 양(%). */
  used: readonly number[];
  /** 오류나 끊긴 연결을 알리고 있다. */
  wrong: boolean;
  /** 「정보 가리기」를 켰다. 화면을 남에게 보이는 중일 수 있다. */
  masked: boolean;
  /** 설정이나 도움말을 보고 있다. */
  away: boolean;
}

export const isBadTime = ({ update, todo, blank, used, wrong, masked, away }: Around): boolean =>
  update || todo !== 0 || blank || used.some((n) => n > NEARLY_FULL) || wrong || masked || away;

export function starNotice({ turn, onStar, onLater }: Star, t: (key: string) => string): Notice | null {
  if (turn === null) return null;
  return {
    id: 'star',
    title: t('ui:star.title'),
    picture: { sky: 'star' },
    note: t('ui:star.say'),
    act: { label: t('ui:star.act'), onClick: onStar },
    rest: [{ label: t(turn === 1 ? 'ui:update.dialog.later' : 'ui:star.never'), onClick: onLater }],
    onEsc: onLater,
    chip: { wide: t('ui:star.on-github'), slim: 'GitHub' },
  };
}
