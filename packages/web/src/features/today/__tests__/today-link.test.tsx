/** 주소에 딸려 온 기간과 패널 — 창에 옮기고 주소에서 지운다 */
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { FRAME_START, useFrameStore } from '../../../components/frame/frame-store';
import { panels } from '../../../components/panels/list';
import { onPanels, usePanelsStore } from '../../../components/panels/panels-store';
import type { Panel } from '../../../components/panels/types';
import { useTodayLink } from '../use-today-link';

const LIMIT: Panel = { id: 'limit', titleKey: 't', whatKey: 'w', scenes: ['today'], render: () => null };
let root: Root;
let here = '';
function Link(): null {
  const l = useLocation();
  here = l.pathname + l.search;
  useTodayLink();
  return null;
}
const open = (path: string): void => act(() => root.render(<MemoryRouter key={path} initialEntries={[path]}><Link /></MemoryRouter>));
const shown = (): string[] => onPanels(usePanelsStore.getState(), 'today').map((p) => p.id);

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  useFrameStore.setState(FRAME_START);
  usePanelsStore.setState({ on: { today: [] }, unfolded: false });
  panels.push(LIMIT);
  root = createRoot(document.createElement('div'));
});
afterEach(() => { act(() => root.unmount()); panels.splice(panels.indexOf(LIMIT), 1); });

it('기간을 고르고 주소에서 지운다. 모르는 기간은 고르지 않는다', () => {
  open('/?range=week');
  expect([useFrameStore.getState().range, here]).toEqual(['week', '/']);
  open('/?range=year');
  expect([useFrameStore.getState().range, here]).toEqual(['week', '/']);
});

it('패널을 켠다. 이미 켜 두었으면 끄지 않고, 없는 패널은 남기지 않는다', () => {
  open('/?panel=limit');
  expect([shown(), usePanelsStore.getState().unfolded, here]).toEqual([['limit'], true, '/']);
  open('/?panel=limit&again');
  expect(shown()).toEqual(['limit']);
  open('/?panel=none');
  expect([usePanelsStore.getState().on.today, here]).toEqual([['limit'], '/']);
});
