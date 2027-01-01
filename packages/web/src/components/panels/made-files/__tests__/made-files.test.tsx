/** 「이 대화가 만들고 고친 것」 — 파일은 모두 지어냈고 문구는 열쇠로 온다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { TalkFile } from '@spyglass/types';
import { initialSSEState, useSSEStore } from '../../../../stores/sse-store';
import { setDevPanels } from '../../panels-store';
import { MadePanel } from '../MadePanel';

const file = (name: string, more: Partial<TalkFile> = {}): TalkFile => ({ path: `/made/up/${name}`, name, made: false, changes: 3, at: Date.now(), turnId: `turn ${name}`, state: 'here', ...more });
const mac = { icon: vi.fn(async () => 'data:,'), open: vi.fn(async () => true), look: vi.fn(), drag: vi.fn() };
const app = window as unknown as { electronAPI?: object };

let root: Root;
let host: HTMLElement;
let rows: TalkFile[];
let temp: number;
let asked: string[];
let committed: boolean | null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  app.electronAPI = { files: mac };
  asked = [];
  committed = false;
  temp = 0;
  rows = [file('a.md', { made: true }), file('b.md'), file('c.md', { state: 'gone' })];
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    asked.push(path);
    return { ok: true, json: async () => ({ success: true, data: path.startsWith('/api/talks/file-saved') ? { committed } : { rows, temp } }) };
  }));
  useSSEStore.setState(initialSSEState);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete app.electronAPI;
  localStorage.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const Where = () => <output>{useLocation().pathname}</output>;
const show = (at = '/sessions/s') => act(async () => { root.render(<MemoryRouter initialEntries={[at]}><MadePanel talkId="s" /><Where /></MemoryRouter>); });
const row = (i: number) => host.querySelectorAll<HTMLElement>('.made-row')[i];
const fire = (el: Element, event: Event) => act(async () => { el.dispatchEvent(event); });
const press = (el: Element, key: string) => fire(el, new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

it('만듦과 고침을 적고, 지금 없는 것은 끌거나 열 수 없다', async () => {
  await show();
  expect([0, 1, 2].map((i) => row(i).querySelector('small')!.textContent!.split(' · ')[0])).toEqual(['ui:made.new', 'ui:made.changed', 'ui:made.gone']);
  expect([0, 1, 2].map((i) => row(i).draggable)).toEqual([true, true, false]);
  await fire(row(2), new MouseEvent('dblclick', { bubbles: true }));
  expect(mac.open).not.toHaveBeenCalled();
});

it('끌면 그 파일이 가고, 스페이스는 미리 보기, 두 번 누르면 열린다', async () => {
  await show();
  await fire(row(0), new Event('dragstart', { bubbles: true, cancelable: true }));
  await press(row(0), ' ');
  await fire(row(1), new MouseEvent('dblclick', { bubbles: true }));
  expect([mac.drag.mock.calls, mac.look.mock.calls, mac.open.mock.calls]).toEqual([[['/made/up/a.md']], [['/made/up/a.md']], [['/made/up/b.md']]]);
});

it('열지 못하면 그렇다고 한다', async () => {
  mac.open.mockResolvedValueOnce(false);
  await show();
  await fire(row(0), new MouseEvent('dblclick', { bubbles: true }));
  expect(host.querySelector('[role=status]')!.textContent).toBe('ui:made.open-failed');
});

it('위아래 화살표로 줄을 옮긴다', async () => {
  await show();
  row(0).focus();
  await press(row(0), 'ArrowDown');
  expect(document.activeElement).toBe(row(1));
  await press(row(1), 'ArrowUp');
  await press(row(0), 'ArrowUp');
  expect(document.activeElement).toBe(row(0));
});

describe('커밋', () => {
  it('한 번 누르면 고친 차례로 가고, 그 파일만 커밋했는지 묻는다', async () => {
    await show();
    expect(asked).toHaveLength(1);
    await act(async () => row(1).click());
    expect(host.querySelector('output')!.textContent).toBe('/sessions/s/all/turn%20b.md');
    expect(row(1).getAttribute('aria-current')).toBe('true');
    expect(asked.slice(1)).toEqual(['/api/talks/file-saved?id=s&path=%2Fmade%2Fup%2Fb.md']);
    expect(row(1).textContent).toContain('ui:made.not-committed');
    expect(row(0).textContent).not.toContain('ui:made.not-committed');
  });

  it('알 수 없으면 말하지 않는다', async () => {
    committed = null;
    await show('/sessions/s/all/turn%20b.md');
    expect(asked).toHaveLength(2);
    expect(host.textContent).not.toContain('ui:made.not-committed');
  });
});

it('여덟을 넘으면 접고 모두 보기를 둔다', async () => {
  rows = Array.from({ length: 10 }, (_, i) => file(`${i}.md`));
  await show();
  expect(host.querySelectorAll('.made-row')).toHaveLength(8);
  await act(async () => host.querySelector<HTMLElement>('.panel-do')!.click());
  expect(host.querySelectorAll('.made-row')).toHaveLength(10);
});

it('브라우저에서는 끌기와 미리 보기를 말하지 않는다', async () => {
  delete app.electronAPI;
  await show();
  expect(row(0).draggable).toBe(false);
  expect(host.textContent).not.toContain('ui:made.hint');
});

it('코드 변경 이력의 단추는 개발자 패널을 켰을 때만 있고, 누르면 그 파일로 간다', async () => {
  await show();
  expect(host.querySelector('.made-history')).toBeNull();
  await act(async () => setDevPanels(true));
  await act(async () => host.querySelectorAll<HTMLElement>('.made-history')[1].click());
  expect(host.querySelector('output')!.textContent).toBe('/find');
  await act(async () => setDevPanels(false));
  expect(host.querySelector('.made-history')).toBeNull();
});

it('아무것도 없으면 그렇다고 한다', async () => {
  rows = [];
  await show();
  await vi.waitFor(() => expect(host.textContent).toContain('ui:made.none'));
  expect(host.querySelector('footer button')!.getAttribute('data-tip')).toBe('ui:made.by-command');
  expect(host.textContent).not.toContain('ui:made.hint');
});

it('임시 폴더의 파일을 뺐으면 목록 아래에 적고, 뺀 것뿐이면 기록이 없다고 하지 않는다', async () => {
  await show();
  expect(host.textContent).not.toContain('ui:made.temp');
  await act(async () => root.render(null));
  temp = 2;
  await show();
  expect([host.querySelectorAll('.made-row').length, host.textContent!.includes('ui:made.temp')]).toEqual([3, true]);
  await act(async () => root.render(null));
  rows = [];
  await show();
  expect([host.textContent!.includes('ui:made.temp'), host.textContent!.includes('ui:made.none'), host.querySelectorAll('footer button').length]).toEqual([true, false, 1]);
});

it('대화를 고르기 전에는 고르면 보인다고 한다', async () => {
  await act(async () => root.render(<MemoryRouter><MadePanel talkId={null} /></MemoryRouter>));
  expect([host.textContent, asked]).toEqual(['ui:panels.pick', []]);
});
