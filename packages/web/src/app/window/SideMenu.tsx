/**
 * app/window/SideMenu.tsx — 창 왼쪽의 메뉴 셋과 맨 아래 설정
 *
 * 화면의 이름, 「오늘」에서는 많이 쓴 대화, 맨 아래에 테마와 설정. 좁으면 기호와 작은 이름만 남는다.
 * 설정 위의 한 줄은 평소에 없다(side-note). 메뉴를 접어도 그 한 줄은 창 왼쪽 아래에 남는다.
 * 모양은 app/window/frame.css. 호출 흐름: AppShell → <SideMenu/>.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { TopTalks } from '../../components/frame/TopTalks';
import { Icon } from '../../components/kit/Icon';
import { useTheme } from '../../themes/theme-store';
import { PageIcon } from './icons';
import { MENU_PAGES, PAGE_NAME_KEYS, type Page } from './pages';
import type { SideNote } from './side-note';

const UPDATE_KEYS = {
  available: 'ui:window.update-available', installing: 'ui:window.update-installing', failed: 'ui:window.update-failed',
} as const;

/** 영어 「Conversations」와 일본어 「ドキュメント」는 좁은 메뉴에 들어가지 않는다. */
const SHORT_NAME_KEYS: Partial<Record<Page, string>> = { sessions: 'ui:window.sessions-short', docs: 'ui:window.docs-short' };

export interface SideMenuProps {
  page: Page;
  /** 지금 할 일의 수. 0 과 모름(null)은 보이지 않는다. */
  todo: number | null;
  note: SideNote | null;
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

export function SideMenu({ page, todo, note, asking = false, hidden, slim, talks, onSelect, onNote }: SideMenuProps): ReactElement | null {
  const { t } = useTranslation();
  const { attributes } = useTheme();
  const line = note && <NoteLine note={note} asking={asking} onNote={onNote} />;
  const nameOf = (p: Page): string => t((slim && SHORT_NAME_KEYS[p]) || PAGE_NAME_KEYS[p]);
  if (hidden) return line && <div className="win-note-alone" {...attributes}>{line}</div>;
  const item = (p: Page, name: string, count: number | null): ReactElement => (
    <button key={p} type="button" className="win-nav" data-page={p} aria-current={p === page ? 'page' : undefined} aria-label={p === 'settings' ? t('ui:window.look-say') : undefined} onClick={() => onSelect(p)}>
      <PageIcon page={p} />
      <span>{name}</span>
      {count ? <b>{count}</b> : null}
      {p === 'settings' ? <Icon name="globe" /> : null}
    </button>
  );
  return (
    <nav className="win-side" aria-label={t('ui:window.menu')} {...attributes}>
      {MENU_PAGES.map((p) => item(p, nameOf(p), p === 'today' ? todo : null))}
      {talks && !slim ? <TopTalks /> : null}
      <div className="win-side-end">
        {line}
        {item('settings', slim ? nameOf('settings') : t('ui:window.look-settings'), null)}
      </div>
    </nav>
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
