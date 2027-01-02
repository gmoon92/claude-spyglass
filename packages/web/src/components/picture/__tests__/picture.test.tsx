/**
 * picture.test.tsx — 테마를 갈아 끼우는 틀과 그림 칸. 값은 모두 지어냈고 그림은 test-support/plain-theme 가 그린다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, Suspense, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AgainRow, DayDays, DayHours, TalkCell, TalkShape } from '@spyglass/types';
import { i18next } from '../../../lib/i18n';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { addPlainTheme } from '../../../test-support/plain-theme';
import { folders } from '../../../themes/folders';
import { chooseTheme, themeNames, useThemeStore } from '../../../themes/theme-store';
import { ThemePicker } from '../../../themes/ThemePicker';
import type { PictureOptions } from '../../../themes/types';
import type { PictureItem } from '../items';
import { Picture } from '../Picture';
import { momentName, pictureText, quoted, spanName, usedName } from '../words';
import { themeValues, type PictureData } from '../values';

const HOUR = 3_600_000;
const NOON = Date.UTC(2027, 0, 1, 12); // 시험은 UTC 로 돈다
const used = { from: NOON, asks: 0, tokens: { input: 0, cache_write: 0, cache_read: 0, output: 0 } };
const hours: DayHours = {
  range: 'day', used, from: NOON - 24 * HOUR, to: NOON,
  hours: [{ hour_ts: NOON - 3 * HOUR, a: 30, rest: 10 }, { hour_ts: NOON - HOUR, a: 20, b: 60, rest: 0 }, { hour_ts: NOON, b: 5, rest: 5 }],
  talks: ['a', 'b'], names: { a: '쇼핑몰 만들기', b: null }, projects: { a: 'shop', b: null }, alias_no: { a: 3, b: null }, project_alias_no: { a: 1, b: null },
  scale: { max: 80, ticks: [25, 50] }, typical: null,
  marks: [{ kind: 'running', at: NOON, talkId: 'b', text: '파일을 고치는 중' }, { kind: 'waiting', at: NOON - HOUR, talkId: 'a', text: '명령을 실행해도 되나' }],
};
const week: DayDays = {
  range: 'week', used, talks: ['a'], names: { a: '쇼핑몰 만들기' }, projects: { a: 'shop' }, alias_no: { a: 3 }, project_alias_no: { a: 1 }, scale: { max: 90, ticks: [25, 50] }, typical: 40, marks: [],
  days: [0, 90, 40].map((weight, i) => ({ day_start: NOON - 12 * HOUR - (2 - i) * 24 * HOUR, weight, rest: weight / 2, sessions: 1, ...(weight && { a: weight / 2 }) })),
};
const cell = (i: number, more: Partial<TalkCell> = {}): TalkCell => ({
  at: NOON - (9 - i) * HOUR, turnId: `t-${i}`, turns: 1, human: 1, weight: 10 + i, model: null, peak: null, window_max: null, window_why: null, tools: {}, edits: 0, failed: 0, compacted: 0, rest_before_min: 0, ...more,
});
const talk: TalkShape = { talkId: 'a', live: false, cells: [cell(0), cell(1), cell(2)], tail: [], one: null, scale: { max: 12, ticks: [5, 10] }, typical: null, marks: [], compactions: [] } as TalkShape;
const mini = { id: 'a', mini: { scale: null, cells: [{ at: NOON - HOUR, calls: 2, weight: 10 }, { at: NOON, calls: 1, weight: 11 }], tools: { Read: 2, Edit: 1 }, edits: 1, failed: 0 }, most: 42 };
const path = {
  id: 'p', kind: 'stuck', hits: Array.from({ length: 30 }, (_, i) => (i % 7 === 0 ? 2 : 0)), door: 24, goal: 42, ahead: 14, top: 2, stopped: false, name: '가려야 할 오류 글',
} as Partial<AgainRow> as AgainRow;

/** 맥의 설정. 바꾸면 따르는 것들에게 알린다. */
const mac = { dark: false, calm: false, tell: new Set<() => void>() };
const change = (next: Partial<typeof mac>) => act(() => { Object.assign(mac, next); mac.tell.forEach((tell) => tell()); });
let hidden = false;
let root: Root;
let host: HTMLElement;

