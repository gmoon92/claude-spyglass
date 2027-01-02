/** usage-screen.test.tsx — 「사용량」 화면: 주소와 줄, 읽는 때, 단추가 가는 곳, 가리기, 덜어 낸 수. 값은 모두 지어낸 것이다. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ScreenContext } from '../../../lib/screen-visible';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useViewStore } from '../../../stores/view-store';
import { UsageScreen } from '../UsageScreen';

const NOW = Date.now();
const call = (id: string, over: object = {}) => ({ id, sessionId: 's2', turnId: 't7', at: NOW, tool: 'Read', detail: '/w/shop/notes.md', state: 'done', ...over });
const failedCall = call('c9', { tool: 'Bash', detail: 'bun run report', state: 'failed' });
const day = (weight: number) => ({ day_start: NOW, weight, tokens: 1, sessions: 1 });
const MINE = { requestId: 'r', sessionId: 's6', turnId: 't1', name: '회의록 요약', ask: '회의록을 모아 줘', worker: false, from: null, at: NOW, share: 0.31, calls: 4, rereadShare: 0.65 };
const ANSWERS: Record<string, unknown> = {
  '/api/usage/today': { weight: 8_200_000, tokens: 1, typical_weight: 10_300_000, ratio: 0.8, days_of_history: 14, days: [day(3), day(8)], top_sessions: [] },
  '/api/usage/top-asks': { weight: 1, rows: [MINE], mine: MINE },
  '/api/metrics/model-usage': [{ model: 'claude-opus-4-5', weight: 10 }],
  '/api/usage/long-talks': { rows: [{ sessionId: 's3', name: '사진 정리', share: 0.9, stage: 'critical', basis: { max: 400_000, why: 'default' } }] },
  '/api/usage/week': { weight: 40, prev_weight: 50, cache_read_tokens: 0, days: [day(1), day(2)], projects: [{ project_name: 'shop', project_alias_no: 4, weight: 9 }] },
  '/api/friction/week': { runs: [], run_count: 2, prev_run_count: 6 },
  '/api/usage/limits': { state: 'ok', observed_at: NOW, seven_day: { used_percentage: 40, resets_at: NOW + 86_400_000, status: 'allowed' } },
  '/api/usage/tool-calls': { total: 40, failed: 1, lastFailed: failedCall, rows: [call('c1'), failedCall] },
};

let container: HTMLDivElement;
let root: Root;
let here = '';
let calls: string[];
let answers: Record<string, unknown>;
/** 실패만 물었을 때의 줄. null 이면 답하지 못한다. */
let broken: object[] | null;
const copied = vi.fn(() => Promise.resolve());

function Spy(): null { const l = useLocation(); here = l.pathname + l.search; return null; }
const q = <E extends HTMLElement>(s: string): E | null => document.querySelector<E>(s);
const names = (): string[] => [...document.querySelectorAll('.pane-row b')].map((e) => e.textContent!);
const head = (): string | null | undefined => q('.pane-detail h1')?.textContent;
const settle = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
const click = (s: string, text?: string): Promise<void> => act(async () => {
  const all = [...document.querySelectorAll<HTMLElement>(s)];
  (text ? all.find((e) => e.textContent === text) : all[0])!.click();
});
const draw = (path: string, visible = true): Promise<void> => act(async () => root.render(
  <MemoryRouter initialEntries={[path]}><Spy /><ScreenContext.Provider value={{ visible, visit: 1 }}><UsageScreen /></ScreenContext.Provider></MemoryRouter>,
));
const open = async (path = '/usage'): Promise<void> => { await draw(path); await settle(); };
const asked = (part: string): number => calls.filter((c) => c.includes(part)).length;

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  calls = []; answers = { ...ANSWERS }; broken = [failedCall]; copied.mockClear();
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    calls.push(input);
    const body = answers[input.split('?')[0]];
    const onlyFailed = input.includes('failed=1');
    if (body === undefined || (onlyFailed && broken === null)) return new Response('{}', { status: 500 });
    const data = onlyFailed ? { ...(body as object), rows: broken } : body;
    return new Response(JSON.stringify({ success: true, data }));
  }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
  useViewStore.setState({ views: new Map() });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); act(() => setPrivacyMask(false)); });

describe('주소와 줄', () => {
  it('줄 여섯이 서고 첫 줄이 골라진다. 줄을 고르면 주소가 바뀐다', async () => {
    await open();
    expect(names()).toEqual(['today.name', 'top.name', 'full.name', 'week.name', 'limit.name', 'requests.name'].map((k) => `ui:usage-view.${k}`));
    expect(head()).toBe('ui:usage-view.today.head-less');
    await click('.pane-row:nth-of-type(3)');
    expect([here, head()]).toEqual(['/usage/full', 'ui:usage-view.full.head']);
  });
  it('줄의 주소로 들어오면 그 줄, 모르는 줄이면 첫 줄이다', async () => {
    await open('/usage/week');
    expect(head()).toBe('ui:usage-view.week.head-less');
    act(() => root.unmount());
    root = createRoot(container);
    await open('/usage/none');
    expect(head()).toBe('ui:usage-view.today.head-less');
  });
});

