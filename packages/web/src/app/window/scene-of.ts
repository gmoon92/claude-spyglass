/** app/window/scene-of.ts — 화면이 어느 장면인가. 창 머리와 패널은 장면마다 다르다. 설정에는 둘 다 없다. */
import type { PanelScene } from '../../components/panels/types';
import type { Page } from './pages';

const SCENES: Record<Page, PanelScene | null> = { today: 'today', sessions: 'talk', docs: 'docs', settings: null };

export const sceneOf = (page: Page): PanelScene | null => SCENES[page];
