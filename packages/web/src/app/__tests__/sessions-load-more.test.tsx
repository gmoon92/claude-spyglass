/**
 * sessions-load-more.test.tsx — 세션 목록을 끝까지 내리면 500개씩 이어서 보인다
 *
 * 서버 흉내는 ?limit= 만큼만 주고 meta.total 에 모든 수를 적는다. 스크롤 자리는 jsdom 에 없어 상자의 치수를 대신 넣는다.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { SessionsLayout } from '../SessionsLayout';
import { useSessionPages, type MoreSessions } from '../../features/browse/session-pages';
import { MISSED_GAP_MS } from '../browse/use-sessions-seed';
import { useAppStore } from '../../stores/app-store';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';
import { useViewStore } from '../../stores/view-store';

/** 줄을 1,200개까지 그려 한가할 때도 3초를 넘긴다. */
vi.setConfig({ testTimeout: 30_000 });

type Row = { id: string; project_name: string; started_at: number; last_activity_at: number; ended_at: number; first_human_prompt: { text: string } };
const row = (i: number, project_name: string): Row => ({
  id: `s${i}`, project_name, started_at: 10_000 - i, last_activity_at: 10_000 - i, ended_at: 20_000, first_human_prompt: { text: `입력 ${i}` },
});
/** alpha 1,200개(뒤쪽 30개는 옛 이름), beta 3개 — beta 는 가장 오래됐다. */
const alpha = Array.from({ length: 1200 }, (_, i) => row(i, i < 1170 ? 'alpha' : 'alpha-old'));
const beta = [5000, 5001, 5002].map((i) => row(i, 'beta'));

let host: HTMLDivElement;
let root: Root;
let sessions: Row[];
let down: boolean | 'project';
/** 답을 늦출 때 넣는다. */
let wait: Promise<void> | null;
let lists: string[];
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  (globalThis as unknown as { __setTestT: (fn: (key: string, vars?: Record<string, unknown>) => string) => void })
    .__setTestT((key, v) => `${key}${v ? `(${Object.entries(v).filter(([k]) => k !== 'count').map(([, x]) => String(x)).join('/')})` : ''}`);
  sessions = [...alpha, ...beta];
  down = false;
  wait = null;
  lists = [];
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    const url = new URL(u, 'http://x');
    const project = /^\/api\/projects\/(.+)\/sessions$/.exec(url.pathname)?.[1];
    if (!project && url.pathname !== '/api/sessions') {
      const names = [{ project_name: 'alpha' }, { project_name: 'beta' }];
      return new Response(JSON.stringify({ success: true, data: url.pathname === '/api/projects' ? names : url.pathname.startsWith('/api/sessions/') ? {} : [] }));
    }
    lists.push(`${project ?? '*'} ${url.searchParams.get('limit')}`);
    await wait;
    if (down === true || (down && project)) return new Response('', { status: 500 });
    const all = project ? sessions.filter((s) => s.project_name.startsWith(project)) : sessions;
    return new Response(JSON.stringify({ success: true, data: all.slice(0, Number(url.searchParams.get('limit'))), meta: { total: all.length } }));
  }));
  useViewStore.setState({ views: new Map() });
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default' });
  useSSEStore.setState({ ...initialSSEState });
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const settle = async (): Promise<void> => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function open(): Promise<void> {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<MemoryRouter initialEntries={['/sessions']}><SessionsLayout /></MemoryRouter>); });
  await settle();
}
const box = (): HTMLElement => host.querySelector<HTMLElement>('.sessions-list-body')!;
const ids = (): string[] => [...host.querySelectorAll('#browserSessionsBody [data-session-id]')].map((r) => r.getAttribute('data-session-id')!);
const foot = (): string => host.querySelector('[data-sessions-range]')!.textContent!;
const head = (): string => host.querySelector('#sessionPaneHint')!.textContent!;
const button = (): HTMLButtonElement | null => host.querySelector('.sessions-list-more');
/** 끝까지 내린다 — 줄이 더 그려지면 끝이 다시 멀어진다. */
async function toEnd(): Promise<void> {
  const el = box();
  Object.defineProperties(el, {
    clientHeight: { configurable: true, get: () => 600 },
    scrollHeight: { configurable: true, get: () => ids().length * 70 },
  });
  el.scrollTop = ids().length * 70 - 600;
  await act(async () => { el.dispatchEvent(new Event('scroll')); });
  await settle();
}
const pick = async (value: string): Promise<void> => {
  const sel = host.querySelector<HTMLSelectElement>('select.sessions-list-project')!;
  sel.value = value;
  await act(async () => { sel.dispatchEvent(new Event('change', { bubbles: true })); });
  await settle();
};
const search = async (q: string): Promise<void> => {
  const input = host.querySelector<HTMLInputElement>('.sessions-list-search input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, q);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
  });
  await settle();
};
const retry = (): HTMLButtonElement | null => box().querySelector('.load-failed-retry');
/** [다시 시도]를 누르고 답이 오기 전에 멈춘다. 돌려준 것을 부르면 답이 온다. */
async function retryHeld(): Promise<() => Promise<void>> {
  let answer!: () => void;
  wait = new Promise((resolve) => { answer = resolve; });
  down = false;
  await act(async () => { retry()!.click(); });
  await settle();
  return async () => { answer(); await settle(); };
}
const until = async (done: () => boolean): Promise<void> => { for (let i = 0; i < 60 && !done(); i++) await toEnd(); };

