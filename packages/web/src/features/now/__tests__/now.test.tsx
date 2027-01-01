/**
 * now.test.tsx — 첫 화면 「지금」
 *
 * 줄이 저절로 움직이지 않는지, 기록이 말하지 않는 것을 쓰지 않는지, 덜어 낸 수(글 조각·숫자·으뜸 단추)를 지키는지 본다.
 * 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { NowFinished, NowLeft, NowResponse, NowWaiting } from '@spyglass/types';
import { AppShell } from '../../../app/AppShell';
import { AppRoutes } from '../../../app/App';
import { parseStatus } from '../../../lib/status-api';
import { useViewStore } from '../../../stores/view-store';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { LANGS, msg } from '../../../test-support/locales';
import { foldRows, freshRows, leaveRows, mergeRows } from '../now-rows';
import { useNowStore } from '../now-store';
import { agoText } from '../now-words';
import { blankOf } from '../use-now-feed';

const NOW = Date.now();
const MINUTE = 60_000;
const place = (id: string, at = 6): Pick<NowWaiting, 'sessionId' | 'project' | 'projectAliasNo' | 'at'> => ({ sessionId: id, project: 'shop', projectAliasNo: 7, at: NOW - at * MINUTE });
const waiting = (id: string, over: Partial<NowWaiting> = {}): NowWaiting => ({
  key: `permission:${id}`, ...place(id), name: `이름 ${id}`, kind: 'permission', turnId: 't1', folder: 'shop-web', ask: '옛 검색은 이제 필요 없어',
  tool: 'Bash', text: 'rm src/old-search.ts', cause: null, tries: [], questions: [], count: 1, ...over,
});
const stuck = (id: string, over: Partial<NowWaiting> = {}): NowWaiting => waiting(id, {
  key: `stuck:${id}:Bash`, kind: 'stuck', text: "ENOENT: no such file, open 'sales-q4.csv'", cause: { kind: 'missing-path', word: 'sales-q4.csv' }, tries: ['bun run report'], count: 4, ...over,
});
const pick = (id: string): NowWaiting => waiting(id, {
  key: `question:${id}`, kind: 'question', tool: 'AskUserQuestion', text: '첫 문장을 무엇으로 할까요?', questions: [{ text: '첫 문장을 무엇으로 할까요?', choices: ['1분이면 가입할 수 있습니다', '이메일만 있으면 됩니다'] }],
});
const finished = (id: string, over: Partial<NowFinished> = {}): NowFinished => ({ key: `finished:${id}`, ...place(id, 30), name: `이름 ${id}`, turnId: 't9', answer: '사진 이름을 날짜로 바꿨습니다', files: 2, ...over });
const left = (id: string, over: Partial<NowLeft> = {}): NowLeft => ({ key: `todo:${id}`, ...place(id, 180), name: `이름 ${id}`, kind: 'todo', left: 2, total: 5, items: ['일본어', '중국어'], ...over });
const answer = (w: NowWaiting[], over: Partial<NowResponse> = {}): NowResponse => ({ asOf: NOW, waiting: w, finished: { rows: [], more: 0, workers: 0 }, running: [], settling: [], ...over });
const keys = (rows: ReturnType<typeof freshRows>): string[] => rows.map((r) => `${r.item.sessionId}:${r.state}`);

describe('줄의 차례', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((id) => waiting(id));
  it('더 급한 일이 새로 와도 보던 줄은 그 자리에 있고, 새 줄은 맨 아래에 붙는다', () => {
    expect(keys(mergeRows(freshRows([a, b]), [c, a, b], answer([c, a, b]), {}))).toEqual(['a:live', 'b:live', 'c:live']);
  });
  it('기록으로 이어진 것을 알 때만 「다시 이어짐」이다. 모르면 까닭을 말하지 않는다', () => {
    const running = [{ ...place('a', 0), name: null, doing: null }];
    expect(keys(mergeRows(freshRows([a, stuck('b')]), [], answer([], { running }), {}))).toEqual(['a:again', 'b:gone']);
    expect(keys(mergeRows(freshRows([a]), [], answer([], { settling: ['a'] }), {}))).toEqual(['a:again']);
    const rows = [finished('b', { at: NOW })];
    expect(keys(mergeRows(freshRows([b]), [], answer([], { finished: { rows, more: 0, workers: 0 } }), {}))).toEqual(['b:again']);
  });
  it('다시 물으면 그 줄이 되살아난다', () => {
    const gone = mergeRows(freshRows([a]), [], answer([], { running: [{ ...place('a', 0), name: null, doing: null }] }), {});
    expect(keys(mergeRows(gone, [a], answer([a]), {}))).toEqual(['a:live']);
  });
  it('다른 줄로 옮기면 끝난 줄이 빠진다', () => {
    const rows = mergeRows(freshRows([stuck('a'), b]), [b], answer([b]), {});
    expect(keys(leaveRows(rows, 'permission:b'))).toEqual(['b:live']);
    expect(keys(leaveRows(rows, 'stuck:a:Bash'))).toEqual(['a:gone', 'b:live']);
  });
  it('치운 줄은 빠지고, 치운 뒤 새 기록이 생기면 다시 나온다', () => {
    const away = { [a.key]: a.at };
    expect(keys(mergeRows(freshRows([a, b]), [b], answer([a, b]), away))).toEqual(['b:live']);
    const asked = { ...a, at: a.at + 1 };
    expect(keys(mergeRows([], [asked], answer([asked]), away))).toEqual(['a:live']);
  });
  it('접힌 줄은 한 대화에 한 줄이고, 나를 기다리는 대화는 넣지 않는다', () => {
    const data = answer([a], { finished: { rows: [finished('a'), finished('d'), finished('e')], more: 0, workers: 0 } });
    const rows = foldRows(data, [left('e'), left('e', { key: 'question:e', kind: 'question' }), left('f')], {}, []);
    expect(rows.map((r) => `${r.sessionId}:${r.kind}`)).toEqual(['d:finished', 'e:todo', 'f:todo']);
  });
});

describe('빈 화면', () => {
  const status = (reason: string, level: string, last: number | null): ReturnType<typeof parseStatus> => parseStatus({
    overall: level, checkedAt: NOW, items: [{ id: 'hooks', level, reason, fix: 'settings#hooks', detail: { lastEventAt: last } }, { id: 'proxy', level: 'ok', reason: 'idle', detail: { lastRequestAt: null } }],
  });
  it.each([
    ['not-registered', 'error', null, 'first'], ['idle', 'ok', null, 'ready'], ['script-missing', 'error', NOW, 'cut'], ['not-receiving', 'error', NOW, 'cut'],
    ['retired-hooks', 'error', NOW, null], ['profile-incomplete', 'warn', NOW, null], ['receiving', 'ok', NOW, null],
  ])('훅 상태 %s(%s)', (reason, level, last, blank) => expect(blankOf(status(reason, level, last), false)).toBe(blank));
  it('상태를 못 읽었으면 끊겼다고 하지 않는다', () => {
    expect(blankOf(null, false)).toBeNull();
    expect(blankOf(null, true)).toBe('down');
  });
});

describe('몇 분 전', () => {
  it.each([['ko', '6분 전'], ['en', '6 minutes ago'], ['ja', '6分前'], ['zh', '6分钟前']])('%s', (lang, text) => expect(agoText(6 * MINUTE, lang)).toBe(text));
  it('1분이 안 돼도 문장이 된다', () => {
    expect(agoText(5_000, 'ko')).toBe('1분 전');
    expect(agoText(26 * 60 * MINUTE, 'ko')).toBe('1일 전');
  });
});

describe('화면', () => {
  let container: HTMLDivElement;
  let root: Root;
  let here = '';
  let data: NowResponse | null;
  let lefts: NowLeft[];
  let status: unknown;
  let sent: string[];
  const copied = vi.fn(() => Promise.resolve());
  const q = <E extends HTMLElement>(s: string): E | null => document.querySelector<E>(s);
  const words = (): string[] => {
    const walk = document.createTreeWalker(q('.app-shell')!, NodeFilter.SHOW_TEXT);
    const out: string[] = [];
    while (walk.nextNode()) { const text = walk.currentNode.textContent!.trim(); if (text) out.push(text); }
    return [...out, ...[...document.querySelectorAll('input')].map((i) => i.placeholder)];
  };
  const names = (): string[] => [...document.querySelectorAll('.pane-row b')].map((e) => e.textContent!);
  const settle = (ms = 10): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const press = (key: string): Promise<void> => act(async () => { (document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  const click = (s: string, text?: string): Promise<void> => act(async () => {
    const all = [...document.querySelectorAll<HTMLElement>(s)];
    (text ? all.find((e) => e.textContent === text) : all[0])!.click();
  });
  const again = async (next: NowResponse): Promise<void> => { data = next; await act(async () => useNowStore.getState().refresh()); await settle(); };
  function Spy(): null { const l = useLocation(); here = l.pathname + l.search + l.hash; return null; }
  const open = async (w: NowWaiting[], over: Partial<NowResponse> = {}): Promise<void> => {
    data = answer(w, over);
    const tree: ReactElement = <MemoryRouter><Spy /><AppShell><AppRoutes /></AppShell></MemoryRouter>;
    await act(async () => root.render(tree));
    await settle();
  };
  const healthy = { overall: 'ok', checkedAt: NOW, items: [{ id: 'hooks', level: 'ok', reason: 'receiving', detail: { lastEventAt: NOW } }, { id: 'proxy', level: 'ok', reason: 'receiving', detail: { lastRequestAt: NOW } }] };

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    lefts = []; sent = []; status = healthy; copied.mockClear();
    const ok = (body: unknown): Response => new Response(JSON.stringify({ success: true, data: body }));
    vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method && init.method !== 'GET') { sent.push(`${init.method} ${input} ${String(init.body ?? '')}`); return ok({}); }
      if (input === '/api/now') return data ? ok(data) : new Response('{}', { status: 500 });
      if (input === '/api/now/left') { sent.push('left'); return ok({ asOf: NOW, rows: lefts }); }
      if (input.startsWith('/api/status')) return ok(status);
      return new Promise<Response>(() => {});
    }));
    vi.stubGlobal('EventSource', class { addEventListener(): void {} removeEventListener(): void {} close(): void {} });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
    useNowStore.setState({ data: null, blank: undefined, away: {} });
    useViewStore.setState({ views: new Map() });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); act(() => setPrivacyMask(false)); });

  it('허락 — 물은 것까지만 말하고, 명령을 그대로 보이고, 단추는 기록으로 간다', async () => {
    await open([waiting('a')]);
    expect(q('.pane-detail h1')!.textContent).toBe('ui:now.ask.head-command');
    expect(q('.pane-box')!.textContent).toBe('rm src/old-search.ts');
    expect(q('[data-page="now"]')!.textContent).toContain('1');
    await click('.pane-btn');
    expect(here).toBe('/sessions/a?turn=t1');
    await press('Escape');
    expect(here).toBe('/');
  });

  it.each([['Edit', 'ui:now.ask.head-file'], ['WebFetch', 'ui:now.ask.head-other'], [null, 'ui:now.ask.head-other']])('허락 — 도구 %s', async (tool, head) => {
    await open([waiting('a', { tool })]);
    expect(q('.pane-detail h1')!.textContent).toBe(head);
  });

  it('물음 — 물은 글이 첫 문장이고 고를 것이 가운데다', async () => {
    await open([pick('a')]);
    expect(q('.pane-detail h1')!.textContent).toBe('첫 문장을 무엇으로 할까요?');
    expect(document.querySelectorAll('.pane-box li')).toHaveLength(2);
  });

  it('못 찾은 파일 — 폴더를 채워야 복사되고, 복사한 뒤 할 일이 바뀐다. 이어지면 「다시 이어졌습니다」', async () => {
    await open([stuck('a'), waiting('b')]);
    await press('Enter');
    expect(copied).not.toHaveBeenCalled();
    const input = q<HTMLInputElement>('.pane-box input')!;
    expect(document.activeElement).toBe(input);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' reports ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('Enter');
    expect(copied).toHaveBeenCalledWith('ui:now.missing.sayreportsui:now.missing.say-after');
    expect(q<HTMLButtonElement>('.pane-btn')!.disabled).toBe(true);
    expect(q('.pane-todo')!.textContent).toBe('ui:now.paste');
    await again(answer([waiting('b')], { running: [{ ...place('a', 0), name: null, doing: null }] }));
    expect(q('.pane-detail h1')!.textContent).toBe('ui:now.again');
    expect(names()).toEqual(['이름 a', '이름 b']);
    await click('.pane-btn');
    expect(names()).toEqual(['이름 b']);
  });

  it('까닭을 모르는 실패 — 지어내지 않고 마지막 오류 한 줄과 단추 하나', async () => {
    await open([stuck('a', { cause: null, text: 'error: process exited with code 1' })]);
    expect(q('.pane-detail h1')!.textContent).toBe('ui:now.fail.head-same');
    expect(q('.pane-box')!.textContent).toBe('error: process exited with code 1');
    await open([stuck('b', { cause: null, text: null, tries: ['a', 'b'] })]);
    await again(answer([stuck('b', { cause: null, text: null, tries: ['a', 'b'] })]));
    await press('ArrowDown');
    expect(q('.pane-detail h1')!.textContent).toBe('ui:now.fail.head');
    expect(q('.pane-box')).toBeNull();
  });

  it('다섯 줄만 먼저 보이고 나머지는 누르면 나온다. 폴더를 모르면 프로젝트 이름을 쓴다', async () => {
    await open(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => waiting(id, { folder: null })));
    expect(names()).toHaveLength(5);
    expect(q('[data-page="now"]')!.textContent).toContain('7');
    await click('.pane-rest');
    expect(names()).toHaveLength(7);
    expect(q('.pane-rest')).toBeNull();
  });

  it('치우면 바로 빠지고 메뉴의 수도 준다. 되돌리면 있던 자리로 온다', async () => {
    await open([waiting('a'), waiting('b'), waiting('c')]);
    await press('ArrowDown');
    await press('Backspace');
    expect(names()).toEqual(['이름 a', '이름 c']);
    expect(q('.pane-row[aria-current] b')!.textContent).toBe('이름 c');
    expect(q('[data-page="now"]')!.textContent).toContain('2');
    expect(sent).toContain('POST /api/now/away {"kind":"permission","key":"permission:b","at":' + (NOW - 6 * MINUTE) + '}');
    await click('.pane-toast button');
    await settle();
    expect(names()).toEqual(['이름 a', '이름 b', '이름 c']);
    expect(sent.some((s) => s.startsWith('DELETE /api/now/away?kind=permission&key=permission%3Ab'))).toBe(true);
  });

  const count = (): string => q('[data-page="now"]')!.textContent!;
  const running = (ids: string[]): NowResponse['running'] => ids.map((id) => ({ ...place(id, 0), name: null, doing: null }));
  const asking = (): number => [...document.querySelectorAll('.pane-row span')].filter((e) => /^ui:now\.(ask|pick)/.test(e.textContent!)).length;

  it('이어진 줄이 자리를 차지해도 그 뒤에 온 허락은 보인다. 보던 줄은 밀리지 않는다', async () => {
    const five = ['a', 'b', 'c', 'd', 'e'];
    await open([...five, 'f', 'g'].map((id) => waiting(id)));
    await again(answer([waiting('f'), waiting('g'), waiting('new')], { running: running(five) }));
    expect(names().slice(0, 5)).toEqual(five.map((id) => `이름 ${id}`));
    expect(names()).toContain('이름 new');
    expect(count()).toContain(String(asking()));
    expect(q('.pane-rest')).toBeNull();
  });
  it('다섯 줄이 다 기다리는 중이어도 보는 동안 새로 온 줄은 「n개 더」 위에 보인다', async () => {
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => waiting(id));
    await open(six);
    await again(answer([...six, waiting('new')]));
    expect(names()).toEqual(['a', 'b', 'c', 'd', 'e', 'new'].map((id) => `이름 ${id}`));
    await click('.pane-rest');
    expect(names().at(-1)).toBe('이름 f');
  });
  it('같은 대화가 허락 다음에 바로 물으면 그 자리에서 물음으로 바뀌고 고른 줄도 따라간다', async () => {
    await open([waiting('a'), waiting('b'), waiting('c')]);
    await press('ArrowDown');
    await again(answer([waiting('a'), waiting('c'), pick('b')]));
    expect(names()).toEqual(['이름 a', '이름 b', '이름 c']);
    expect(q('.pane-row[aria-current] b')!.textContent).toBe('이름 b');
    expect(q('.pane-detail h1')!.textContent).toBe('첫 문장을 무엇으로 할까요?');
  });
  it('30분을 넘긴 물음은 접힌 줄을 다시 읽어 그 자리에 남고, 다른 줄로 가면 접힌 줄에 있다', async () => {
    await open([waiting('a'), waiting('b')]);
    let answerLeft: () => void = () => {};
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => (input === '/api/now/left' ? new Promise((r) => { answerLeft = () => r(real(input, init)); }) : real(input, init))));
    lefts = [left('a', { key: 'question:a', kind: 'question', items: ['rm src/old-search.ts'] })];
    await again(answer([waiting('b')]));
    expect(q('.pane-detail h1')!.textContent).toBe('ui:now.ask.head-command');
    await act(async () => answerLeft());
    await settle();
    expect(q('.pane-detail h1')!.textContent).toBe('ui:now.unanswered.head');
    await press('ArrowDown');
    expect(names()).toEqual(['이름 b']);
    await click('.pane-fold');
    expect(names()).toEqual(['이름 b', '이름 a']);
  });
  it('창을 닫아 사라진 줄은 아직 묻는 것처럼 보이지 않는다. 까닭도 단추도 없다', async () => {
    await open([waiting('a')]);
    await again(answer([]));
    expect(q('.pane-row span')!.textContent).toBe('ui:now.gone');
    expect(q('.pane-detail h1')!.textContent).toBe('ui:now.gone');
    expect(q('.pane-btn')).toBeNull();
    expect(count()).toBe('ui:window.now');
    await press('Backspace');
    expect(names()).toEqual([]);
    expect(sent.some((s) => s.startsWith('POST'))).toBe(false);
  });
  it('상태 조회가 늦어도 받은 줄은 바로 보인다. 줄이 없으면 끊긴 것인지 알 때까지 말하지 않는다', async () => {
    const real = globalThis.fetch;
    let late: () => void = () => {};
    vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => (input.startsWith('/api/status') ? new Promise((r) => { late = () => r(real(input, init)); }) : real(input, init))));
    await open([]);
    expect(q('h1')).toBeNull();
    await again(answer([waiting('a')]));
    expect(names()).toEqual(['이름 a']);
    await act(async () => late());
    await settle();
    expect(names()).toEqual(['이름 a']);
  });
  it('되돌리기가 실패하면 알리고, 줄은 치운 채로 둔다', async () => {
    const real = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn((input: string, init?: RequestInit) => (init?.method === 'DELETE' ? Promise.resolve(new Response('{}', { status: 500 })) : real(input, init))));
    await open([waiting('a'), waiting('b')]);
    await press('Backspace');
    data = answer([waiting('b')]);
    await click('.pane-toast button');
    await settle();
    expect(q('.pane-toast')!.textContent).toBe('ui:now.back-failed');
    expect(names()).toEqual(['이름 b']);
    expect(count()).toContain('1');
  });

  it('할 일이 없는 날 — 한 문장과 접힌 한 줄. 하다 만 일은 첫 줄이 뜬 뒤에 읽어 아래에 붙인다', async () => {
    lefts = [left('z')];
    await open([], { finished: { rows: [finished('y')], more: 0, workers: 0 } });
    expect(q('.pane-list')).toBeNull();
    expect(q('.pane-none')!.textContent).toBe('ui:now.noneui:now.fold');
    expect(sent).toEqual([]);
    await click('.pane-fold');
    expect(names()).toEqual(['이름 y']);
    expect(q('.pane-detail h1')!.textContent).toBe('사진 이름을 날짜로 바꿨습니다');
    await settle(1_100);
    expect(names()).toEqual(['이름 y', '이름 z']);
    await click('.pane-btn');
    expect(copied).toHaveBeenCalledWith('claude --resume y');
    await press('Escape');
    expect(q('.pane-list')).toBeNull();
  });

  it.each([
    [{ id: 'hooks', level: 'error', reason: 'not-registered', fix: 'settings#hooks', detail: { lastEventAt: null } }, null, 'ui:now.first.head', false],
    [{ id: 'hooks', level: 'error', reason: 'script-missing', fix: 'settings#hooks', detail: { lastEventAt: NOW } }, NOW, 'ui:now.cut.head', true],
  ])('처음 깐 날과 기록이 끊긴 때 — 문장 하나와 단추 하나', async (hooks, request, head, menu) => {
    status = { overall: 'error', checkedAt: NOW, items: [hooks, { id: 'proxy', level: 'ok', reason: 'idle', detail: { lastRequestAt: request } }] };
    await open([waiting('a')]);
    expect(q('main')!.textContent).toBe(head + head.replace('head', 'button'));
    expect(q('.win-side') !== null).toBe(menu);
    expect(q('.win-note')).toBeNull();
    if (menu) expect(q('[data-page="now"]')!.textContent).toBe('ui:window.now');
    await click('.pane-btn');
    expect(here).toBe('/settings#hooks');
  });

  it('읽지 못하면 다시 시도하는 단추 하나. 보던 값이 있으면 한 번 실패했다고 지우지 않는다', async () => {
    data = null;
    await act(async () => root.render(<MemoryRouter><Spy /><AppShell><AppRoutes /></AppShell></MemoryRouter>));
    await settle();
    expect(q('main')!.textContent).toBe('ui:now.down.headui:now.down.button');
    data = answer([waiting('a')]);
    await click('.pane-btn');
    await settle();
    expect(names()).toEqual(['이름 a']);
    data = null;
    await act(async () => useNowStore.getState().refresh());
    await settle();
    expect(names()).toEqual(['이름 a']);
  });

  it('가리기 — 이름·부탁·명령·오류·폴더가 어디에도 남지 않는다', async () => {
    act(() => setPrivacyMask(true));
    await open([waiting('a'), pick('b'), stuck('c')], { finished: { rows: [finished('d')], more: 0, workers: 0 } });
    await click('.pane-fold');
    expect(names()).toEqual(Array(4).fill('ui:privacy.project'));
    for (let i = 0; i < 4; i += 1) {
      await press(' ');
      expect(words().join(' ')).not.toMatch(/이름 |검색|old-search|문장을|가입|sales|ENOENT|report|shop|사진/);
      await press('ArrowDown');
    }
  });

  it('덜어 낸 수 — 글 조각 40, 숫자 6, 으뜸 단추 하나를 넘지 않는다', async () => {
    lefts = [left('z')];
    await open([waiting('a'), pick('b'), stuck('c'), stuck('d', { cause: null }), waiting('e'), waiting('f')], { finished: { rows: [finished('y')], more: 0, workers: 0 } });
    for (let i = 0; i < 5; i += 1) {
      await press(' ');
      expect(words().length).toBeLessThanOrEqual(40);
      expect(words().filter((w) => /\d/.test(w)).length, words().join('|')).toBeLessThanOrEqual(6 + 1); // 지어낸 보기(「1분이면 …」) 하나는 글이다
      expect(document.querySelectorAll('.pane-btn').length).toBe(1);
      await press('ArrowDown');
    }
  });
});

describe('문구', () => {
  // 24px 굵은 글자: 한글·한자 24px, 로마자 13px 로 넉넉히 잡는다. 글 칸은 960 창에서 396px, 두 줄이다.
  const width = (s: string): number => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 24 : 13), 0);
  it.each(LANGS)('%s — 첫 문장이 가장 좁은 창에서도 두 줄을 넘지 않는다', (lang) => {
    for (const key of ['again', 'ask.head-command', 'ask.head-file', 'ask.head-other', 'pick.head', 'missing.head', 'fail.head', 'fail.head-same', 'left.head', 'answered.head', 'unanswered.head']) {
      expect(width(msg(lang, `ui:now.${key}`)!), key).toBeLessThanOrEqual(396 * 2 * 0.9);
    }
  });
  it.each(LANGS)('%s — 「끝났다」와 「대화 보기」를 쓰지 않는다', (lang) => {
    for (const key of ['fold', 'answered.head', 'answered.why', 'read']) expect(msg(lang, `ui:now.${key}`)).not.toMatch(/끝났|끝난|대화 보기|[Ff]inished|[Dd]one|終わ|完了|完成/);
  });
});
