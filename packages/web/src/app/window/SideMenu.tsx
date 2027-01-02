/**
 * app/window/SideMenu.tsx — 창 왼쪽의 메뉴 셋과 맨 아래 설정
 *
 * 화면의 이름, 「오늘」에서는 많이 쓴 대화, 맨 아래에 테마와 설정. 좁으면 기호와 작은 이름만 남는다.
 * 설정 위의 한 줄은 평소에 없다(side-note). 메뉴를 접어도 그 한 줄은 창 왼쪽 아래에 남는다.
 * 안내 카드는 그 자리에 놓인다. 자리가 모자라거나 메뉴가 좁거나 접혀 있으면 단추 하나가 되고, 누르면 메뉴 옆에 펴진다.
 * 모양은 app/window/frame.css 와 components/notice/notice.css. 호출 흐름: AppShell → <SideMenu/>.
 */
import { useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { useShownShares } from '../../components/frame/rewind';
import { TopTalks } from '../../components/frame/TopTalks';
import { Icon } from '../../components/kit/Icon';
import { NoticeCard, NoticeView, useNoticeFit, useNoticeFocus, useUnfold, type Notice } from '../../components/notice';
import { useTheme } from '../../themes/theme-store';
import { PageIcon } from './icons';
import { MENU_PAGES, PAGE_NAME_KEYS, type Page } from './pages';
import type { SideNote } from './side-note';

const UPDATE_KEYS = {
  available: 'ui:top.update.available', installing: 'ui:window.update-installing', failed: 'ui:window.update-failed',
} as const;

/** 영어 「Conversations」와 일본어 「ドキュメント」는 좁은 메뉴에 들어가지 않는다. */
const SHORT_NAME_KEYS: Partial<Record<Page, string>> = { sessions: 'ui:window.sessions-short', docs: 'ui:window.docs-short' };

export interface SideMenuProps {
  page: Page;
  /** 지금 할 일의 수. 0 과 모름(null)은 보이지 않는다. */
  todo: number | null;
  note: SideNote | null;
  /** 앱이 먼저 건네는 카드. 같은 말을 하는 업데이트의 한 줄은 그동안 쉰다. */
  card?: Notice | null;
  /** [다시 연결하기]를 눌러 서버의 답을 기다리는 중인가. */
  asking?: boolean;
  hidden: boolean;
  /** 기호와 작은 이름만. */
  slim: boolean;
  /** 「많이 쓴 대화」를 보일 화면인가. */
  talks: boolean;
  onSelect: (page: Page) => void;
  onNote: (note: SideNote) => void;
}

export function SideMenu({ page, todo, note, card = null, asking = false, hidden, slim, talks, onSelect, onNote }: SideMenuProps): ReactElement | null {
  const { t, i18n } = useTranslation();
  const { attributes } = useTheme();
  const nav = useRef<HTMLElement>(null);
  const { open, toggle } = useUnfold(card);
  const rows = useShownShares().length;
  const fit = useNoticeFit(nav, card, slim || hidden, [i18n.language, attributes['data-theme'], talks && rows, note?.kind].join());
  const focus = useNoticeFocus();
  const line = note && !(note.kind === 'update' && card && card.id !== 'star') ? <NoteLine note={note} asking={asking} onNote={onNote} /> : null;
  const chip = card && fit === 'chip' ? <NoticeChip notice={card} slim={slim} open={open} onToggle={toggle} /> : null;
  const out = card && chip && open ? (
    <div className="notice-out" data-beside={hidden ? 'alone' : slim ? 'slim' : 'wide'} {...attributes}><NoticeCard notice={card} fit="out" focus={focus} /></div>
  ) : null;
  const nameOf = (p: Page): string => t((slim && SHORT_NAME_KEYS[p]) || PAGE_NAME_KEYS[p]);
  if (hidden) return line || chip ? <div className="notice-stack">{out}<div className="win-note-alone" {...attributes}>{line}{chip}</div></div> : null;
  const item = (p: Page, name: string, count: number | null): ReactElement => (
    <button key={p} type="button" className="win-nav" data-page={p} aria-current={p === page ? 'page' : undefined} aria-label={p === 'settings' ? t('ui:window.look-say') : undefined} onClick={() => onSelect(p)}>
      <PageIcon page={p} />
      <span>{name}</span>
      {count ? <b>{count}</b> : null}
      {p === 'settings' ? <Icon name="globe" /> : null}
    </button>
  );
  return (
    <>
    <nav ref={nav} className="win-side" aria-label={t('ui:window.menu')} {...attributes}>
      {MENU_PAGES.map((p) => item(p, nameOf(p), p === 'today' ? todo : null))}
      {talks && !slim ? <TopTalks /> : null}
      <div className="win-side-end">
        {line}
        {card && fit !== 'chip' ? <NoticeCard notice={card} fit={fit} focus={focus} /> : chip}
        {item('settings', slim ? nameOf('settings') : t('ui:window.look-settings'), null)}
      </div>
    </nav>
    {out}
    </>
  );
}

function NoticeChip({ notice, slim, open, onToggle }: { notice: Notice; slim: boolean; open: boolean; onToggle: () => void }): ReactElement {
  return (
    <button type="button" className="win-nav notice-chip" data-notice-chip={notice.id} aria-label={notice.title} aria-expanded={open} onClick={onToggle}>
      <NoticeView {...notice.picture ?? { sky: 'sun' }} />
      <span>{slim ? notice.chip.slim : notice.chip.wide}</span>
    </button>
  );
}

function NoteLine({ note, asking, onNote }: { note: SideNote; asking: boolean; onNote: (note: SideNote) => void }): ReactElement {
  const { t } = useTranslation();
  const text = note.kind === 'offline' ? t('ui:window.offline') : note.kind === 'settings' ? note.label : t(UPDATE_KEYS[note.state]);
  return (
    <div role="status">
      <button type="button" className="win-note" data-side-note={note.kind} disabled={note.kind === 'offline' ? asking : note.kind === 'update' && note.state === 'installing'} onClick={() => onNote(note)}>
        {text}
        {note.kind === 'settings' ? <span className="win-note-todo">{note.todo}</span> : null}
      </button>
    </div>
  );
}
