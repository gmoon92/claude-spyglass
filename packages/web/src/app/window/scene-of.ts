/** app/window/scene-of.ts — 화면이 어느 장면인가. 창 머리와 패널은 장면마다 다르다. 설정에는 둘 다 없다. */
import type { PanelScene } from '../../components/panels/types';
import { docsView } from '../../lib/docs-path';
import type { Page } from './pages';

const SCENES: Record<Page, PanelScene | null> = { today: 'today', sessions: 'talk', docs: 'docs', settings: null };

/** 「문서」의 「다듬기」는 그림이 창 전체에 깔리고 패널이 다르다. */
export const sceneOf = (page: Page, { pathname, search }: { pathname: string; search: string }): PanelScene | null =>
  (page === 'docs' && docsView(pathname, search) === 'trim' ? 'trim' : SCENES[page]);