const product = { ...folders };
beforeEach(async () => {
  // 처음 읽는 데 걸리는 시간을 시험이 기다리지 않게 미리 읽어 둔다.
  await Promise.all([import('../../../test-support/plain-theme/pictures.js'), import('../../../test-support/plain-theme/tokens.css')]);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(mac, { dark: false, calm: false });
  hidden = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return query.includes('dark') ? mac.dark : query.includes('motion') && mac.calm; },
    addEventListener: (_: string, tell: () => void) => mac.tell.add(tell), removeEventListener: (_: string, tell: () => void) => mac.tell.delete(tell),
  }));
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(440);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
  // 제품의 테마는 빼고 본다. 목록이 늘어도 시험이 그대로다.
  for (const key of ['pictures', 'tokens'] as const) folders[key] = {};
  addPlainTheme('plain');
  addPlainTheme('other');
  localStorage.setItem('spyglass:theme', 'plain');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Object.assign(folders, product);
  useThemeStore.setState({ chosen: null, shown: null });
  localStorage.clear();
  act(() => setPrivacyMask(false));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
const show = (node: ReactElement) => act(async () => { root.render(node); await wait(20); });
const choose = (name: string) => act(async () => { chooseTheme(name); await wait(20); });
const picture = () => host.querySelector<HTMLElement>('.picture')!;
const drawn = () => host.querySelector<HTMLElement>('.picture-stage > div')!;
const boxes = () => [...drawn().querySelectorAll<HTMLElement>('i')];
const picked = () => [...new Set(boxes().filter((b) => 'picked' in b.dataset).map((b) => b.dataset.hit))];
const key = (name: string) => act(() => { picture().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })); });
const click = (x: number, y: number) => act(() => { picture().dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true })); });
/** 움직이는 그림은 투명도가 계속 바뀐다. */
const moves = async (el: HTMLElement) => { const was = el.style.opacity; await act(() => wait(60)); return el.style.opacity !== was; };

const ALL: { [K in keyof PictureData]: PictureData[K] } = { day: hours, talk, talkMini: mini, path };

describe('네 그림', () => {
  it.each(Object.keys(ALL) as (keyof PictureData)[])('%s 가 선다', async (kind) => {
    await show(<Picture kind={kind} data={ALL[kind]} label="한 문장" />);
    expect(boxes().length).toBeGreaterThan(0);
    expect(picture().getAttribute('aria-label')).toBe('한 문장');
    expect(picture().dataset).toMatchObject({ theme: 'plain', mode: 'light' });
  });
  it('아직 못 읽었으면 빈 칸이고, 값이 오면 선다', async () => {
    await show(<Picture kind="day" data={null} label="" />);
    expect(drawn()).toBeNull();
    await show(<Picture kind="day" data={hours} label="" />);
    expect(boxes().length).toBeGreaterThan(0);
  });
  it('하루 그림은 아주 작은 크기로 재어진 동안 앞의 크기를 지키고, 커지면 따른다. 작은 그림은 작아도 선다', async () => {
    let tell = () => {};
    vi.stubGlobal('ResizeObserver', class { constructor(again: () => void) { tell = again; } observe() {} disconnect() {} });
    const high = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(30);
    const size = (height: number) => act(() => { high.mockReturnValue(height); tell(); });
    const tall = () => boxes()[0].style.height;
    await show(<Picture kind="day" data={hours} label="" />);
    expect(drawn()).toBeNull();
    size(200);
    expect(tall()).toBe('200px');
    size(30);
    expect(tall()).toBe('200px');
    size(300);
    expect(tall()).toBe('300px');
    high.mockReturnValue(30);
    await show(<Picture key="mini" kind="talkMini" data={mini} label="" />);
    expect(boxes().length).toBeGreaterThan(0);
  });
  it('값이 바뀌면 있던 그림에 알린다', async () => {
    await show(<Picture kind="talk" data={talk} label="" />);
    const was = drawn();
    await show(<Picture kind="talk" data={{ ...talk, cells: [...talk.cells, cell(3)] }} label="" />);
    expect(drawn()).toBe(was);
    expect(boxes().some((b) => b.dataset.hit === 'turn t-3')).toBe(true);
  });
});

