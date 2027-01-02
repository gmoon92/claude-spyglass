/** tools-panel.test.tsx — 「도구와 걸린 시간」. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { TalkTool, TalkTools } from '@spyglass/types';
import { i18next } from '../../../lib/i18n';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useViewStore } from '../../../stores/view-store';
import { dropSift, useSiftStore } from '../talk-sift';
import { ToolErrorsList } from '../../../features/docs/panels/ToolErrorsList';
import { ToolsPanel, tookName } from '../ToolsPanel';
import type { PanelPlace } from '../types';

const tool = (kind: TalkTool['kind'], calls: number, ms: number | null, more: Partial<TalkTool> = {}): TalkTool => ({ key: more.name ? `${kind} ${more.name}` : kind, kind, name: null, calls, failed: 0, ms, turns: [1, 2], ...more });
const SLOW = { turnId: 't3', kind: 'run' as const, name: '시험 돌리기', ms: 252_000 };

let answer: TalkTools;
let urls: string[];
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  urls = [];
  vi.stubGlobal('fetch', vi.fn(async (u: string) => { urls.push(String(u)); return new Response(JSON.stringify({ success: true, data: answer })); }));
  useViewStore.setState({ views: new Map() });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const show = async (place: PanelPlace): Promise<void> => {
  await act(async () => { root.render(<MemoryRouter><ToolsPanel place={place} /></MemoryRouter>); });
  await act(async () => { await new Promise((done) => setTimeout(done)); });
};
const rows = (): string[] => [...host.querySelectorAll('.tool-rows li')].map((li) => li.textContent!);
const bars = (): string[] => [...host.querySelectorAll<HTMLElement>('.meter b')].map((b) => b.style.width);
const button = (words: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(words));

it('줄은 오래 걸린 것부터이고 막대는 잰 시간의 몫이다. 시간을 모르는 것은 막대 없이 요청 수와 횟수만 적는다', async () => {
  answer = { tools: [tool('run', 78, 300_000, { failed: 3, turns: [2] }), tool('edit', 24, 100_000, { turns: [1, 2, 3, 4] }), tool('agent', 2, null, { turns: [3, 4] })], slowest: null, of: 9 };
  await show({ talkId: 's 1' });
  expect(urls).toContain('/api/talks/tools?id=s%201');
  expect([...host.querySelectorAll('.tool-rows li')].map((li) => [...li.querySelectorAll('.panel-pair > *')].map((e) => e.textContent))).toEqual([
    ['ui:usage-view.call.command', tookName(300_000)], ['ui:usage-view.call.edit', tookName(100_000)], ['ui:panels.tool-agent', ''],
  ]);
  expect([...host.querySelectorAll('.tool-rows small')].map((s) => s.textContent)).toEqual([
    'ui:panels.tool-asks · ui:panels.times · ui:panels.tool-failed', 'ui:panels.tool-asks · ui:panels.times', 'ui:panels.tool-asks · ui:panels.times',
  ]);
  expect(bars()).toEqual(['75%', '25%']);
  expect(host.querySelector('.tool-slow')).toBeNull();
});

it('거르거나 찾아도 남은 줄의 막대는 길이가 그대로다', async () => {
  dropSift();
  answer = { tools: [tool('run', 7, 300_000), tool('edit', 2, 100_000)], slowest: null, of: 9 };
  await show({ talkId: 's1' });
  await act(async () => button('call.edit')!.click());
  expect(bars()).toEqual(['25%']);
  dropSift();
});

describe('거르기', () => {
  const MCP = tool('use', 3, 10, { name: 'shop: find_item', linked: true });
  const pressed = (): string[] => [...host.querySelectorAll('[aria-pressed=true]')].map((b) => (b.querySelector('.panel-pair > b') ?? b).textContent!);
  const click = (words: string): Promise<void> => act(async () => button(words)!.click());
  const input = (): HTMLInputElement => host.querySelector('input')!;
  const put = (value: string, event: Event): Promise<void> => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
    input().dispatchEvent(event);
  });
  beforeEach(() => {
    dropSift();
    answer = { tools: [tool('read', 9, 10), tool('edit', 3, 10), tool('run', 2, 10), tool('skill', 1, null), tool('use', 1, 1, { name: 'ToolSearch' }), MCP], slowest: null, of: 9 };
  });

  it('종류를 누르면 그 종류만 남고, 쓰지 않은 종류는 누르지 못한다', async () => {
    await show({ talkId: 's1' });
    const groups = [...host.querySelectorAll<HTMLButtonElement>('.tool-groups button')];
    expect(groups.map((b) => [b.textContent!.split('.').at(-1), b.disabled])).toEqual([['file', false], ['run', false], ['search', true], ['agent', true], ['linked', false]]);
    await click('tool-group.linked');
    expect([rows().length, pressed(), useSiftStore.getState().pick]).toEqual([1, ['ui:panels.tool-group.linked'], { group: 'linked' }]);
    await click('tool-group.linked');
    expect([rows().length, pressed(), useSiftStore.getState().pick]).toEqual([6, [], null]);
  });

  it('도구를 누르면 그 도구와 종류가 함께 눌린 모습이고, 다시 누르면 풀린다', async () => {
    await show({ talkId: 's1' });
    await click('call.edit');
    expect([pressed(), rows().length]).toEqual([['ui:panels.tool-group.file', 'ui:usage-view.call.edit'], 2]);
    await click('call.edit');
    expect([pressed(), rows().length]).toEqual([[], 6]);
  });

  it('이름으로 찾는다. 한글을 치는 중에는 그대로 두고, Esc 는 적은 것만 지운다', async () => {
    await show({ talkId: 's1' });
    await click('call.edit');
    await put('FIND_', new Event('input', { bubbles: true }));
    expect(rows()).toEqual([expect.stringContaining('shop: find_item')]);
    await put('ㅈ', new InputEvent('input', { bubbles: true, isComposing: true }));
    expect([rows().length, input().value]).toEqual([1, 'ㅈ']);
    await put('없는 것', new Event('input', { bubbles: true }));
    expect(host.textContent).toContain('ui:panels.tool-no-match');
    const above = vi.fn();
    document.addEventListener('keydown', above);
    const esc = (): Promise<void> => act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await esc();
    expect([input().value, above.mock.calls.length, useSiftStore.getState().pick]).toEqual(['', 0, { tool: 'edit' }]);
    await esc();
    expect(above).toHaveBeenCalledOnce();
    document.removeEventListener('keydown', above);
  });

  it('요청이 하나인 대화에서는 거르지 못하고 그렇게 말한다', async () => {
    answer = { ...answer, of: 1 };
    await show({ talkId: 's1' });
    expect([...host.querySelectorAll('button')].every((b) => b.disabled)).toBe(true);
    expect(host.textContent).toContain('ui:panels.tool-one');
  });
});

describe('누른 도구의 최근 30일 오류', () => {
  const COUNTS = '/api/tool-stats/error-counts';
  const MONTH = (n: number): string => `ui:panels.tool-month-failed n=${n}`;
  const turn = (turnId: string, times: number) => ({ sessionId: 's9', turnId, at: 1000, text: `요청 ${turnId}`, project: null, times });
  const place: PanelPlace = { talkId: 's1', toolErrors: (key, onCount) => <ToolErrorsList tool={key} onCount={onCount} /> };
  /** 미리 받는 수. null 이면 못 읽는다. */
  let counts: unknown;
  let errors: unknown;
  let holdCounts: Promise<void> | null;
  const folds = (): string[] => [...host.querySelectorAll('.tool-rows .panel-fold > button')].map((b) => b.textContent!);
  const listUrls = (): string[] => urls.filter((u) => u.startsWith('/api/tool-stats/errors?'));
  const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done)); });
  const press = async (words: string): Promise<void> => { await act(async () => button(words)!.click()); };
  beforeEach(() => {
    dropSift();
    (globalThis as unknown as { __setTestT: (t: (key: string, vars?: Record<string, unknown>) => string) => void }).__setTestT((key, vars) => (vars?.n === undefined ? key : `${key} n=${vars.n}`));
    answer = { tools: [tool('run', 9, 300_000), tool('use', 3, 10, { name: 'shop: find_item', linked: true })], slowest: null, of: 9 };
    counts = { 'use shop: find_item': 3 };
    errors = { count: 4, turns: [turn('t2', 1), turn('t1', 3)] };
    holdCounts = null;
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      urls.push(String(u));
      if (u === COUNTS) await holdCounts;
      const given = u === COUNTS ? counts : String(u).startsWith('/api/tool-stats/errors') ? errors : answer;
      return given === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ success: true, data: given }));
    }));
  });
  afterEach(() => { dropSift(); });

  it('누르는 순간 미리 받은 수로 줄이 선다. 목록은 펼 때 부르고, 줄의 수는 그 목록의 횟수를 더한 것과 같아진다', async () => {
    await show(place);
    await settle();
    expect([folds(), urls.filter((u) => u === COUNTS).length]).toEqual([[], 1]);
    act(() => button('shop: find_item')!.click());
    expect([folds(), listUrls()]).toEqual([[MONTH(3)], []]);
    await press(MONTH(3));
    await vi.waitFor(() => expect(folds()).toEqual([MONTH(4)]));
    expect(listUrls()).toEqual(['/api/tool-stats/errors?tool=use+shop%3A+find_item']);
    const links = [...host.querySelectorAll('.panel-turns a')];
    expect(links.map((a) => [a.getAttribute('href'), a.textContent!.includes('tool-failed n=3')])).toEqual([['/sessions/s9/all/t2', false], ['/sessions/s9/all/t1', true]]);
    await press('shop: find_item');
    expect(folds()).toEqual([]);
  });

  it('수가 누른 뒤에 오면 줄이 끼어들지 않는다. 다시 누르면 선다', async () => {
    let come = (): void => {};
    holdCounts = new Promise((done) => { come = done; });
    await show(place);
    await press('shop: find_item');
    const before = host.innerHTML;
    come();
    await settle();
    expect(host.innerHTML).toBe(before);
    await press('shop: find_item');
    await press('shop: find_item');
    expect(folds()).toEqual([MONTH(3)]);
  });

  describe('패널이 새로 설 때(좁은 창에서는 도구를 누르면 접힌다)', () => {
    const reopen = async (next: PanelPlace): Promise<void> => {
      act(() => root.unmount());
      root = createRoot(host);
      holdCounts = new Promise(() => {});
      await show(next);
      await settle();
    };

    it('도구를 고른 채 접었다 펴면, 횟수가 다시 오기 전에도 줄이 서 있다', async () => {
      await show(place);
      await settle();
      await press('shop: find_item');
      await reopen(place);
      expect(folds()).toEqual([MONTH(3)]);
    });

    it('다른 대화에서 같은 도구를 누르면, 횟수가 오기 전에는 앞 대화에서 본 수로 서지 않는다', async () => {
      await show(place);
      await settle();
      await press('shop: find_item');
      await reopen({ ...place, talkId: 's2' });
      expect(folds()).toEqual([]);
      await press('shop: find_item');
      expect([button('shop: find_item')!.getAttribute('aria-pressed'), folds()]).toEqual(['true', []]);
    });
  });

  it('오류가 없으면 줄도 없다', async () => {
    counts = { edit: 2 };
    await show(place);
    await settle();
    await press('shop: find_item');
    expect([folds(), listUrls()]).toEqual([[], []]);
  });

  it('수를 읽지 못했으면 오류가 없는 것처럼 두지 않는다. 다시 읽으면 줄이 선다', async () => {
    counts = null;
    await show(place);
    await settle();
    await press('shop: find_item');
    counts = { 'use shop: find_item': 3 };
    await act(async () => host.querySelector<HTMLButtonElement>('.tool-rows .load-failed-retry')!.click());
    await vi.waitFor(() => expect(folds()).toEqual([MONTH(3)]));
  });

  it('목록이 잘렸으면 그렇게 말한다', async () => {
    errors = { count: 9, turns: [turn('t2', 1), turn('t1', 3)] };
    await show(place);
    await settle();
    await press('shop: find_item');
    await press(MONTH(3));
    await vi.waitFor(() => expect(host.textContent).toContain('ui:docs-panels.recent-only n=2'));
  });
});

