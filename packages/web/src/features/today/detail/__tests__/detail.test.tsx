/** 「오늘」의 상세 — 누른 것의 기간과 몫, 방울과 줄이 같은 것, 좁히고 펴는 법 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { DayAsk, DayAsks, DayHours } from '@spyglass/types';
import { hourPath } from '../../../../app/today-route';
import { usedName } from '../../../../components/picture/words';
import { FRAME_START, useFrameStore } from '../../../../components/frame/frame-store';
import { setPrivacyMask } from '../../../../lib/privacy-mask';
import { i18next } from '../../../../lib/i18n';
import { cutOf } from '../../../../lib/opening';
import { msg } from '../../../../test-support/locales';
import { useNowStore } from '../../../now/now-store';
import { TodayScreen } from '../../TodayScreen';
import { packBubbles } from '../pack';
import { shareName, spanOf } from '../spans';

const HOUR = 3_600_000;
const THIS_HOUR = Math.floor(Date.now() / HOUR) * HOUR;
const AT = THIS_HOUR - 2 * HOUR;
const tokens = { input: 1, cache_write: 2, cache_read: 3, output: 4 };
const day: DayHours = {
  range: 'day', used: { from: AT, asks: 5, tokens }, from: THIS_HOUR - 23 * HOUR, to: Date.now(),
  hours: [{ hour_ts: AT, a: 600, rest: 400 }, { hour_ts: AT + HOUR, a: 1000, rest: 0 }], talks: ['a'], names: { a: '주문 목록' }, projects: { a: '가게' }, alias_no: { a: 3 }, project_alias_no: { a: 1 },
  scale: null, typical: null, marks: [],
};
const row = (id: string, weight: number, over: Partial<DayAsk> = {}): DayAsk => ({
  requestId: id, sessionId: 'a', turnId: `turn-${id}`, at: AT + 60_000, weight, calls: 3, model: 'claude-opus-5-6', rereadShare: 0.4, worker: false, project: '가게', ask: `요청 ${id}`, name: '주문 목록',
  alias_no: 3, project_alias_no: 1, ...over,
});
const asks = (rows: DayAsk[], over: Partial<DayAsks> = {}): DayAsks => {
  const sum = (of: DayAsk[]) => ({ count: of.length, weight: of.reduce((n, r) => n + r.weight, 0) });
  const weight = sum(rows).weight + (over.rest?.weight ?? 0);
  return {
    by: 'ask', weight, mine: sum(rows.filter((r) => !r.worker)), workers: sum(rows.filter((r) => r.worker)), unattached: 0, rows, rest: { count: 0, weight: 0 },
    whole: { tokens, models: [{ name: 'claude-opus-5-6', weight: weight * 0.75 }, { name: 'claude-haiku-5-5', weight: weight * 0.25 }], projects: [{ name: '가게', alias_no: 1, weight }] }, ...over,
  };
};

/** 주소의 물음(talk, from)으로 답을 고른다. */
let answer: (query: URLSearchParams) => DayAsks | null;
let others: Record<string, unknown>;
let asked: string[];
let here = '';
let root: Root;
let box: HTMLDivElement;
let go: (path: string) => void;
function Here(): null { const l = useLocation(); here = l.pathname + l.search; go = useNavigate(); return null; }
const say = (key: string, vars: Record<string, unknown> = {}): string => (msg('ko', key) ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));
const settle = (): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
async function show(path: string): Promise<void> {
  act(() => root.render(<MemoryRouter initialEntries={[path]}><Here /><TodayScreen /></MemoryRouter>));
  await settle();
}
const all = (css: string): HTMLElement[] => [...box.querySelectorAll<HTMLElement>(css)];
const text = (css: string): string => box.querySelector(css)?.textContent ?? '';
const click = async (el: Element | undefined | null): Promise<void> => { act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await settle(); };
const button = (name: string): HTMLElement | undefined => all('button').find((b) => b.textContent!.includes(name));
const titles = (): string[] => all('.detail-ask b').map((b) => b.textContent!);

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // 따옴표는 말마다 다르다.
  await i18next.changeLanguage('ko');
});
beforeEach(() => {
  (globalThis as unknown as { __setTestT: (t: typeof say) => void }).__setTestT(say);
  localStorage.clear();
  asked = [];
  others = {};
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    asked.push(url);
    const [path, query] = url.split('?');
    const data = path === '/api/picture/asks' ? answer(new URLSearchParams(query)) : others[path];
    return Promise.resolve(new Response(JSON.stringify({ success: !!data, data }), { status: data ? 200 : 404 }));
  }));
  useFrameStore.setState({ ...FRAME_START, day: { value: day, project: null, waiting: false, failed: false, again: () => undefined } });
  useNowStore.setState({ data: null, blank: null, away: {}, refresh: () => undefined });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => { act(() => { root.unmount(); setPrivacyMask(false); }); box.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('연 채로 다른 시각을 누르면', () => {
  const NEXT = AT + HOUR;
  const shown = (): string => text('.detail:not([data-phase=coming])');
  let release: () => void;
  beforeEach(async () => {
    answer = (query) => asks([row(query.get('from') === String(AT) ? '앞' : '뒤', 500)]);
    await show(hourPath(AT));
    const fetched = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => (String(input).includes(`from=${NEXT}`)
      ? new Promise((done) => { release = () => done(fetched(input, init)); }) : fetched(input, init)));
    box.querySelector('.today')!.scrollTop = 200;
    act(() => go(hourPath(NEXT)));
    await settle();
  });

  it('답이 올 때까지 앞의 것을 통째로 두고, 오면 한 번에 바꾸어 맨 위에서 시작한다', async () => {
    expect([shown().includes('요청 앞'), all('.detail').map((d) => d.dataset.phase), box.querySelector('.today')!.scrollTop]).toEqual([true, ['leaving', 'coming'], 200]);
    await act(async () => release());
    await settle();
    expect([titles(), all('.detail').map((d) => d.dataset.phase), box.querySelector('.today')!.scrollTop]).toEqual([['「요청 뒤」'], [undefined], 0]);
  });
  it('늦으면 새 제목과 자리로 바꾼다. 앞의 수와 줄은 남지 않는다', async () => {
    await act(async () => { await new Promise((r) => setTimeout(r, 320)); });
    expect([all('.detail').length, shown().includes('요청 앞'), text('.detail header p')]).toEqual([1, false, '']);
  });
  it('기다리는 중에 닫았다가 다른 것을 열면 앞의 것이 비치지 않는다', async () => {
    act(() => go('/'));
    await settle();
    expect(all('.detail')).toEqual([]);
    act(() => go(hourPath(NEXT)));
    await settle();
    expect([all('.detail').length, shown().includes('요청 앞')]).toEqual([1, false]);
  });
});