describe('거르기', () => {
  const dull = () => new Set(boxes().filter((b) => b.dataset.dull !== undefined).map((b) => b.dataset.hit));
  const sifted = (lit: readonly string[] | null) => <Picture kind="talk" data={talk} label="" lit={lit} />;
  it('남은 요청은 처음부터, 그리고 바뀔 때마다 있던 그림에 간다. 테마를 바꿔도 남는다', async () => {
    await show(sifted(['t-1']));
    expect(dull()).toEqual(new Set(['turn t-0', 'turn t-2']));
    const was = drawn();
    await show(sifted([]));
    expect([dull().size, drawn()]).toEqual([3, was]);
    await show(sifted(null));
    expect(dull().size).toBe(0);
    await show(sifted(['t-0']));
    await act(async () => { await chooseTheme('other'); });
    expect(dull()).toEqual(new Set(['turn t-1', 'turn t-2']));
  });
});

describe('고르기', () => {
  it.each([['day', hours], ['day', week], ['talk', talk], ['path', path]] as const)('%s: 키보드로 고른 것과 마우스로 고른 것이 같은 기록을 준다', async (kind, data) => {
    const opened: PictureItem[] = [];
    await show(<Picture kind={kind} data={data as never} label="" onOpen={(item) => opened.push(item)} />);
    const nameOf = (item: PictureItem) => `${item.kind} ${item.id}`;
    const byKey: PictureItem[] = [];
    for (;;) {
      key('ArrowRight');
      key('Enter');
      const item = opened.pop()!;
      if (byKey.length && nameOf(item) === nameOf(byKey.at(-1)!)) break; // 끝에서는 더 가지 않는다
      byKey.push(item);
    }
    // 빈 곳(hour)은 그 시각에 쓴 것 모두(rest)와 같은 것이다.
    const spots = boxes().filter((b) => b.dataset.hit && b.dataset.hit !== 'day 2026-12-30'); // 안 쓴 날은 고를 것이 아니다
    const hitOf = (b: HTMLElement) => b.dataset.hit!.replace('hour', 'rest');
    expect(byKey.map(nameOf).sort()).toEqual([...new Set(spots.map(hitOf))].sort());
    for (const item of byKey) {
      const box = spots.findLast((b) => hitOf(b) === nameOf(item) && (item.kind !== 'talk' || Number(b.dataset.at) === item.at))!;
      const empty = box.dataset.hit!.startsWith('hour');
      // 빈 곳에는 표시가 얹힌다. 표시가 없는 쪽에서 누른다.
      click(parseFloat(box.style.left) + (empty ? 66 : 6), empty ? 8 : parseFloat(box.style.top) + 1);
      expect(opened.pop()).toEqual(item);
    }
    const times = byKey.map((i) => i.at);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
  it('시각마다 대화, 그 시각에 쓴 것 모두의 차례로 고른다. 대화는 가장 많이 쓴 시각에 한 번 나온다', async () => {
    const onOpen = vi.fn();
    await show(<Picture kind="day" data={hours} label="" onOpen={onOpen} />);
    for (const _ of [1, 2, 3, 4]) { key('ArrowRight'); key('Enter'); }
    expect(onOpen.mock.calls.map(([item]) => [item.kind, item.value, item.share ?? item.others, item.at])).toEqual([
      ['talk', 30, 38, NOON - 3 * HOUR], ['rest', 40, 10, NOON - 3 * HOUR], ['talk', 60, 50, NOON - HOUR], ['rest', 80, 0, NOON - HOUR],
    ]);
  });
  it('대화를 누르면 누른 시각과 그 시각에 쓴 양을 준다', async () => {
    const opened: PictureItem[] = [];
    await show(<Picture kind="day" data={hours} label="" onOpen={(item) => opened.push(item)} />);
    for (const box of boxes().filter((b) => b.dataset.hit === 'talk a')) click(parseFloat(box.style.left) + 6, parseFloat(box.style.top) + 1);
    expect(opened.map((i) => [i.at, i.value, i.share])).toEqual([[NOON - 3 * HOUR, 30, 38], [NOON - HOUR, 20, 38]]);
    key('Enter');
    expect(opened[2]).toEqual(opened[1]);
  });
  it('한 주와 30일에서는 날만 고른다. 표에는 평소의 몇 배인지, 대화를 골랐으면 그 대화가 쓴 양을 적는다', async () => {
    const note = () => host.querySelector('.picture-note')!.textContent;
    await show(<Picture kind="day" data={week} label="" />);
    expect(boxes().some((b) => /talk|rest/.test(b.dataset.hit ?? ''))).toBe(false);
    key('Home');
    expect(note()).toContain('90 · ui:picture.ratio');
    await show(<Picture kind="day" data={week} label="" pick={{ kind: 'talk', id: 'a' }} />);
    const day = boxes().findLast((b) => b.dataset.hit === 'day 2026-12-31')!;
    act(() => { picture().dispatchEvent(new MouseEvent('pointermove', { clientX: parseFloat(day.style.left) + 6, clientY: parseFloat(day.style.top) + 1, bubbles: true })); });
    expect(note()).toContain('90 · ui:picture.mine');
  });
  it('고른 것을 그림과 표가 함께 보이고, Esc 는 고른 것을 먼저 놓는다', async () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    await show(<Picture kind="talk" data={talk} label="" />);
    key('End');
    expect(picked()).toEqual(['turn t-2']);
    expect(host.querySelector<HTMLElement>('.picture-note')!.hidden).toBe(false);
    key('Escape');
    expect(picked()).toEqual([]);
    expect(host.querySelector<HTMLElement>('.picture-note')!.hidden).toBe(true);
    expect(outer).not.toHaveBeenCalled();
    key('Escape');
    expect(outer).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', outer);
  });
  it('밖에서 고른 것을 따른다', async () => {
    await show(<Picture kind="talk" data={talk} label="" pick={{ kind: 'turn', id: 't-1' }} />);
    expect(picked()).toEqual(['turn t-1']);
    await show(<Picture kind="talk" data={talk} label="" pick={null} />);
    expect(picked()).toEqual([]);
  });
});

it('창 전체에 깔면 값과 누를 곳은 덮이지 않은 안쪽에만 있고, 메뉴가 열려도 있던 그림이다', async () => {
  const onOpen = vi.fn();
  await show(<Picture kind="talk" data={talk} label="" onOpen={onOpen} />);
  const was = drawn();
  await show(<Picture kind="talk" data={talk} label="" onOpen={onOpen} inset={{ left: 200, top: 40 }} />);
  expect(drawn()).toBe(was);
  expect(Math.min(...boxes().map((b) => parseFloat(b.style.left)))).toBe(200);
  expect(Math.min(...boxes().map((b) => parseFloat(b.style.top)))).toBe(40);
  click(100, 190);
  expect(onOpen).not.toHaveBeenCalled();
  click(210, 190);
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ kind: 'turn', id: 't-0' }));
  key('End');
  expect(parseFloat(host.querySelector<HTMLElement>('.picture-note')!.style.left)).toBeGreaterThan(200);
});