it('가장 오래 걸린 하나를 누르면 그 차례로 간다. 가리는 동안은 이름 대신 종류만 적는다', async () => {
  answer = { tools: [tool('run', 1, 252_000)], slowest: SLOW, of: 9 };
  await show({ talkId: 's1' });
  const slow = host.querySelector('.tool-slow')!;
  expect([slow.textContent, slow.getAttribute('href')]).toEqual([expect.stringContaining('시험 돌리기'), '/sessions/s1?turn=t3']);
  await act(async () => setPrivacyMask(true));
  expect(host.textContent).not.toContain('시험 돌리기');
  expect(host.querySelector('.tool-slow')!.textContent).toContain('ui:usage-view.call.command');
});

it('도구가 많으면 여섯까지 보이고 나머지는 펼친다', async () => {
  answer = { tools: Array.from({ length: 9 }, (_, i) => tool('use', 1, 1000, { name: `도구 ${i}` })), slowest: null, of: 9 };
  await show({ talkId: 's1' });
  expect(rows()).toHaveLength(6);
  await act(async () => button('ui:panels.more')!.click());
  expect(rows()).toHaveLength(9);
});

it('고른 대화가 없으면 읽지 않고, 쓴 도구가 없으면 그렇게 말한다', async () => {
  answer = { tools: [], slowest: null, of: 9 };
  await show({ talkId: null });
  expect([host.textContent, urls.filter((u) => u.startsWith('/api'))]).toEqual(['ui:panels.pick', []]);
  await show({ talkId: 's1' });
  await vi.waitFor(() => expect(host.textContent).toBe('ui:panels.tool-none'));
});

it('기록이 정리된 대화면 없었다고 하지 않는다', async () => {
  const cleaned = { calls: 9, usage_weight: 100, model: null, first_at: 1, last_at: 2, project_name: null, project_alias_no: null };
  vi.stubGlobal('fetch', vi.fn(async (u: string) => (String(u).endsWith('/summary')
    ? new Response(JSON.stringify({ success: false, cleaned }), { status: 404 })
    : new Response(JSON.stringify({ success: true, data: { tools: [], slowest: null } })))));
  await show({ talkId: 's1' });
  await vi.waitFor(() => expect(host.textContent).toBe('ui:talks.cleaned'));
});

it.each([[400, '0.4초'], [14_000, '14초'], [552_000, '9분 12초'], [600_000, '10분'], [7_500_000, '2시간 5분']])('걸린 시간을 적는다: %i', (ms, wanted) => {
  vi.spyOn(i18next, 'language', 'get').mockReturnValue('ko');
  expect(tookName(ms)).toBe(wanted);
});