describe('시각을 눌렀을 때', () => {
  it('그 시각의 것만 읽고, 머리의 수와 몫이 누른 것의 것이다', async () => {
    answer = () => asks([row('p1', 500), row('p2', 300), row('w1', 200, { worker: true, ask: null, sessionId: 'w', name: '검토' })]);
    await show(hourPath(AT));
    expect(asked.filter((u) => u.startsWith('/api/picture/asks'))).toEqual([`/api/picture/asks?from=${AT}&to=${AT + HOUR - 1}`]);
    expect(text('.detail header p')).toContain(say('ui:today.of-day', { percent: '50%' }));
    expect(text('.detail header p')).toContain(say('ui:today.ask-count', { n: 3 }));
    expect(titles()).toEqual(['「요청 p1」', '「요청 p2」']);
  });

  it('다른 Claude 가 맡은 것은 접혀 있고, 방울의 차례는 사용량의 차례다', async () => {
    answer = () => asks([row('w1', 700, { worker: true, ask: null, name: '검토' }), row('p1', 300)], { rest: { count: 4, weight: 500 } });
    await show(hourPath(AT));
    expect(all('[data-bubble]').map((g) => g.dataset.bubble)).toEqual(['w1', ' rest', 'p1']);
    expect(titles()).toEqual(['「요청 p1」']);
    await click(button(say('ui:today.list-workers')));
    expect(titles()).toEqual(['「요청 p1」', '검토']);
  });

  it('방울을 누르면 접힌 묶음이나 잘린 뒤에 있어도 그 줄이 펴진다', async () => {
    answer = () => asks([...Array.from({ length: 12 }, (_, i) => row(`p${i}`, 100 - i)), row('w1', 5, { worker: true, ask: null, name: '검토' })]);
    others['/api/picture/ask'] = { start_tokens: 1000, did: [] };
    await show(hourPath(AT));
    expect(titles()).toHaveLength(8);
    await click(box.querySelector('[data-bubble="p11"]'));
    expect(text('.detail-ask [aria-expanded=true] b')).toBe('「요청 p11」');
    await click(box.querySelector('[data-bubble="w1"]'));
    expect(text('.detail-ask [aria-expanded=true] b')).toBe('검토');
  });

  it('까닭은 많이 쌓인 채로 시작했거나 많이 나눠 일했을 때만 말한다', async () => {
    answer = () => asks([row('p1', 500, { calls: 30 }), row('p2', 300)]);
    others['/api/picture/ask'] = { start_tokens: 420_000, did: [{ tool: 'Bash', count: 21 }, { tool: 'Read', count: 9 }] };
    await show(hourPath(AT));
    await click(box.querySelector('.detail-ask button'));
    expect(text('.detail-more')).toContain(say('ui:today.why-full', { tokens: usedName(420_000), percent: 40 }));
    expect(text('.detail-more')).toContain(say('ui:today.why-many', { n: 30, did: '명령 실행 21, 파일 읽기 9' }));
    others['/api/picture/ask'] = { start_tokens: 9_000, did: [{ tool: 'Bash', count: 2 }] };
    await click(all('.detail-ask button[aria-expanded]')[1]);
    expect(box.querySelector('.detail-more p')).toBeNull();
    await click(button(say('ui:today.see-talk')));
    expect(here).toBe('/sessions/a/all/turn-p2');
  });

  it('모델을 누르면 그 모델의 요청만 남고, 다시 누르면 풀린다', async () => {
    answer = () => asks([row('p1', 500), row('p2', 300, { model: 'claude-haiku-5-5' })]);
    await show(hourPath(AT));
    await click(all('.detail-shares button')[1]);
    expect(titles()).toEqual(['「요청 p2」']);
    expect(all('[data-off]').map((g) => g.dataset.bubble)).toEqual(['p1']);
    await click(all('.detail-shares button').find((b) => b.textContent!.includes('Haiku 5.5')));
    expect(titles()).toHaveLength(2);
  });
});

