/**
 * app/window/SideMenu.tsx — 창 왼쪽의 메뉴 넷과 맨 아래 설정 그림
 *
 * 설정 그림 위의 한 줄은 평소에 없다(side-note). 메뉴를 접어도 그 한 줄은 창 왼쪽 아래에 남는다.
 * 모양은 assets/css/window.css. 호출 흐름: AppShell → <SideMenu/>.
 */
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ShellIcon } from '../shell/ShellIcon';
import { MENU_PAGES, type MenuPage, type Page } from './pages';
import type { SideNote } from './side-note';

const NAME_KEYS: Record<MenuPage, string> = {
  now: 'ui:window.now', sessions: 'ui:window.sessions', docs: 'ui:window.docs', usage: 'ui:window.usage',
};
const UPDATE_KEYS = {
  available: 'ui:window.update-available', installing: 'ui:window.update-installing', failed: 'ui:window.update-failed',
} as const;

export interface SideMenuProps {
  page: Page;
  /** 지금 할 일의 수. 0 과 모름(null)은 보이지 않는다. */
  todo: number | null;
  note: SideNote | null;
  hidden: boolean;
  onSelect: (page: Page) => void;
  onNote: (note: SideNote) => void;
}

export function SideMenu({ page, todo, note, hidden, onSelect, onNote }: SideMenuProps): ReactElement | null {
  const { t } = useTranslation();
  const line = note && <NoteLine note={note} onNote={onNote} />;
  if (hidden) return line && <div className="win-note-alone">{line}</div>;
  return (
    <nav className="win-side" aria-label={t('ui:window.menu')}>
      {MENU_PAGES.map((p) => (
        <button key={p} type="button" className="win-nav" data-page={p} aria-current={p === page ? 'page' : undefined} onClick={() => onSelect(p)}>
          <span>{t(NAME_KEYS[p])}</span>
          {p === 'now' && todo ? <span>{todo}</span> : null}
        </button>
      ))}
      <div className="win-side-end">
        {line}
        <button
          type="button"
          className="win-gear"
          data-page="settings"
          aria-current={page === 'settings' ? 'page' : undefined}
          aria-label={t('ui:window.settings')}
          data-tip={t('ui:window.settings')}
          onClick={() => onSelect('settings')}
        >
          <ShellIcon name="gear" />
        </button>
      </div>
    </nav>
  );
}

function NoteLine({ note, onNote }: { note: SideNote; onNote: (note: SideNote) => void }): ReactElement {
  const { t } = useTranslation();
  const text = note.kind === 'offline' ? t('ui:window.offline') : note.kind === 'settings' ? note.label : t(UPDATE_KEYS[note.state]);
  return (
    <div role="status">
      <button type="button" className="win-note" data-side-note={note.kind} disabled={note.kind === 'update' && note.state === 'installing'} onClick={() => onNote(note)}>
        {text}
      </button>
    </div>
  );
}
