/** menubar/main.tsx — 메뉴 막대의 작은 창이 시작하는 곳. 문구를 다 받은 뒤에 그린다. */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { i18next } from '../lib/i18n';
import { showHiddenWord } from '../stores/show-hidden-word';
import { MenuBar } from './MenuBar';

showHiddenWord(i18next);
void i18next.loadNamespaces('ui').catch(() => undefined).then(() => {
  createRoot(document.getElementById('menubar')!).render(<StrictMode><MenuBar /></StrictMode>);
});