it('색을 누르면 그 대화가 그림의 기간에 쓴 것을 읽고, 누른 시각의 요청이 먼저 보인다', async () => {
  const [before, pressed] = [row('p1', 900, { at: AT - 5 * HOUR }), row('p2', 700)];
  answer = (q) => (q.get('from') === String(AT) ? asks([pressed]) : asks([before, pressed]));
  await show(hourPath(AT, 'a'));
  expect(asked).toContain(`/api/picture/asks?from=${day.from}&talk=a`);
  expect(text('.detail h1')).toBe('주문 목록');
  expect(titles()).toEqual(['「요청 p2」']);
  await click(box.querySelector('.detail-only'));
  expect(titles()).toEqual(['「요청 p1」', '「요청 p2」']);
  await click(box.querySelector('.detail header .detail-plain'));
  expect(here).toBe('/sessions/a/all/turn-p2');
});

it('바쁜 날에는 방울이 대화이고, 누르면 그 대화의 요청으로 갈라진다', async () => {
  const talk = (id: string, weight: number): DayAsk => row(id, weight, { requestId: null, turnId: null, sessionId: id, ask: null, name: `대화 ${id}` });
  answer = (q) => (q.get('talk') ? asks([row('p7', 80, { sessionId: 'b' })]) : asks([talk('a', 200), talk('b', 100)], { by: 'talk' }));
  await show(hourPath(AT));
  expect(titles()).toEqual(['대화 a', '대화 b']);
  await click(box.querySelector('[data-bubble="b"]'));
  expect(titles()).toEqual(['「요청 p7」']);
  expect(text('.detail-only')).toContain('대화 b');
});

