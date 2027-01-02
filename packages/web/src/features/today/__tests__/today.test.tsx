/** 첫 장면 「오늘」 — 큰 자리에 무엇이 서고, 없는 것이 자리를 만들지 않고, 누르면 어디로 가는가 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { AgainRow, DayHours, NowFinished, NowResponse, NowWaiting } from '@spyglass/types';
import { dayPath, TODAY_PANELS } from '../../../app/today-route';
import { FRAME_START, useFrameStore } from '../../../components/frame/frame-store';
import { clockName } from '../../../components/picture/words';
import { parseStatus } from '../../../lib/status-api';
import { useNowFeed } from '../../now/use-now-feed';
import { togglePanel } from '../../../components/panels/panels-store';
import { i18next } from '../../../lib/i18n';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { msg } from '../../../test-support/locales';
import { useThemeStore } from '../../../themes/theme-store';
import type { ThemePictures } from '../../../themes/types';
import { useNowStore } from '../../now/now-store';
import { limitFoot, weekReset } from '../../../components/panels/limit-words';
import { LimitLine } from '../LimitLine';
import type { QuotaInput } from '../../topbar/quota-view';
import { Lead } from '../Lead';
import { nearLimit, type Sum } from '../sums';
import { TodayScreen } from '../TodayScreen';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const NOW = Date.now();
const place = { project: '쇼핑몰', projectAliasNo: 1 };
const ask = (id: string, minutes: number, over: Partial<NowWaiting> = {}): NowWaiting => ({
  ...place, key: `permission:${id}`, sessionId: id, name: `이름 ${id}`, at: NOW - minutes * MINUTE, kind: 'permission', turnId: 't1', folder: 'shop-web', ask: null,
  tool: 'Bash', text: 'rm old.ts', cause: null, tries: [], questions: [], count: 1, ...over,
});
const done = (id: string): NowFinished => ({ ...place, key: `finished:${id}`, sessionId: id, name: `끝난 ${id}`, at: NOW - 9 * MINUTE, turnId: 't9', answer: null, files: 0 });
const answer = (waiting: NowWaiting[], rows: NowFinished[] = []): NowResponse => ({ asOf: NOW, waiting, finished: { rows, more: 2, workers: 3 }, running: [], settling: [] });
const day: DayHours = {
  range: 'day', used: { from: NOW, asks: 52, tokens: { input: 10, cache_write: 20, cache_read: 30, output: 40 } }, from: NOW - DAY, to: NOW,
  hours: [{ hour_ts: NOW - 60 * MINUTE, a: 30, rest: 10 }], talks: ['a'], names: { a: '검색 화면 정리' }, projects: { a: '쇼핑몰' }, alias_no: { a: 3 }, project_alias_no: { a: 1 },
  scale: null, typical: null, marks: [],
};
const usage = { weight: 400, tokens: 9, typical_weight: 250, ratio: 1.6, days_of_history: 10, days: [], top_sessions: [] };
const wall = { id: 'w/1', kind: 'said', name: '표는 합계부터', tool: null, explain: null, times: 6, talks: 5, days: 4, hits: Array(30).fill(0), door: null, goal: null, ahead: 0, top: 1, stopped: false, door_at: null } as unknown as AgainRow;

let answers: Record<string, unknown>;
let asked: string[];
let here = '';
let root: Root;
let box: HTMLDivElement;
function Here(): null { const l = useLocation(); here = l.pathname + l.search; return null; }
const settle = (): Promise<void> => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
async function show(path = '/'): Promise<void> {
  act(() => root.render(<MemoryRouter initialEntries={[path]}><Here /><TodayScreen /></MemoryRouter>));
  await settle();
}
const say = (key: string, vars: Record<string, unknown> = {}): string => (msg('ko', key) ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));
const q = (css: string): HTMLElement | null => box.querySelector(css);
const text = (css: string): string => q(css)?.textContent ?? '';
const click = (el: Element | null): void => act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await i18next.changeLanguage('ko');
});
beforeEach(() => {
  (globalThis as unknown as { __setTestT: (t: typeof say) => void }).__setTestT(say);
  localStorage.clear();
  setPrivacyMask(false);
  asked = [];
  answers = { '/api/usage/today': usage, '/api/again': { rows: [wall], away: [] }, '/api/picture/talk-mini': { talks: {} }, '/api/now/left': { asOf: NOW, rows: [] } };
  vi.stubGlobal('fetch', vi.fn((url: string) => {
    asked.push(url);
    const data = answers[url.split('?')[0]];
    return Promise.resolve(new Response(JSON.stringify({ success: data !== undefined, data }), { status: data === undefined ? 404 : 200 }));
  }));
  useFrameStore.setState({ ...FRAME_START, day: { value: day, project: null, waiting: false, failed: false, again: () => undefined } });
  useNowStore.setState({ data: answer([]), blank: null, stopped: null, away: {}, refresh: () => undefined });
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

describe('지난 날의 주소를 바로 열면', () => {
  it.each([[0, 'day'], [3, 'week'], [20, 'month']] as const)('%s일 전은 기간이 %s 인 그림을 띠로 둔다', async (ago, range) => {
    await show(dayPath(Date.now() - ago * DAY));
    expect(useFrameStore.getState().range).toBe(range);
  });
});

it('기간을 바꾸면 사용량도 그림과 함께 다시 읽는다', async () => {
  await show();
  const reads = (): number => asked.filter((url) => url === '/api/usage/today').length;
  const before = reads();
  act(() => useFrameStore.setState({ range: 'week' }));
  await settle();
  expect(reads()).toBe(before + 1);
});

it('고른 기간의 값이 올 때까지 그림은 앞 기간의 것이고, 읽어 주는 문장도 그 그림의 것이다', async () => {
  const named = (key: string): boolean => box.innerHTML.includes(say(key));
  await show();
  const lead = text('.today-lead');
  act(() => useFrameStore.setState((s) => ({ range: 'week', day: { ...s.day, waiting: true } })));
  await settle();
  expect([named('ui:today.picture'), named('ui:today.picture-days'), text('.today-lead')]).toEqual([true, false, lead]);
  const week = { ...day, range: 'week', hours: undefined, days: [{ day_start: NOW - DAY, weight: 40, rest: 40, sessions: 1 }] } as unknown as DayHours;
  act(() => useFrameStore.setState((s) => ({ day: { ...s.day, value: week, waiting: false } })));
  await settle();
  expect(named('ui:today.picture-days')).toBe(true);
});

it('프로젝트를 고르면 새 그림이 올 때까지 수도 앞 프로젝트의 것이고, 둘이 함께 바뀐다', async () => {
  const nums = (): (string | null)[] => [...box.querySelectorAll('.today-nums dd')].map((d) => d.textContent);
  await show();
  answers['/api/usage/today'] = { ...usage, weight: 70 };
  act(() => useFrameStore.setState((s) => ({ project: '쇼핑몰', day: { ...s.day, waiting: true } })));
  expect(nums()).toEqual(['400', '250', '52회']);
  await settle();
  expect(nums(), '수의 답만 왔다').toEqual(['400', '250', '52회']);
  act(() => useFrameStore.setState((s) => ({ day: { ...s.day, value: { ...day, used: { ...day.used, asks: 8 } }, project: '쇼핑몰', waiting: false } })));
  expect(nums()).toEqual(['70', '250', '8회']);
});

describe('처음 읽는 동안', () => {
  const computing = (): void => {
    const told = fetch as unknown as (url: string) => Promise<Response>;
    vi.stubGlobal('fetch', vi.fn((url: string) => (url.startsWith('/api/usage/today')
      ? Promise.resolve(new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 60_000 }), { status: 202 })) : told(url))));
  };
  it('아직 세는 중이면 빈 화면도 0도 아니고 읽는 중이라고 적는다', async () => {
    computing();
    await show();
    expect(text('.today-reading')).toBe(say('ui:talks.filling'));
    expect(q('.today')!.getAttribute('aria-busy')).toBe('true');
    expect(q('h1')).toBeNull();
  });
  it('다 읽으면 그 자리에 값이 서고 읽는 중은 없어진다', async () => {
    await show();
    expect(q('.today-reading')).toBeNull();
    expect(q('.today')!.hasAttribute('aria-busy')).toBe(false);
    expect(q('.today-lead h1')).not.toBeNull();
  });
  it('값은 창을 켠 처음에만 나타나는 모습으로 선다: 기간을 바꾸면 바로 바뀐다', async () => {
    await show();
    expect(q('.today')!.hasAttribute('data-first')).toBe(true);
    act(() => useFrameStore.setState({ range: 'week' }));
    act(() => useFrameStore.setState({ range: 'day' }));
    expect(q('.today')!.hasAttribute('data-first')).toBe(false);
  });
});

describe('큰 자리', () => {
  it('평소에는 몇 배가 크고 밑에 사용량, 평소, 내 요청이 있다', async () => {
    await show();
    expect(text('.today-lead h1')).toBe(say('ui:today.ratio', { n: '1.6' }));
    expect(text('.today-lead > p')).toContain('검색 화면 정리');
    expect([...box.querySelectorAll('.today-nums dd')].map((d) => d.textContent)).toEqual(['400', '250', '52회']);
  });

  it('「토큰」은 사용량을 눌러야 나온다', async () => {
    await show();
    expect(box.textContent).not.toContain('토큰');
    click(q('.today-used > button'));
    expect([...box.querySelectorAll('.today-kinds b')].map((b) => b.textContent)).toEqual(['10 토큰', '20 토큰', '30 토큰', '40 토큰']);
  });

  it('사용량을 가운데에 그리는 시계도 가운데를 누르면 같은 상세가 나온다. 그 밖의 테마에는 단추가 하나뿐이다', async () => {
    await show();
    expect(q('.today-round')).toBeNull();
    const was = useThemeStore.getState().shown;
    act(() => useThemeStore.setState({ shown: { name: 'clock', pictures: {} as ThemePictures } }));
    const middle = q('.today-round button')!;
    expect(box.querySelectorAll('.today-used')).toHaveLength(1);
    expect(middle.getAttribute('aria-label')).toBe(`${say('ui:today.used')} 400`);
    click(middle);
    expect([...box.querySelectorAll('.today-kinds b')].map((b) => b.textContent)).toEqual(['10 토큰', '20 토큰', '30 토큰', '40 토큰']);
    answers['/api/usage/today'] = { ...usage, weight: 0 };
    act(() => useFrameStore.setState({ range: 'week' }));
    await settle();
    expect(q('.today-round')).toBeNull();
    act(() => useThemeStore.setState({ shown: was }));
  });

  it('쓴 날이 이레가 안 되면 평소를 말하지 않는다', async () => {
    answers['/api/usage/today'] = { ...usage, typical_weight: null, ratio: null, days_of_history: 4 };
    await show();
    expect(text('.today-lead h1')).toBe(`${say('ui:today.used')} 400`);
    expect(text('.today-lead')).toContain(say('ui:first.compare', { n: 3 }));
    expect([...box.querySelectorAll('.today-nums dd')].map((d) => d.textContent)).toEqual(['52회']); // 큰 글의 양을 또 적지 않는다
  });

  it('기다리는 일이 있으면 가장 오래된 것이 큰 자리를 갖고 몇 배는 한 줄이 된다', async () => {
    useNowStore.setState({ data: answer([ask('new', 2), ask('old', 9)]) });
    await show();
    expect(text('.today-who')).toContain('이름 old');
    expect(text('.today-lead h1')).toBe(say('ui:now.ask.head-command'));
    expect(text('.today-lead code')).toBe('rm old.ts');
    expect(text('.today-go')).toContain(say('ui:menubar.where', { folder: 'shop-web' }));
    expect(box.querySelectorAll('.today-asks li')).toHaveLength(1);
    expect(text('.today-line')).toContain('1.6');
    click(q('.today-main'));
    expect(here).toBe('/sessions/old/all/t1');
  });

  it('7일 한도가 거의 찼으면 둘째 줄이 그것을 먼저 말한다', () => {
    const limits = { week: { pct: 91.2, resetsAt: NOW + DAY, status: null }, observedAt: NOW } as QuotaInput;
    expect(nearLimit(limits, NOW)).toEqual({ percent: 91, old: false, resetsAt: NOW + DAY });
    expect(nearLimit(limits, NOW + 2 * DAY)).toBeNull();
    expect(nearLimit({ ...limits, week: { ...limits.week!, pct: 84 } }, NOW)).toBeNull();
    const sum = { used: 400, usual: 250, ratio: 1.6, asks: 52, tokens: day.used.tokens, daysLeft: 0, first: false } as Sum;
    act(() => root.render(<Lead place={{ current: null }} hold={false} day={day} sum={sum} asks={[]} away={null} came={null} round={false} limit={nearLimit(limits, NOW)} onRead={() => undefined} onMore={() => undefined} />));
    expect(text('.today-lead > p')).toContain(`${say('ui:panels.limit-seven')} 91%`);
    expect(text('.today-lead > p')).not.toContain('검색 화면 정리');
  });

  it('허락은 무엇을 물었는지까지, 물음은 물은 글 그대로 말한다', async () => {
    const head = async (w: NowWaiting): Promise<string> => { useNowStore.setState({ data: answer([w]) }); await show(); return text('.today-lead h1'); };
    expect(await head(ask('a', 2, { tool: 'Edit' }))).toBe(say('ui:now.ask.head-file'));
    expect(await head(ask('a', 2, { tool: null }))).toBe(say('ui:now.ask.head-other'));
    expect(await head(ask('a', 2, { kind: 'question', text: '첫 문장을 무엇으로 할까요?' }))).toBe('첫 문장을 무엇으로 할까요?');
    expect(q('.today-lead code')).toBeNull();
    // 답을 마치고 선 것을 알 때만 멈췄다고 한다.
    const failing = { kind: 'stuck', count: 3, tries: ['cat a.csv'] } as const;
    expect(await head(ask('a', 2, { ...failing, tries: [...failing.tries] }))).toBe(say('ui:now.fail.head-same-going'));
    expect(await head(ask('a', 2, { ...failing, tries: [...failing.tries], stopped: true }))).toBe(say('ui:now.fail.head-same'));
    expect(await head(ask('a', 2, { ...failing, tries: [], cause: { kind: 'missing-path', word: 'a.csv' } }))).toBe(say('ui:now.missing.head-going'));
  });

  it('다섯이 넘으면 셋과 나머지 수만 보인다', async () => {
    useNowStore.setState({ data: answer([1, 2, 3, 4, 5, 6].map((n) => ask(`s${n}`, n))) });
    await show();
    expect(box.querySelectorAll('.today-asks li')).toHaveLength(3);
    expect(text('.today-asks li:last-child')).toBe(say('ui:today.more-waiting', { n: 3 }));
    // 나머지에 오류로 멈춘 것이 있으면 모두 입력이 필요한 것은 아니다.
    useNowStore.setState({ data: answer([1, 2, 3, 4, 5, 6].map((n) => ask(`s${n}`, n, n === 1 ? { kind: 'stuck', count: 3, tries: [] } : {}))) });
    await show();
    expect(text('.today-asks li:last-child')).toBe(say('ui:menubar.more', { n: 3 }));
  });

  it('나머지 수를 누르면 그 대화들의 이름, 물음, 기다린 시간이 나오고, 줄을 누르면 그 요청으로 간다', async () => {
    useNowStore.setState({ data: answer([1, 2, 3, 4, 5, 6].map((n) => ask(`s${n}`, n, { turnId: `t${n}` }))) });
    await show();
    click(q('.today-asks li:last-child button'));
    await settle();
    expect(here).toBe('/today?asks=1');
    expect(text('.detail h1')).toBe(say('ui:today.more-waiting', { n: 3 }));
    expect([...box.querySelectorAll('.detail-ask b')].map((b) => b.textContent)).toEqual(['이름 s3', '이름 s2', '이름 s1']);
    expect(text('.detail-ask small')).toBe(`${say('ui:now.ask.head-command')} · rm old.ts`);
    expect(text('.detail-ask em')).toBe(say('ui:today.waited', { time: '3분' }));
    click(q('.detail-ask button'));
    expect(here).toBe('/sessions/s3/all/t3');
  });

  it('나머지를 보는 사이에 모두 답하면 그림으로 돌아간다', async () => {
    useNowStore.setState({ data: answer([ask('a', 2)]) });
    await show('/today?asks=1');
    expect(here).toBe('/');
    expect(q('.detail')).toBeNull();
  });

  it('낮은 창에서는 하나만 서고 나머지는 한 줄이다', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(max-height: 679px)', addEventListener() {}, removeEventListener() {} }));
    useNowStore.setState({ data: answer([ask('a', 3), ask('b', 2), ask('c', 1)]) });
    await show();
    expect(text('.today-who')).toContain('이름 a');
    expect(text('.today-asks')).toBe(say('ui:today.more-waiting', { n: 2 }));
  });

  it('가리기를 켜면 이름, 물음, 명령, 폴더가 보이지 않는다', async () => {
    useNowStore.setState({ data: answer([ask('a', 2), ask('b', 1, { kind: 'question', text: '비밀 물음' })], [done('c')]) });
    setPrivacyMask(true);
    await show();
    for (const word of ['이름 a', '이름 b', 'rm old.ts', 'shop-web', '비밀 물음', '끝난 c', '표는 합계부터', '검색 화면 정리']) expect(box.textContent).not.toContain(word);
  });
});

describe('그림 아래', () => {
  it('반복되는 문제 한 줄과 답이 온 대화가 서고, 누르면 그 자리로 간다', async () => {
    useNowStore.setState({ data: answer([], [done('x')]) });
    await show();
    expect(text('.today-strip')).toContain('표는 합계부터');
    click(q('.today-cards button'));
    expect(here).toBe('/sessions/x/all/t9');
  });
  it('이미 문서에 넣은 것은 권하지 않고, 없으면 줄이 없다', async () => {
    answers['/api/again'] = { rows: [{ ...wall, door_at: { how: 'copied' } }], away: [] };
    await show();
    expect([q('.today-strip'), q('.today-cards')]).toEqual([null, null]);
  });
});

it('하루 넘게 비웠다 오면 답이 온 대화가 반복되는 문제보다 먼저이고, 기간을 바꾸면 평소로 돌아온다', async () => {
  const since = NOW - 3 * DAY;
  localStorage.setItem('spyglass:today-seen', String(since));
  answers['/api/now'] = answer([], [done('x')]);
  await show();
  await settle();
  expect(asked).toContain(`/api/now?since=${since}`);
  expect(text('.today-lead h1')).toBe(say('ui:today.away', { n: 3 }));
  expect(text('.today-lead')).toContain(say('ui:today.away-came', { n: 3 }));
  expect(useFrameStore.getState().range).toBe('week');
  expect(q('.today-dock')!.firstElementChild!.className).toBe('today-cards');
  act(() => useFrameStore.setState({ range: 'day' }));
  expect(text('.today-lead h1')).toBe(say('ui:today.ratio', { n: '1.6' }));
});

it('아래 카드는 패널보다 밑에 있을 때만 패널의 밑까지 넓힌다. 미끄러지는 중인 패널은 설 자리로 재고, 옅어지는 패널은 세지 않는다', async () => {
  useNowStore.setState({ data: answer([], [done('x')]) });
  const panels = document.createElement('aside');
  panels.className = 'panels';
  panels.innerHTML = '<section class="panel" data-fading></section><section class="panel" data-panel="a"></section>';
  const [fading, sliding] = panels.children as unknown as HTMLElement[];
  Object.defineProperties(fading, { offsetTop: { value: 80 }, offsetHeight: { value: 900 } });
  Object.defineProperties(sliding, { offsetTop: { value: 80 }, offsetHeight: { value: 620 } });
  document.body.append(panels);
  const at = (top: number, bottom: number): DOMRect => ({ top, bottom, left: 0, right: 0, width: 0, height: bottom - top, x: 0, y: top, toJSON: () => null });
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.className === 'panel' ? at(380, 1000) : this.className === 'today-strip' ? at(660, 716) : this.className === 'today-cards' ? at(724, 788) : at(0, 0);
  });
  await show();
  expect([q('.today-strip')!.hasAttribute('data-wide'), q('.today-cards')!.hasAttribute('data-wide')]).toEqual([false, true]);
  rect.mockRestore();
  panels.remove();
});

describe('기록이 끊겼을 때', () => {
  it('기다리는 물음은 끊겼다는 말 밑에 그대로 서고, 누르면 그 대화로 간다', async () => {
    useNowStore.setState({ data: answer([ask('new', 2), ask('old', 9)]), blank: 'cut' });
    await show();
    expect(text('.today-cut')).toContain(say('ui:now.cut.head'));
    expect(text('.today-who')).toContain('이름 old');
    expect([...box.querySelectorAll('.today-lead h1')].map((h) => h.textContent)).toEqual([say('ui:now.ask.head-command')]);
    expect(box.querySelectorAll('.today-asks li')).toHaveLength(1);
    expect(q('.today-line')).toBeNull(); // 멈춘 때까지의 양을 평소와 견주지 않는다
    click(q('.today-main'));
    expect(here).toBe('/sessions/old/all/t1');
  });

  it('물음이 있어도 다시 연결하러 갈 수 있다', async () => {
    useNowStore.setState({ data: answer([ask('a', 2)]), blank: 'cut' });
    await show();
    click(q('.today-cut button'));
    expect(here).toMatch(/^\/settings/);
  });

  it('기다리는 것이 없으면 끊겼다는 말이 큰 글이다', async () => {
    useNowStore.setState({ blank: 'cut' });
    await show();
    expect(text('.today-lead h1')).toBe(say('ui:now.cut.head'));
    expect(q('.today-cut')).toBeNull();
  });

  it('메뉴의 수도 남는다', async () => {
    const data = answer([ask('a', 2), ask('b', 1), ask('c', 3, { kind: 'stuck' })]);
    answers['/api/now'] = data;
    useNowStore.setState({ data });
    const cut = parseStatus({ overall: 'error', checkedAt: NOW, items: [{ id: 'hooks', level: 'error', reason: 'script-missing', fix: 'settings#hooks', detail: { lastEventAt: NOW } }] });
    let now: ReturnType<typeof useNowFeed> | null = null;
    const Menu = (): null => { now = useNowFeed(cut, false); return null; };
    act(() => root.render(<Menu />));
    await settle();
    expect(now).toEqual({ todo: 2, blank: 'cut' });
  });
});

describe('서버가 멈췄을 때', () => {
  const at = NOW - 5 * MINUTE;

  it('언제부터인지와 다시 잇는 단추가 첫 줄이고, 기다린 시간은 멈춘 때에서 선다. 이어지면 돌아온다', async () => {
    useNowStore.setState({ data: answer([ask('old', 9)]), stopped: at });
    await show();
    expect(text('.today-cut')).toContain(clockName(at));
    expect(text('.today-cut button')).toBe(say('ui:now.cut.button'));
    expect(text('.today-who b')).toBe(say('ui:today.waited', { time: '4분' }));
    expect(q('.today')!.hasAttribute('data-stopped')).toBe(true);
    act(() => useNowStore.setState({ stopped: null }));
    expect(q('.today-cut')).toBeNull();
    expect(text('.today-who b')).toBe(say('ui:today.waited', { time: '9분' }));
    expect(q('.today')!.hasAttribute('data-stopped')).toBe(false);
  });

  it('다시 잇기를 누르면 서버의 답을 기다리는 동안 못 누르고, 답이 없으면 화면을 둔 채 돌아온다', async () => {
    useNowStore.setState({ data: answer([ask('old', 9)]), stopped: at });
    await show();
    let fail = (): void => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise((_, no) => { fail = () => no(new TypeError('Failed to fetch')); })));
    const button = (): HTMLButtonElement => q('.today-cut button') as HTMLButtonElement;
    click(button());
    expect(button().disabled).toBe(true);
    fail();
    await settle();
    expect(button().disabled).toBe(false);
    expect(text('.today-who')).toContain('이름 old');
  });

  it('훅도 끊겼으면 서버의 말 하나만 한다. 물음이 없으면 그 말이 큰 글이다', async () => {
    useNowStore.setState({ blank: 'cut', stopped: at });
    await show();
    expect(text('.today-lead h1')).toContain(clockName(at));
    expect(text('.today-lead')).not.toContain(say('ui:now.cut.head'));
  });

  it('줄이 끊겨도 서버가 답하면 멈춘 것이 아니고, 답도 못 하면 마지막으로 읽은 때를 둔다', async () => {
    const data = { ...answer([]), asOf: at };
    answers['/api/now'] = data;
    useNowStore.setState({ data });
    const Feed = ({ offline }: { offline: boolean }): null => { useNowFeed(null, false, offline); return null; };
    const feed = async (offline: boolean): Promise<number | null> => { act(() => root.render(<Feed offline={offline} />)); await settle(); return useNowStore.getState().stopped; };
    expect(await feed(true)).toBeNull();
    expect(await feed(false)).toBeNull();
    delete answers['/api/now'];
    expect(await feed(true)).toBe(at);
    expect(await feed(false)).toBeNull();
  });
});

describe('볼 기록이 없을 때', () => {
  it('첫 요청을 기다릴 때는 그것만 말한다', async () => {
    useNowStore.setState({ data: null, blank: 'ready' });
    await show();
    expect(text('.today')).toBe(say('ui:first.ask.head') + say('ui:first.ask.sub'));
  });
  it('못 읽은 것은 없는 것과 다르게 말하고 다시 읽을 수 있다', async () => {
    const again = vi.fn();
    answers = {};
    useFrameStore.setState({ day: { value: null, project: null, waiting: false, failed: true, again } });
    await show();
    expect(text('.today-blank h1')).toBe(say('ui:unread.head'));
    click(q('.today-blank button'));
    expect(again).toHaveBeenCalled();
  });
});

describe('한도 한 줄', () => {
  const place = { current: null };
  it('왼쪽 위의 이름이 비킬 만큼 제 너비를 그림의 칸에 적고, 줄이 사라지면 지운다', async () => {
    const wide = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(298);
    const limits = { week: { pct: 62, resetsAt: NOW + 3 * 86_400_000 }, five: null, observedAt: NOW } as never;
    await act(async () => { root.render(<MemoryRouter><LimitLine place={place} limits={limits} now={NOW} /></MemoryRouter>); });
    const written = (): string => box.style.getPropertyValue('--limits-w');
    if (!box.querySelector('.today-limits')) act(() => togglePanel('today', TODAY_PANELS.limit));
    expect(written()).toBe('298px');
    await act(async () => { root.render(<MemoryRouter><LimitLine place={place} limits={null} now={NOW} /></MemoryRouter>); });
    expect(written()).toBe('');
    wide.mockRestore();
  });
  it('한도 패널을 켜고 끄는 동안 화면이 그대로 산다', async () => {
    const limits = { week: { pct: 62, resetsAt: NOW + 3 * 86_400_000 }, five: null, observedAt: NOW } as never;
    await act(async () => { root.render(<MemoryRouter><LimitLine place={place} limits={limits} now={NOW} /></MemoryRouter>); });
    const shown = () => box.querySelectorAll('.today-limits').length;
    const seen = [shown()];
    for (let i = 0; i < 2; i++) { act(() => togglePanel('today', TODAY_PANELS.limit)); seen.push(shown()); }
    expect(seen).toEqual(seen[0] ? [1, 0, 1] : [0, 1, 0]);
  });
  it('오래된 값이면 올렸을 때 언제 본 값인지와 다시 차는 때가 나온다', async () => {
    const limits = (observedAt: number) => ({ week: { pct: 62, resetsAt: NOW + 3 * 86_400_000 }, five: null, observedAt }) as never;
    const tip = async (observedAt: number) => {
      await act(async () => { root.render(<MemoryRouter><LimitLine place={place} limits={limits(observedAt)} now={NOW} /></MemoryRouter>); });
      if (!box.querySelector('.today-limits')) act(() => togglePanel('today', TODAY_PANELS.limit));
      return box.querySelector<HTMLElement>('.today-limits')!.dataset.tip!;
    };
    const foot = (seen: number | null) => `${say('ui:menubar.week')}: ${limitFoot(say, { used: 62, reset: weekReset(NOW + 3 * 86_400_000), seen }, NOW)}`;
    expect(await tip(NOW)).toBe(foot(null));
    expect(await tip(NOW - 20 * 60_000)).toBe(foot(NOW - 20 * 60_000));
  });
});
