/** app/window/icons.tsx — 메뉴의 기호. 길 한 줄과 채운 조각 하나로 그린 시안 그대로다. */
import type { ReactElement, ReactNode } from 'react';
import type { Page } from './pages';

const SHAPES: Partial<Record<Page, ReactNode>> = {
  today: <><path d="M2.5 15h5l5.2-7.2" /><circle className="fill" cx="14.6" cy="5.4" r="3" /></>,
  sessions: <><path d="M3 5.5h14M3 14.5h5" /><rect className="fill" x="10" y="11.6" width="7.4" height="5.8" rx="2" /><path d="M3 10h5" /></>,
  docs: <><path d="M2.5 10H7M13 10h4.5" /><path className="fill" d="M8 3h1.8v14H8zM10.6 3h1.8v4.2h-1.8zM10.6 12.8h1.8V17h-1.8z" /></>,
  settings: <><path d="M2.5 6.5h5M12.5 6.5h5M2.5 13.5h9" /><circle className="fill" cx="10" cy="6.5" r="2.4" /><circle className="fill" cx="14" cy="13.5" r="2.4" /></>,
};

export const PageIcon = ({ page }: { page: Page }): ReactElement => <svg className="win-icon" viewBox="0 0 20 20" aria-hidden="true">{SHAPES[page]}</svg>;