it('Esc 는 그림으로 돌아간다. 글을 치는 중의 Esc 는 받지 않는다', async () => {
  answer = () => asks([row('p1', 500)]);
  await show(hourPath(AT));
  const esc = (init: KeyboardEventInit = {}): void => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })); });
  esc({ isComposing: true });
  expect(here).toBe(hourPath(AT));
  esc();
  expect(here).toBe('/');
});

it('가리기를 켜면 요청과 이름이 말풍선에도 없고 복사할 수 없다', async () => {
  answer = () => asks([row('p1', 500), row('w1', 100, { worker: true, ask: null, name: '검토' })]);
  setPrivacyMask(true);
  await show(hourPath(AT));
  await click(box.querySelector('.detail-ask button'));
  for (const word of ['요청 p1', '검토', '주문 목록', '가게']) expect(box.innerHTML).not.toContain(word);
  expect(button(say('ui:today.copy-ask'))).toBeUndefined();
});

it('못 읽은 것과 쓴 것이 없는 것을 다르게 말한다', async () => {
  answer = () => null;
  await show(hourPath(AT));
  expect(box.querySelector('.load-failed')).not.toBeNull();
  answer = () => asks([]);
  await click(box.querySelector('.load-failed-retry'));
  expect(text('.detail-none')).toBe(say('ui:today.nothing'));
});

it('「그 밖」은 많이 쓴 다섯을 빼고 보이고, 나머지는 대화 목록으로 간다', async () => {
  others['/api/usage/top-sessions'] = [{ session_id: 'a', weight: 1600, name: '주문 목록', alias_no: 3 }, { session_id: 'b', weight: 400, name: '환불 안내', alias_no: 4 }];
  await show('/today?rest=1');
  expect(titles()).toEqual(['환불 안내']);
  expect(text('.detail-ask em')).toBe('20%');
  await click(button(say('ui:today.see-all')));
  expect(here).toBe('/sessions');
});

describe('기간과 몫', () => {
  it('대화를 누른 때가 그림에 없으면 그날 하루를 읽는다', () => {
    const old = new Date(2026, 5, 1, 9).getTime();
    const midnight = new Date(2026, 5, 1).getTime();
    expect(spanOf({ kind: 'hour', from: old, to: old + HOUR - 1, talkId: 'a' }, day, Date.now())).toEqual({ from: midnight, to: new Date(2026, 5, 2).getTime() - 1 });
  });
  it('몫은 작을 때만 소수를 적는다', () => expect([shareName(50, 100), shareName(3.44, 100), shareName(0.01, 100), shareName(0, 0)]).toEqual(['50%', '3.4%', '<0.1%', '0%']));
});

it('방울은 칸을 벗어나지도 겹치지도 않고, 넓이가 사용량이다', () => {
  const values = Array.from({ length: 200 }, (_, i) => 1000 / (i + 1));
  const spots = packBubbles(values, 400, 300);
  for (const { x, y, r } of spots) expect(x - r >= -0.01 && x + r <= 400.01 && y - r >= -0.01 && y + r <= 300.01).toBe(true);
  const apart = spots.every((a, i) => spots.slice(i + 1).every((b) => Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r));
  expect(apart).toBe(true);
  expect((spots[0].r / spots[3].r) ** 2).toBeCloseTo(4, 1);
});

it('누른 자리가 열릴 칸의 밖이어도 처음 조각은 칸 안에 있다', () => {
  const box = { left: 100, right: 900, top: 200, bottom: 800 };
  expect(cutOf({ left: 400, right: 448, top: 300, bottom: 348 }, box)).toEqual([100, 452, 452, 300]);
  const [top, right, bottom, left] = cutOf({ left: 20, right: 68, top: 40, bottom: 88 }, box);
  expect([top, left, 800 - left - right, 600 - top - bottom]).toEqual([0, 0, 40, 40]);
});