describe('읽는 때', () => {
  it('창으로 돌아오면 다시 읽는다. 지난주에 쓴 양은 한 번만 읽는다', async () => {
    await open();
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await settle();
    expect([asked('/api/usage/today'), asked('/api/usage/week')]).toEqual([2, 1]);
  });
  it('숨은 동안에는 읽지 않는다', async () => {
    await draw('/usage', false);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await settle();
    expect(calls).toEqual([]);
  });
  it('모두 읽지 못하면 그렇다고 말하고, 단추를 누르면 다시 읽는다', async () => {
    answers = {};
    await open();
    expect(q('.pane-none h1')!.textContent).toBe('ui:usage-view.failed');
    answers = { ...ANSWERS };
    await click('.pane-btn');
    await settle();
    expect(names()).toHaveLength(6);
  });
});

describe('단추', () => {
  it('오늘 → 비싼 부탁 → 그 대화', async () => {
    await open();
    await click('.pane-btn');
    expect([here, head()]).toEqual(['/usage/top', 'ui:usage-view.top.head']);
    await click('.pane-btn');
    expect(here).toBe('/sessions/s6/all/t1');
  });
  it('지난주 요약을 복사했다고 알린다', async () => {
    await open('/usage/week');
    await click('.pane-btn');
    expect(copied).toHaveBeenCalledTimes(1);
    expect(q('.pane-toast')!.textContent).toBe('ui:usage-view.copied');
  });
  it('요청 기록 — 줄을 누르면 그 대화로 가고, 실패만 볼 수 있다', async () => {
    await open('/usage/requests');
    const lines = (): number => document.querySelectorAll('.pane-lines .pane-line').length;
    expect([lines(), asked('failed=1')]).toEqual([2, 0]);
    await click('.pane-quiet', 'ui:pane.more');
    await click('.pane-quiet', 'ui:usage-view.requests.only-failed');
    await settle();
    expect(lines()).toBe(1);
    await click('.pane-quiet', 'ui:usage-view.requests.show-all');
    expect(lines()).toBe(2);
    await click('.pane-lines .pane-line');
    expect(here).toBe('/sessions/s2/all/t7');
  });
  it('실패만 보는 주소로 열면 실패만 있고, 오늘 실패가 없으면 그렇다고 하고 모두를 둔다', async () => {
    const lines = (): number => document.querySelectorAll('.pane-lines .pane-line').length;
    await open('/usage/requests?failed=1');
    expect(lines()).toBe(1);
    act(() => root.unmount());
    root = createRoot(container);
    useViewStore.setState({ views: new Map() });
    broken = [];
    answers['/api/usage/tool-calls'] = { total: 1, failed: 0, lastFailed: null, rows: [call('c1')] };
    await open('/usage/requests?failed=1');
    expect([head(), lines()]).toEqual(['ui:usage-view.requests.head-none', 1]);
  });
  it('한 도구의 실패만 — 30일을 묻고, 모두 보기를 누르면 오늘의 요청으로 돌아온다', async () => {
    await open('/usage/requests?failed=1&tool=mcp__sheet__get');
    const url = new URL(calls.find((c) => c.includes('tool='))!, 'http://x');
    expect([url.searchParams.get('tool'), Math.round((Date.now() - Number(url.searchParams.get('from'))) / 86_400_000)]).toEqual(['mcp__sheet__get', 30]);
    expect(asked('failed=1')).toBe(1);
    expect(head()).toBe('ui:usage-view.requests.tool-head');
    await click('.pane-quiet', 'ui:pane.more');
    await click('.pane-quiet', 'ui:usage-view.requests.show-all');
    expect([here, head()]).toEqual(['/usage/requests', 'ui:usage-view.requests.head']);
  });
  it('실패만 읽지 못하면 모든 요청을 실패처럼 두지 않고, 다시 읽거나 모두 볼 수 있다', async () => {
    const lines = (): number => document.querySelectorAll('.pane-lines .pane-line').length;
    broken = null;
    await open('/usage/requests?failed=1');
    expect([head(), lines()]).toEqual(['ui:usage-view.failed', 0]);
    broken = [failedCall];
    await click('.pane-btn');
    await settle();
    expect([head(), lines()]).toEqual(['ui:usage-view.requests.head', 1]);
    await click('.pane-quiet', 'ui:pane.more');
    await click('.pane-quiet', 'ui:usage-view.requests.show-all');
    expect([here, lines()]).toEqual(['/usage/requests', 2]);
  });
});

it('가리면 대화 이름, 친 말, 명령, 파일, 프로젝트가 어디에도 없다', async () => {
  act(() => setPrivacyMask(true));
  await open();
  for (let i = 0; i < 6; i++) {
    await act(async () => { document.querySelectorAll<HTMLElement>('.pane-row')[i].click(); });
    if (q('.pane-quiet')) await click('.pane-quiet');
    expect(container.textContent).not.toMatch(/회의록|사진|notes|report|shop/);
  }
});

it('덜어 낸 수 — 긴 목록의 줄을 빼고 글 조각 40, 으뜸 단추 하나를 넘지 않는다', async () => {
  await open();
  for (let i = 0; i < 6; i++) {
    await act(async () => { document.querySelectorAll<HTMLElement>('.pane-row')[i].click(); });
    if (q('.pane-quiet')) await click('.pane-quiet');
    const walk = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let pieces = 0;
    while (walk.nextNode()) if (walk.currentNode.textContent!.trim() && !walk.currentNode.parentElement!.closest('.pane-lines')) pieces++;
    expect(pieces).toBeLessThanOrEqual(40);
    expect(document.querySelectorAll('.pane-btn').length).toBeLessThanOrEqual(1);
  }
});