it('테마의 그림이 찾는 말은 모두 준다. 빠지면 어느 언어에서나 그림 안의 한국어가 나온다', () => {
  // usedPast 는 지난 시점을 볼 때의 말이다. 앱은 지난 시점을 그리지 않는다.
  const given = new Set([...Object.keys(pictureText((key) => key, 7)), 'usedPast']);
  const asked = Object.values(import.meta.glob<string>('../../../themes/*/pictures.js', { query: '?raw', import: 'default', eager: true }))
    .map((code) => [/(?:\b[Tf]|\.text)\??\.(\w+)(?:\([^|?]*\))? *(?:\|\||\?\?) *['"`[]/g, ...(/\bT = o\.text\b/.test(code) ? [/\bT\??\.(\w+)/g] : [])].flatMap((used) => [...code.matchAll(used)].map((m) => m[1])));
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((words) => words.length === 0)).toEqual([]);
  expect([...new Set(asked.flat())].filter((word) => !given.has(word))).toEqual([]);
});

it('테마에 준다: 고른 언어의 글, 그림에 없는 대화도 고른 것으로, 덮인 너비는 깔 때만', async () => {
  const given: Partial<PictureOptions>[] = [];
  await show(<Picture kind="day" data={hours} label="" />);
  const { name, pictures } = useThemeStore.getState().shown!;
  const spy = { ...pictures, day: ((el, values, options) => {
    given.push(options);
    const handle = pictures.day(el, values, options);
    return { ...handle, set: (next) => { given.push(next); handle.set(next); } };
  }) as typeof pictures.day };
  await act(async () => useThemeStore.setState({ shown: { name, pictures: spy } }));
  expect(given[0]).toMatchObject({ inset: undefined, pick: null, text: { now: 'ui:picture.now', yesterday: 'ui:picture.yesterday' } });
  expect([0, 6, 12].map((h) => given[0].text!.hour(NOON + (h - 12) * HOUR))).toEqual(['ui:picture.midnight', expect.stringContaining('6'), 'ui:picture.noon']);
  await show(<Picture kind="day" data={hours} label="" pick={{ kind: 'talk', id: 'rest' }} inset={{ left: 200, text: 340 }} />);
  expect(given.at(-1)).toMatchObject({ pick: { kind: 'talk', id: 'rest' } });
  expect(given.find((g) => g.inset)!.inset).toEqual({ top: 0, right: 0, bottom: 0, left: 200, text: 340 });
  await show(<Picture kind="day" data={hours} label="" pick={{ kind: 'day', id: '없는 날' }} inset={{ left: 200, text: 340 }} />);
  expect(given.at(-1)).toEqual({ pick: null });
  const over = { left: 300, top: 90, right: 620, bottom: 180 };
  await show(<Picture kind="day" data={hours} label="" pick={{ kind: 'day', id: '없는 날' }} inset={{ left: 200, text: 340, over }} />);
  expect(given.findLast((g) => g.inset)!.inset).toMatchObject({ left: 200, over });
  // 값이 같으면 테마는 눈금의 글만 바뀐 것을 모른다. 그래서 새로 세운다.
  const before = given.length;
  const was = i18next.language;
  vi.spyOn(i18next, 'getFixedT').mockImplementation(() => ((key: string) => `새 ${key}`) as never);
  await act(async () => { await i18next.changeLanguage(was === 'ko' ? 'en' : 'ko'); });
  expect(given.slice(before).some((g) => g.width && g.text?.now === '새 ui:picture.now')).toBe(true);
  vi.mocked(i18next.getFixedT).mockRestore();
  await act(async () => { await i18next.changeLanguage(was); });
});

it.each([['ko', 32_400_000, '3,240만'], ['ko', 123_000_000, '1.2억'], ['ko', 15_000, '1.5만'], ['en', 32_400_000, '32M'], ['en', 1_230_000_000, '1.2B']])('쓴 양을 짧게 적는다: %s %i', (lang, value, wanted) => {
  vi.spyOn(i18next, 'language', 'get').mockReturnValue(lang);
  expect(usedName(value)).toBe(wanted);
});

it.each([['ko', '「표부터」'], ['ja', '「표부터」'], ['en', '“표부터”'], ['zh', '“표부터”']])('내가 한 말의 따옴표는 언어를 따른다: %s', (lang, wanted) => {
  vi.spyOn(i18next, 'language', 'get').mockReturnValue(lang);
  expect(quoted('표부터')).toBe(wanted);
});

it.each([['en', 'a – b', '1:05 PM'], ['ko', 'a~b', '13:05']])('기간은 영어만 줄표로 잇고, 둘이 같으면 하나다. 시각도 영어만 오전과 오후다: %s', (lang, span, clock) => {
  vi.spyOn(i18next, 'language', 'get').mockReturnValue(lang);
  expect([spanName('a', 'b'), spanName('a', 'a')]).toEqual([span, 'a']);
  expect(momentName(new Date(2026, 11, 20, 13, 5).getTime())).toContain(clock);
});

describe('테마 바꾸기', () => {
  it('바꾸면 앞 그림의 움직임이 멈추고 새 그림이 서며, 고른 것은 그대로다', async () => {
    await show(<Picture kind="day" data={hours} label="" />);
    key('Home');
    const [before, was] = [drawn(), picked()];
    expect(was).toHaveLength(1);
    expect(await moves(before)).toBe(true);
    await choose('other');
    expect(picture().dataset.theme).toBe('other');
    expect(before.isConnected).toBe(false);
    expect(await moves(before)).toBe(false);
    expect(await moves(drawn())).toBe(true);
    expect(picked()).toEqual(was);
  });
  it('고른 것을 기억하고, 다른 창에서 고른 것을 따라간다', async () => {
    await show(<><ThemePicker /><Picture kind="day" data={hours} label="" /></>);
    const cards = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-pick-theme]')];
    expect(cards().map((e) => e.dataset.pickTheme)).toEqual(themeNames());
    await choose('other');
    expect(localStorage.getItem('spyglass:theme')).toBe('other');
    expect(cards().filter((e) => e.getAttribute('aria-pressed') === 'true').map((e) => e.dataset.pickTheme)).toEqual(['other']);
    localStorage.setItem('spyglass:theme', 'plain');
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: 'spyglass:theme' })); await wait(20); });
    expect(picture().dataset.theme).toBe('plain');
  });
  it('못 읽는 테마를 고르면 앞의 그림이 그대로다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    folders.pictures['./other/pictures.js'] = () => Promise.reject(new Error('끊김'));
    await show(<Picture kind="day" data={hours} label="" />);
    await choose('other');
    expect(picture().dataset.theme).toBe('plain');
    expect(boxes().length).toBeGreaterThan(0);
  });
  it('테마와 밝기는 창 전체가 한 번에 물든다. 처음 것과 「동작 줄이기」는 바로 바뀐다', async () => {
    const tints: string[] = [];
    Object.assign(document, { startViewTransition: (change: () => void) => { change(); tints.push(`${picture().dataset.theme} ${picture().dataset.mode}`); return { ready: Promise.resolve() }; } });
    try {
      await show(<><ThemePicker /><Picture kind="day" data={hours} label="" /></>);
      expect(tints).toEqual([]);
      await choose('other');
      change({ dark: true });
      expect(tints).toEqual(['other light', 'other dark']);
      change({ calm: true, dark: false });
      await choose('plain');
      expect([tints.length, picture().dataset.theme, picture().dataset.mode]).toEqual([2, 'plain', 'light']);
    } finally { Reflect.deleteProperty(document, 'startViewTransition'); }
  });
  it('시험용 테마는 제품의 목록에 없다', async () => {
    vi.resetModules();
    const fresh = await import('../../../themes/folders');
    expect(Object.keys(fresh.folders.pictures).filter((file) => file.includes('plain'))).toEqual([]);
  });
});

