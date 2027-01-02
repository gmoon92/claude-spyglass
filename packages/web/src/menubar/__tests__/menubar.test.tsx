/** menubar.test.tsx — 메뉴 막대의 작은 창: 차례, 있을 때만 있는 것, 가리기, 누르면 가는 곳. 값은 모두 지어냈다. */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DayHours, NowResponse, NowWaiting } from '@spyglass/types';
import { i18next } from '../../lib/i18n';
import { setPrivacyMask } from '../../lib/privacy-mask';
import { msg } from '../../test-support/locales';
import { addPlainTheme } from '../../test-support/plain-theme';
import { useThemeStore } from '../../themes/theme-store';
import type { PictureOptions, ThemePictures } from '../../themes/types';
import { MenuBar } from '../MenuBar';

const NOW = Date.UTC(2027, 0, 1, 12); // 금요일. 시험은 UTC 로 돈다
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const place = { sessionId: 's1', name: '검색 화면 정리하기', project: 'shop', projectAliasNo: 1 };
const ask: NowWaiting = {
  ...place, key: 'permission:s1', at: NOW - 9 * MINUTE, kind: 'permission', turnId: 't1', folder: 'shop-web', ask: null, tool: 'Bash',
  text: 'deploy --password [hidden]', cause: null, tries: [], questions: [], count: 1,
};
const stuck: NowWaiting = { ...ask, key: 'stuck:s2', sessionId: 's2', name: '4분기 보고서 만들기', kind: 'stuck', tool: 'Read', text: null, count: 3 };
const running = (n: number) => Array.from({ length: n }, (_, i) => ({ ...place, sessionId: `r${i}`, name: `도는 대화 ${i}`, at: NOW, doing: `고치는 중 ${i}` }));
const day: DayHours = {
  range: 'day', used: { from: NOW, asks: 0, tokens: { input: 0, cache_write: 0, cache_read: 0, output: 0 } }, from: NOW - 24 * HOUR, to: NOW, hours: [{ hour_ts: NOW - HOUR, s1: 20, rest: 1 }], talks: ['s1'], names: { s1: '검색 화면 정리하기' },
  projects: { s1: 'shop' }, alias_no: { s1: 1 }, project_alias_no: { s1: 1 }, scale: { max: 30, ticks: [10, 20] }, typical: null, marks: [],
};
const item = (id: string, detail: object, level = 'ok', reason = 'ok') => ({ id, level, reason, fix: null, detail });
const hooks = (level?: string, reason?: string) => item('hooks', { lastEventAt: NOW - 40 * MINUTE }, level, reason);
const proxy = item('proxy', { lastRequestAt: NOW });
const limits = item('limits', {
  observed_at: NOW, seven_day: { used_percentage: 34, resets_at: NOW + 84 * HOUR, status: null }, five_hour: { used_percentage: 12, resets_at: NOW + 2 * HOUR, status: null },
});

let answers: Record<string, unknown>;
const now = (over: Partial<NowResponse>) => { answers['/api/now'] = { asOf: NOW, waiting: [], running: [], settling: [], finished: { rows: [], more: 0, workers: 0 }, ...over }; };
const status = (...items: object[]) => { answers['/api/status'] = { overall: 'ok', checkedAt: NOW, items }; };
const bridge = { resize: vi.fn(), act: vi.fn() };
const talkApp = { find: vi.fn(async (): Promise<string | null> => null), open: vi.fn(async () => true) };
let root: Root;
let host: HTMLElement;

