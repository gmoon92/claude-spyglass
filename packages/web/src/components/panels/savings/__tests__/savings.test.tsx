/** savings.test.tsx — 줄일 수 있는 사용량의 패널과 크게 연 판. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { SavingCell, SavingItem, SavingPart, TalkSavings } from '@spyglass/types';
import { setPrivacyMask } from '../../../../lib/privacy-mask';
import { screenKeys } from '../../../../lib/screen-keys';
import { initialSSEState, useSSEStore } from '../../../../stores/sse-store';
import { useViewStore } from '../../../../stores/view-store';
import { TalksScreen } from '../../../../features/talks/TalksScreen';
import { SavingsPanel } from '../SavingsPanel';
import { itemWords, savingsPath, savingsText, shareOf, whenNamer } from '../savings-words';

const AT = new Date(2026, 4, 12, 10, 0).getTime();
const t = (key: string, vars: Record<string, unknown> = {}): string => [key.replace('ui:', ''), ...Object.entries(vars).filter(([k]) => k !== 'count').map(([, v]) => String(v))].join(' ');

const item = (more: Partial<SavingItem> = {}): SavingItem => ({ at: AT, turnId: 't2', model: 'claude-opus-4-1', tokens: 8000, weight: 2000, carried: 3, text: 'make build', ...more });
const part = (cause: SavingPart['cause'], weight: number, items: SavingItem[], more: Partial<SavingPart> = {}): SavingPart => ({ cause, weight, tokens: 8000, read: 24_000, written: 8000, times: items.length, items, ...more });
const cell = (nth: number, more: Partial<SavingCell> = {}): SavingCell => ({ at: AT + nth * 60_000, turnId: `t${nth}`, nth, turns: 1, weight: 10_000, reread: 0, output: 0, cache: 0, ...more });
const some = (): TalkSavings => ({
  talkId: 's1', total: 40_000, weight: 9000, top: 20_000, unread: 0,
  parts: [
    part('output', 6000, [1, 2, 3, 4, 5].map((n) => item({ weight: n * 100, text: `make build-${n}` }))),
    part('cache', 2000, [item({ why: 'unknown', text: null, carried: 0 })], { read: 0 }),
    part('reread', 1000, [item({ text: '/made/up/cart.ts', lines: [1, 40] })]),
  ],
  cells: [cell(1), cell(2, { weight: 20_000, output: 5000, cache: 2000 }), cell(3, { output: 1000, reread: 1000 })],
});

let answer: TalkSavings | null;
let root: Root;
let host: HTMLElement;
let here: string;
const Where = (): null => { const l = useLocation(); here = l.pathname + l.search; return null; };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  answer = some();
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const { pathname } = new URL(input, 'http://x');
    if (pathname !== '/api/talks/savings') return new Promise<Response>(() => {});
    return answer === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ success: true, data: answer }));
  }));
  useViewStore.setState({ views: new Map() });
  useSSEStore.setState({ ...initialSSEState });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  act(() => setPrivacyMask(false));
  vi.unstubAllGlobals();
});

const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
const show = async (screen: 'panel' | 'board', path: string): Promise<void> => {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Where />{screen === 'panel' ? <SavingsPanel place={{ talkId: 's1' }} /> : <TalksScreen />}</MemoryRouter>));
  await settle();
};
const all = (selector: string): string[] => [...host.querySelectorAll(selector)].map((el) => el.textContent!);
const click = async (words: string): Promise<void> => {
  await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(words))!.click());
  await settle();
};

it('패널은 원인을 큰 것부터 세우고, 누르면 그 원인의 자리로 간다', async () => {
  await show('panel', '/sessions/s1');
  expect(all('.savings-row span')).toEqual(['ui:save.output', 'ui:save.cache', 'ui:save.reread']);
  expect([...host.querySelectorAll<HTMLElement>('.savings-split i')].map((i) => i.style.flexGrow)).toEqual(['6000', '2000', '1000', '31000']);
  await click('ui:save.cache');
  expect(here).toBe(savingsPath('s1', 'cache'));
});

it('찾은 것이 없으면 서지 않는 패널이 되고, 읽지 못한 것과 섞지 않는다', async () => {
  answer = { ...some(), weight: 0, parts: [], cells: [], top: 0 };
  await show('panel', '/sessions/s1');
  expect(all('.savings-none')).toEqual(['ui:save.none']);
  act(() => root.unmount());
  root = createRoot(host);
  answer = null;
  await show('panel', '/sessions/s1');
  expect([all('.savings-none').length, all('.load-failed').length]).toEqual([0, 1]);
});

it('판의 막대는 쓰인 요청에 색이 서고, 가장 큰 칸이 꼭대기다', async () => {
  await show('board', savingsPath('s1'));
  const bars = [...host.querySelectorAll('.savings-turns button')].map((b) => [...b.querySelectorAll<HTMLElement>('i')].map((i) => `${i.dataset.cause ?? 'rest'} ${i.style.height}`));
  expect(bars).toEqual([['rest 50%'], ['output 25%', 'cache 10%', 'rest 65%'], ['output 5%', 'reread 5%', 'rest 40%']]);
});

it('줄이는 법과 [규칙 문구 복사]는 캐시에 없고, 나머지 줄은 펼친다', async () => {
  await show('board', savingsPath('s1', 'output'));
  expect([...host.querySelectorAll<HTMLElement>('.savings-cause')].map((el) => [el.dataset.cause, el.querySelector('.savings-how') !== null])).toEqual([['output', true], ['cache', false], ['reread', true]]);
  expect(all('[data-cause=cache] .savings-item')[0]).toContain('ui:save.cache-unknown');
  expect(all('.savings-cause[data-cause=output] .savings-item')).toHaveLength(3);
  await click('ui:panels.more');
  expect(all('.savings-cause[data-cause=output] .savings-item')).toHaveLength(5);
});

it('줄을 누르면 그 요청으로 가고, 닫으면 그 대화다', async () => {
  await show('board', savingsPath('s1'));
  await click('cart.ts:1-40');
  expect(here).toBe('/sessions/s1/all/t2');
  act(() => root.unmount());
  root = createRoot(host);
  await show('board', savingsPath('s1'));
  await click('ui:now.close');
  expect(here).toBe('/sessions/s1');
});

it('Esc 는 판을 닫고, 판에서 연 요청에서는 판으로 돌아온다', async () => {
  await show('board', savingsPath('s1', 'output'));
  await click('cart.ts:1-40');
  await act(async () => { screenKeys()?.back?.(); });
  await settle();
  expect(here).toBe(savingsPath('s1', 'output'));
  await act(async () => { screenKeys()?.back?.(); });
  expect(here).toBe('/sessions/s1');
});

it('요청 기록이 없는 대화는 막대를 빼고, 찾은 것이 없으면 없다고 한다', async () => {
  answer = { ...some(), cells: [] };
  await show('board', savingsPath('s1'));
  expect([all('.savings-turns').length, all('.savings-cause').length]).toEqual([0, 3]);
  act(() => root.unmount());
  root = createRoot(host);
  answer = { ...some(), weight: 0, parts: [], cells: [], top: 0 };
  await show('board', savingsPath('s1'));
  expect(host.textContent).toContain('ui:save.none');
  expect(host.textContent).not.toContain('ui:dev.export');
});

it('가리는 동안에는 명령과 경로가 없고 복사와 내보내기도 없다', async () => {
  setPrivacyMask(true);
  await show('board', savingsPath('s1'));
  expect(host.innerHTML).not.toMatch(/make build|cart\.ts/);
  expect(host.textContent).not.toMatch(/ui:dev\.export|ui:main\.expand\.copy/);
  expect(all('.savings-cause')).toHaveLength(3);
});

it('아주 적은 몫도 0% 라고 하지 않고, 넘치지 않는다', () => {
  expect([shareOf(1, 100_000), shareOf(4, 1000), shareOf(126, 1000), shareOf(5, 4)]).toEqual([0.1, 0.4, 13, 100]);
});

it('캐시의 줄은 까닭을 말하고, 아는 만큼만 덧붙인다', () => {
  const said = (more: Partial<SavingItem>): string => { const { text, more: rest } = itemWords(t, 'cache', item({ text: null, ...more })); return `${text} | ${rest}`; };
  expect(said({ why: 'model', model_before: 'claude-sonnet-4-5' })).toMatch(/^save\.cache-model \| .*Sonnet.* → .*Opus/i);
  expect(said({ why: 'idle', rest_min: 72 })).toMatch(/^save\.cache-idle \| 1.*12/);
  expect(said({ why: undefined })).toMatch(/^save\.cache-unknown \| /);
});

it('복사한 글에는 파일의 경로와 줄, 모든 원인이 들어 있다', () => {
  const text = savingsText(t, some());
  expect(text).toContain('/made/up/cart.ts:1-40');
  expect(text).toContain('make build-5');
  expect(text.match(/^save\.(output|cache|reread): /gm)).toHaveLength(3);
});

it('날을 넘긴 대화에만 날을 적는다', () => {
  const day = 86_400_000;
  const one = some();
  expect(whenNamer(one)(AT)).not.toBe(whenNamer({ ...one, cells: [...one.cells, cell(4, { at: AT + day })] })(AT));
});