it.each([[true, false], [false, true]])('대화가 살아 있을 때만 그림의 끝이 지금이다: %s', (live, ended) => {
  expect(themeValues('talk', { ...talk, live }, { word: { turn: '', turns: '' } } as never)!.ended).toBe(ended);
});

describe('테마가 오류를 내면', () => {
  const broken = (when: 'draw' | 'update' | 'set') => {
    folders.pictures['./plain/pictures.js'] = async () => {
      await import('../../../test-support/plain-theme/pictures.js');
      const { talk: real, ...rest } = window.SpyTheme!.plain;
      const fail = () => { throw new Error('망가진 그림'); };
      window.SpyTheme!.plain = { ...rest, talk: (...args) => (when === 'draw' ? fail() : { ...real(...args), [when]: fail }) };
    };
  };
  const healthy = () => window.SpyTheme!.plain;
  it.each(['draw', 'update', 'set'] as const)('%s: 그림만 비우고 나머지는 산다. 테마를 바꾸면 다시 선다', async (when) => {
    const kept = healthy();
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    broken(when);
    const screen = (data: TalkShape) => <><p>곁의 글</p><Picture kind="talk" data={data} label="" /></>;
    await show(screen(talk));
    window.SpyTheme!.plain = kept;
    if (when === 'update') await show(screen({ ...talk, cells: [...talk.cells, cell(3)] }));
    if (when === 'set') change({ dark: true });
    await show(screen({ ...talk, cells: [cell(0)] }));
    expect(host.querySelector('p')!.textContent).toBe('곁의 글');
    expect(drawn()).toBeNull();
    expect(host.querySelector('.picture-failed')!.textContent).toContain('ui:picture.failed');
    expect(said).toHaveBeenCalledTimes(1);
    await act(async () => { host.querySelector<HTMLElement>('.picture-failed button')!.click(); await wait(20); });
    expect(picture().dataset.theme).toBe('other');
    expect(host.querySelector('.picture-failed')).toBeNull();
    expect(boxes().length).toBeGreaterThan(0);
  });
});