it('끝까지 내리면 모든 세션이 한 번씩 나오고, 머리와 바닥은 처음부터 모든 수를 적는다', async () => {
  await open();
  expect(head()).toContain('(1,203)');
  expect(foot()).toBe('ui:sessions-list.range(50/1,203)');
  await toEnd();
  expect(ids()).toHaveLength(100);
  expect(lists).toEqual(['* 500']); // 받은 것을 다 그리기 전에는 더 청하지 않는다
  await until(() => ids().length >= 1203);
  expect(ids()).toEqual(sessions.map((s) => s.id));
  expect(lists).toEqual(['* 500', '* 1000', '* 1500']);
  expect(foot()).toBe('ui:sessions-list.count-short(1,203)');
  expect(button()).toBeNull();
});

it('이어 받지 못하면 보던 목록을 두고 다시 부를 길을 남긴다', async () => {
  await open();
  await until(() => ids().length >= 450);
  down = true;
  await until(() => lists.length > 1);
  await toEnd();
  expect(lists).toEqual(['* 500', '* 1000']); // 저절로 되풀이하지 않는다
  expect(ids()).toHaveLength(500);
  down = false;
  await act(async () => { box().querySelector<HTMLButtonElement>('.load-failed-retry')!.click(); });
  await settle();
  expect(lists.at(-1)).toBe('* 1000');
  await toEnd();
  expect(ids().length).toBeGreaterThan(500);
  expect(box().querySelector('.load-failed')).toBeNull();
});

it('처음부터 받지 못한 목록을 다시 부르는 동안 0건으로 보이지 않는다', async () => {
  down = true;
  await open();
  expect(retry()).not.toBeNull();
  const answer = await retryHeld();
  expect(box().querySelector('.sk-session-row')).not.toBeNull();
  expect(box().textContent).not.toContain('no-data');
  expect([head(), foot()]).toEqual(['', '']);
  await answer();
  expect(head()).toContain('(1,203)');
});

it.each([['목록에 없던 프로젝트', 'beta', 0, '(3)'], ['일부만 보이는 프로젝트', 'alpha', 500, '(1,200)']])(
  '%s의 세션을 받지 못하면 수를 적지 않고 다시 부를 길을 둔다', async (_name, project, shown, total) => {
    await open();
    down = 'project';
    await pick(project);
    await until(() => ids().length >= shown);
    expect(ids()).toHaveLength(shown);
    expect(box().textContent).not.toContain('no-data');
    expect([head(), foot()]).toEqual(['', '']);
    const answer = await retryHeld();
    expect([head(), foot()]).toEqual(['', '']);
    await answer();
    expect(head()).toContain(total);
    expect(retry()).toBeNull();
  });