const say = (key: string, vars: Record<string, unknown> = {}): string => (msg('ko', key) ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  addPlainTheme();
  await i18next.changeLanguage('ko');
});
beforeEach(() => {
  (globalThis as unknown as { __setTestT: (t: typeof say) => void }).__setTestT(say);
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('electronAPI', { menuBar: bridge, talkApp });
  answers = { '/api/picture/day?range=day': day, '/api/usage/today': { weight: 63_000_000, tokens: 1, typical_weight: 1, ratio: 1.63, days_of_history: 9 } };
  now({});
  status(hooks(), proxy, limits);
  vi.stubGlobal('fetch', vi.fn(async (path: string) => Response.json({ success: true, data: answers[path.split('?ids=')[0]!] })));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const show = async (): Promise<string> => {
  await act(async () => { root.render(<MenuBar />); });
  await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  return host.textContent!;
};
const press = (name: string): void => {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(name));
  if (!button) throw new Error(`없는 단추: ${name}`);
  act(() => button.click());
};

it('평소 — 몇 배, 한도 둘, 도는 대화 셋까지. 볼 것이 없으면 그 자리도 없다', async () => {
  now({ running: running(5) });
  const text = await show();
  const order = ['평소의 1.6배', '사용량 6,300만', '주간 한도 34%', '화요일 00:00 초기화', '5시간 한도 12%', '14:00 초기화', '도는 대화 0', '도는 대화 2', '2개 더', '열기', '설정', '종료'];
  const places = order.map((word) => text.indexOf(word));
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(places).not.toContain(-1);
  expect(text).not.toMatch(/도는 대화 3|멈췄습니다|분째/);
  expect(host.querySelector('.menubar-day p b')!.textContent).toBe('6,300만');
});

it('앞 글이 같은 대화가 둘이면 그 줄에만 시작한 때가 붙는다', async () => {
  const same = '회의록을 읽고 할 일을 표로 정리해 주세요. 끝나면 알려 주세요';
  now({ running: running(3).map((r, i) => (i < 2 ? { ...r, name: same } : r)) });
  answers['/api/sessions/active'] = [0, 1, 2].map((i) => ({ id: `r${i}`, project_name: 'shop', project_alias_no: 1, started_at: NOW - (i + 1) * 20 * MINUTE }));
  await show();
  const rows = (): (string | undefined)[] => [...host.querySelectorAll('.menubar-name')].map((b) => b.querySelector('small')?.textContent ?? undefined);
  expect(rows()).toEqual(['11:40 시작', '11:20 시작', undefined]);
});

it('한 번도 연결되지 않은 날 — 쓴 양 0 을 적지 않는다', async () => {
  answers['/api/usage/today'] = { weight: 0, tokens: 0, typical_weight: null, ratio: null, days_of_history: 0 };
  status(item('hooks', { lastEventAt: null }, 'error', 'not-registered'), item('proxy', { lastRequestAt: null }));
  expect(await show()).toContain('아직 기록이 연결되지 않았습니다');
  expect(host.querySelector('.menubar-day p')).toBeNull();
});

it('물음 — 맨 위에 전문과 어느 창에서 답하는지. 서버가 가린 글을 다시 가리지 않는다', async () => {
  now({ waiting: [ask, { ...ask, key: 'question:s3', sessionId: 's3', kind: 'question' }] });
  const text = await show();
  for (const word of ['검색 화면 정리하기', '9분째', '명령을 실행해도 되는지', 'deploy --password [hidden]', 'shop-web 폴더를 연 창에서', '입력 필요 1개 더']) expect(text).toContain(word);
  expect(text.indexOf('9분째')).toBeLessThan(text.indexOf('평소의'));
  press('대화 보기');
  expect(bridge.act).toHaveBeenLastCalledWith('open', '/sessions/s1');
});

it('도는 앱을 알면 그 앱을 연다', async () => {
  talkApp.find.mockResolvedValueOnce('Orca');
  now({ waiting: [{ ...ask, key: 'permission:s9', sessionId: 's9' }] });
  await show();
  press('Orca 열기');
  expect(talkApp.open).toHaveBeenCalledWith({ id: 's9', folder: 'shop-web' });
});

it('거듭 막힌 대화는 도는 대화의 맨 앞에서 까닭을 말한다', async () => {
  now({ waiting: [stuck], running: [{ ...place, sessionId: 's2', at: NOW, doing: '일' }, ...running(1)] });
  const text = await show();
  expect(text).toContain('파일 읽기 오류, 연속 3회');
  expect(text.indexOf('연속 3회')).toBeLessThan(text.indexOf('도는 대화 0'));
  expect(host.querySelectorAll('.menubar-talks button')).toHaveLength(2);
  press('연속 3회');
  expect(bridge.act).toHaveBeenLastCalledWith('open', '/sessions/s2?turn=t1');
});

/** 열린 대화와 그 컨텍스트. 비율은 서버가 주는 꼴(0~1) 그대로다. */
const contexts = (talks: Record<string, [pct: number, stage: 'warn' | 'critical' | null]>): void => {
  answers['/api/sessions/active'] = Object.keys(talks).map((id) => ({ id, project_name: 'shop', project_alias_no: 1 }));
  answers['/api/sessions/context'] = Object.fromEntries(Object.entries(talks).map(([id, [latest_pct, stage]]) => [id, { latest_pct, stage, awaiting_post_compact: false }]));
};

it('컨텍스트가 거의 찬 대화는 오류가 이어진 대화 다음, 많이 찬 것부터. 한 대화는 한 줄이고 누르면 그 대화', async () => {
  now({ waiting: [stuck], running: running(2) });
  contexts({ s1: [0.86, 'critical'], s2: [0.99, 'critical'], r1: [0.934, 'critical'], r0: [0.72, 'warn'] });
  await show();
  const rows = [...host.querySelectorAll('.menubar-talks button')].map((b) => b.textContent);
  expect(rows).toEqual(['4분기 보고서 만들기파일 읽기 오류, 연속 3회', '도는 대화 1컨텍스트 93% 사용', '검색 화면 정리하기컨텍스트 86% 사용', '1개 더']);
  press('93%');
  expect(bridge.act).toHaveBeenLastCalledWith('open', '/sessions/r1');
});

it('모델의 한도로 나눈 몫이면 그 한도를 함께 적는다', async () => {
  contexts({ s7: [0.9, 'critical'] });
  Object.assign((answers['/api/sessions/context'] as Record<string, object>).s7, { basis: { max: 1_000_000, why: 'model' } });
  expect(await show()).toContain('shop모델 한도 100만 중 90%');
});

it('컨텍스트가 거의 찬 대화의 이름을 모르면 프로젝트 이름, 가리면 둘 다 보이지 않는다', async () => {
  contexts({ s7: [0.9, 'critical'], s1: [0.88, 'critical'] });
  expect(await show()).toContain('shop컨텍스트 90% 사용');
  await act(async () => setPrivacyMask(true));
  expect(host.textContent).toContain('컨텍스트 90% 사용');
  expect(host.textContent).not.toMatch(/shop|검색 화면/);
});

it('기록이 멈추면 맨 위에 언제부터인지, 누르면 고치는 곳', async () => {
  status(hooks('error', 'not-receiving'), proxy);
  (answers['/api/usage/today'] as { weight: number }).weight = 27_616_000;
  expect(await show()).toMatch(/^11:20부터 기록이 멈췄습니다/);
  // 멈춘 때까지의 양을 평소와 견주지 않는다
  expect(host.textContent).toContain('2,762만11:20까지 사용량');
  expect(host.textContent).not.toContain('평소의');
  press('고치기');
  expect(bridge.act).toHaveBeenLastCalledWith('open', '/settings#hooks');
});

it('처음 깐 날 — 빈 그림 위에서 첫 부탁을 기다린다', async () => {
  answers['/api/picture/day?range=day'] = { ...day, hours: [], talks: [] };
  status(item('hooks', { lastEventAt: null }), item('proxy', { lastRequestAt: null }));
  const text = await show();
  expect(text).toContain('첫 요청을 기다리고 있습니다');
  expect(text).not.toMatch(/사용량|한도/);
});

it('기록을 못 읽었으면 첫 부탁을 기다린다고 하지 않는다', async () => {
  status(item('hooks', { lastEventAt: null }, 'error', 'not-registered'), item('proxy', { lastRequestAt: null }));
  (answers['/api/status'] as { recordsUnread?: boolean }).recordsUnread = true;
  answers['/api/picture/day?range=day'] = { ...day, hours: [], talks: [] };
  expect(await show()).not.toMatch(/첫 부탁을 기다립니다|이어지지 않았습니다/);
});

it('가리면 이름, 물음, 하는 일, 폴더가 보이지 않는다', async () => {
  setPrivacyMask(true);
  now({ waiting: [ask], running: running(1) });
  expect(await show()).not.toMatch(/검색 화면|deploy|shop|고치는 중|도는 대화 0/);
});

it('앱에 높이를 알리고 Esc, ⌘O, ⌘Q 를 넘긴다', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(420);
  await show();
  expect(bridge.resize).toHaveBeenCalledWith(420);
  for (const init of [{ key: 'Escape' }, { key: 'o', metaKey: true }, { key: 'q', metaKey: true }]) act(() => { document.dispatchEvent(new KeyboardEvent('keydown', init)); });
  expect(bridge.act.mock.calls.map(([name]) => name)).toEqual(['close', 'open', 'quit']);
  vi.restoreAllMocks();
});

it.each([['평소', []], ['물음이 서서 낮아졌을 때', [ask]]])('풍경은 오른쪽 끝에 서는 해와 달, 지금의 산이 잘리지 않게 그 옆을 비운다: %s', async (_when, waiting) => {
  const given: PictureOptions[] = [];
  const pictures = { day: (_: HTMLElement, __: unknown, o: PictureOptions) => { given.push(o); return { update() {}, set() {}, hit: () => null, destroy() {} }; } } as unknown as ThemePictures;
  const sizes = [vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(380), vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(168)];
  const was = useThemeStore.getState().shown;
  useThemeStore.setState({ shown: { name: 'landscape', pictures } });
  now({ waiting });
  await show();
  expect(given.at(-1)?.inset?.right).toBeGreaterThanOrEqual(40);
  act(() => root.render(null));
  act(() => useThemeStore.setState({ shown: was }));
  sizes.forEach((size) => size.mockRestore());
});