describe('멈춤과 밝기', () => {
  it('창이 가려지거나 동작 줄이기를 켜면 멈추고, 풀면 다시 움직인다', async () => {
    await show(<Picture kind="day" data={hours} label="" />);
    const cover = (next: boolean) => act(() => { hidden = next; document.dispatchEvent(new Event('visibilitychange')); });
    cover(true);
    expect(await moves(drawn())).toBe(false);
    cover(false);
    expect(await moves(drawn())).toBe(true);
    change({ calm: true });
    expect(await moves(drawn())).toBe(false);
  });
  it('숨겨 둔 화면(React 가 얼린 것)에서도 멈추고, 다시 보이면 있던 그림이 그대로다', async () => {
    let see: (on: boolean) => void = () => undefined;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(tell: (entries: { isIntersecting: boolean }[]) => void) { see = (isIntersecting) => tell([{ isIntersecting }]); }
      observe() {}
      disconnect() {}
    });
    const never = new Promise<never>(() => undefined);
    const Freeze = ({ on, children }: { on: boolean; children: ReactElement }) => { if (on) throw never; return children; };
    const screen = (on: boolean) => <Suspense fallback={null}><Freeze on={on}><Picture kind="day" data={hours} label="" /></Freeze></Suspense>;
    await show(screen(false));
    const was = drawn();
    await show(screen(true));
    act(() => see(false));
    expect(await moves(was)).toBe(false);
    await show(screen(false));
    act(() => see(true));
    expect(drawn()).toBe(was);
    expect(await moves(was)).toBe(true);
  });
  it('맥의 밝음과 어두움을 따른다', async () => {
    await show(<Picture kind="day" data={hours} label="" />);
    const was = drawn();
    change({ dark: true });
    expect(picture().dataset.mode).toBe('dark');
    expect(drawn()).toBe(was);
  });
});

it('가리기를 켜면 이름과 글이 테마에 가지 않는다', async () => {
  await show(<Picture kind="day" data={hours} label="" />);
  act(() => setPrivacyMask(true));
  const given: string[] = [];
  const { name, pictures } = useThemeStore.getState().shown!;
  const spy = Object.fromEntries(Object.entries(pictures).map(([kind, draw]) => [kind, (el: HTMLElement, values: unknown, options: unknown) => {
    given.push(JSON.stringify(values));
    return (draw as (...args: unknown[]) => unknown)(el, values, options);
  }])) as unknown as typeof pictures;
  await act(async () => useThemeStore.setState({ shown: { name, pictures: spy } }));
  await show(<><Picture kind="day" data={hours} label="" /><Picture kind="path" data={path} label="" /></>);
  expect(given.length).toBeGreaterThanOrEqual(2);
  for (const text of given) expect(text).not.toMatch(/쇼핑몰|명령을|파일을|가려야/);
  // 번호가 있는 대화는 「세션 n」이 된다. 시험은 번역을 읽지 않아 열쇠가 온다.
  expect(given.some((text) => text.includes('privacy.session'))).toBe(true);
});