it('새 세션이 오면 바로 다시 읽고 이어 받은 것은 남는다. 이어지는 것은 간격을 두고 한 번에 읽는다', async () => {
  await open();
  await until(() => ids().length >= 600);
  const drawn = ids().length;
  lists = [];
  sessions = [{ ...row(0, 'alpha'), id: 'new', last_activity_at: 15_000 }, ...sessions];
  vi.useFakeTimers();
  const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const arrive = async (id: string): Promise<void> => {
    act(() => useSSEStore.getState().applySessionUpdate({ session_id: id, action: 'started' }));
    await pass(20);
  };
  await arrive('new');
  expect(lists).toEqual(['* 1000']);
  expect(ids()).toHaveLength(drawn);
  expect(ids()[0]).toBe('new');
  for (let i = 0; i < 5; i++) await arrive(`elsewhere-${i}`);
  expect(lists).toHaveLength(1);
  await pass(MISSED_GAP_MS);
  expect(lists).toHaveLength(2);
});

it('다시 읽어도 그대로인 줄은 다시 그리지 않고, 「몇 분 전」 은 흐른다', async () => {
  const min = 60_000;
  const now = Date.now();
  sessions = [row(0, 'alpha'), row(1, 'alpha'), row(2, 'alpha')].map((s, i) => ({ ...s, last_activity_at: now - (i + 1) * 10 * min }));
  await open();
  const before = useSSEStore.getState().sessions;
  const times = (): string[] => [...host.querySelectorAll('.session-list-time')].map((e) => e.textContent!);
  expect(times()).toEqual([10, 20, 30].map((n) => expect.stringContaining(String(n))));
  sessions = sessions.map((s, i) => (i === 1 ? { ...s, first_human_prompt: { text: '바뀐 글' } } : { ...s }));
  vi.spyOn(Date, 'now').mockReturnValue(now + 5 * min);
  act(() => useSSEStore.getState().markResync());
  await settle();
  const after = useSSEStore.getState().sessions;
  expect(after.map((s, i) => s === before[i])).toEqual([true, false, true]);
  expect(host.querySelector('#browserSessionsBody')!.textContent).toContain('바뀐 글');
  expect(times()).toEqual([15, 25, 35].map((n) => expect.stringContaining(String(n))));
});

it('프로젝트를 고르면 그 프로젝트의 모든 수를 적고 옛 이름의 세션까지 끝에 보인다. 바꾸면 처음 길이부터다', async () => {
  await open();
  await pick('alpha');
  expect(head()).toContain('(1,200)');
  await until(() => ids().length >= 1200);
  expect(ids()).toEqual(alpha.map((s) => s.id));
  expect(foot()).toBe('ui:sessions-list.count-short(1,200)');
  await pick('beta');
  expect(ids()).toEqual(beta.map((s) => s.id));
  lists = [];
  await pick('alpha');
  expect(lists).toEqual(['alpha 500']);
  expect(ids()).toHaveLength(50);
});

it('다른 화면에 다녀와도 펼친 길이로 다시 읽는다', async () => {
  await open();
  await until(() => lists.length > 1);
  act(() => root.unmount());
  lists = [];
  await open();
  expect(lists).toEqual(['* 1000']);
  expect(useSSEStore.getState().sessions).toHaveLength(1000);
});

it('찾기는 받은 것 안에서만 찾는다고 적고, 저절로 더 받지 않는다', async () => {
  await open();
  await search('입력 499');
  expect(foot()).toBe('ui:sessions-list.found(1/500)');
  await toEnd();
  expect(lists).toEqual(['* 500']);
  await search('입력 777');
  expect(box().textContent).toContain('ui:sessions-list.no-match-received(500)');
  expect(button()!.textContent).toBe('ui:sessions-list.load-more');
  await act(async () => { button()!.click(); });
  await settle();
  expect(ids()).toEqual(['s777']);
});

it('서버 상한까지 받았으면 더 부르지 않는다', async () => {
  let more: MoreSessions | null = null;
  function Probe(): null { more = useSessionPages('x').more(5000, 6000, false); return null; }
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<Probe />); });
  expect(more).toMatchObject({ received: 5000, total: 6000, load: null });
});
