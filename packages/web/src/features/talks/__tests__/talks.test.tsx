/**
 * talks.test.tsx — 「대화」와 찾기
 *
 * 줄이 저절로 움직이지 않는지, 기록이 말하지 않는 것을 쓰지 않는지, 찾는 칸을 잃지 않는지 본다. 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { FileHistoryResponse, FindResponse, FindRow, FoundOne, NowLeft, NowWaiting, Talk } from '@spyglass/types';
import { AppRoutes } from '../../../app/App';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { LANGS, loadLocale } from '../../../test-support/locales';
import { addOlder, mergeTalks, namesOf, withOpened } from '../talks-rows';
import { dayText, shortRest } from '../talks-words';
import { TalksScreen } from '../TalksScreen';

const NOW = Date.now();
const MINUTE = 60_000;
const talk = (id: string, ago = 10, over: Partial<Talk> = {}): Talk => ({
  sessionId: id, at: NOW - ago * MINUTE, name: `이름 ${id}`, lastAsk: `마지막 ${id}`, project: 'shop', projectAliasNo: 1, aliasNo: 4, folder: 'shop-web',
  state: 'answered', waiting: null, answer: `답 ${id}`, rest: '둘째 문장입니다.', ...over,
});
const asking = (id: string, over: Partial<NowWaiting> = {}): NowWaiting => ({
  key: `permission:${id}`, sessionId: id, project: 'shop', projectAliasNo: 1, at: NOW, name: null, kind: 'permission', turnId: 't', folder: 'shop-web',
  ask: null, tool: 'Bash', text: 'rm a', cause: null, tries: [], questions: [], count: 1, ...over,
});
const found = (kind: FindRow['kind'], over: Partial<FindRow> = {}): FindRow => ({
  kind, id: `${kind}:1`, at: NOW, sessionId: 's3', turnId: 't3', name: '결제 시험 고치기', project: 'shop', projectAliasNo: 1, text: '장바구니 합계가 틀려', cut: false, mark: [0, 4], path: null, ...over,
});
const ids = (rows: readonly Talk[]): string => rows.map((r) => r.sessionId).join('');

describe('목록의 줄', () => {
  const [a, b, c] = [talk('a', 1), talk('b', 2), talk('c', 3)];
  const filling = false;
  const was = { rows: [a, b], next: 'n', filling };
  it('보던 줄은 그 자리에서 값만 바뀌고, 새 대화는 맨 위에 붙는다', () => {
    const moved = { ...b, at: NOW, state: 'running' as const };
    const next = mergeTalks(was, { rows: [talk('d', 0), moved, a], next: 'x', filling }, false);
    expect(ids(next.rows)).toBe('dab');
    expect(next.rows[2].state).toBe('running');
    expect(next.next).toBe('n');
  });
  it('다시 열면 새것부터 세운다', () => expect(ids(mergeTalks(was, { rows: [{ ...b, at: NOW }, a], next: 'x', filling }, true).rows)).toBe('ba'));
  it('새 답이 보던 줄에 닿지 않으면 새 답으로 바꾼다 — 그 사이가 빠지지 않게', () => {
    expect(mergeTalks(was, { rows: [talk('x', 0), talk('y', 0)], next: 'y', filling }, false)).toMatchObject({ next: 'y', rows: [{ sessionId: 'x' }, { sessionId: 'y' }] });
  });
  it('다음 쪽은 아래에 붙고 겹친 줄은 하나다', () => expect(addOlder(was, { rows: [b, c], next: null, filling })).toEqual({ rows: [a, b, c], next: null, filling }));
  it('지난 기록을 담는 동안과 막 다 담은 때에는 새 답의 끝을 따른다', () => {
    const short = { rows: [a, b], next: null, filling: true };
    expect(mergeTalks(short, { rows: [a, b], next: 'x', filling }, false).next).toBe('x');
  });
  it('주소로 연 대화는 그 시각의 자리에 들어간다', () => {
    expect(ids(withOpened([a, c], b))).toBe('abc');
    expect(ids(withOpened([a, b], b))).toBe('ab');
  });
  it('이름이 겹치면 마지막 부탁이 이름이다', () => {
    const names = namesOf([{ ...a, name: '시작하자' }, { ...b, name: '시작하자', lastAsk: null }, { ...c, name: null }]);
    expect([...names.values()]).toEqual(['마지막 a', '시작하자', 'shop']);
  });
});

describe('말', () => {
  it('둘째 글은 끝맺은 문장까지만 쓴다', () => {
    expect(shortRest(`${'가'.repeat(100)}. ${'나'.repeat(100)}.`)).toBe(`${'가'.repeat(100)}.`);
    expect(shortRest('가'.repeat(200))).toBe(`${'가'.repeat(160)}…`);
  });
  it('날은 오늘과 어제, 그 앞은 날짜다', () => {
    const now = new Date(2026, 11, 20, 1).getTime();
    expect([now, now - 2 * 60 * MINUTE, new Date(2026, 11, 8).getTime(), new Date(2025, 11, 8).getTime()].map((at) => dayText(at, now, 'ko'))).toEqual(['오늘', '어제', '12월 8일', '2025년 12월 8일']);
  });
  it('네 언어에 같은 문구가 있다', () => {
    const keys = (lang: string): string[] => Object.keys(loadLocale(lang)).filter((k) => k.startsWith('talks.'));
    for (const lang of LANGS) expect(keys(lang)).toEqual(keys('ko'));
  });
});

describe('화면', () => {
  let container: HTMLDivElement;
  let root: Root;
  let here = '';
  let talks: Talk[];
  let next: string | null;
  let others: Record<string, Talk>;
  let lefts: NowLeft[];
  let hits: Partial<FindResponse> & { rows: FindRow[] };
  let one: FoundOne;
  let history: FileHistoryResponse;
  let asked: string[];
  let fail: boolean;
  let failing: string;
  let filling: boolean;
  const copied = vi.fn((_: string) => Promise.resolve());
  const q = <E extends HTMLElement>(s: string): E | null => container.querySelector<E>(s);
  const text = (s: string): string | undefined => q(s)?.textContent ?? undefined;
  const names = (): string[] => [...container.querySelectorAll('.pane-list .pane-row b')].map((e) => e.textContent!);
  const on = (): string | undefined => text('.pane-list .pane-row[aria-current] b');
  const settle = (ms = 20): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
  const click = async (label: string): Promise<void> => {
    await act(async () => [...container.querySelectorAll<HTMLElement>('button')].find((e) => e.textContent?.includes(label))!.click());
    await settle();
  };
  const put = (value: string, event: Event): Promise<void> => act(async () => {
    const input = q<HTMLInputElement>('input')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(event);
  });
  const type = async (value: string): Promise<void> => {
    await put(value, new Event('input', { bubbles: true }));
    await settle(320);
  };
  /** 한글을 치다가 다른 곳을 누른다. 브라우저는 누름보다 먼저 조합을 끝낸다. */
  const composeAndLeave = async (value: string): Promise<void> => {
    await put(value, new InputEvent('input', { bubbles: true, isComposing: true }));
    await act(async () => { q('input')!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
  };
  let go: (path: string) => void;
  function Spy(): null { go = useNavigate(); const l = useLocation(); here = l.pathname + l.search; return null; }
  const open = async (path = '/sessions', screen = <TalksScreen />): Promise<void> => {
    await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Spy />{screen}</MemoryRouter>));
    await settle();
  };

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    talks = [talk('a', 1), talk('b', 2)]; next = null; others = {}; lefts = []; hits = { rows: [] }; asked = []; fail = false; failing = ''; filling = false; copied.mockClear();
    one = { ask: '장바구니 합계가 틀려', answer: { first: '할인을 두 번 뺍니다', rest: '마지막 것을 지웠습니다.', text: '전문', cut: false }, nextAsk: '시험도', decision: null };
    history = { from: NOW, filling: false, rows: [], clashes: [], days: 1 };
    const ok = (data: unknown, status = 200): Response => new Response(JSON.stringify({ success: status === 200, data }), { status });
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = new URL(input, 'http://x');
      asked.push(url.pathname + url.search);
      if (fail || (failing && url.search.includes(failing))) return ok(null, 500);
      const p = url.searchParams;
      switch (url.pathname) {
        case '/api/talks': {
          const id = p.get('id');
          if (id) return others[id] ? ok({ asOf: NOW, rows: [others[id]], next: null }) : ok(null, 404);
          return p.get('before') ? ok({ asOf: NOW, rows: [talk('z', 99)], next: null }) : ok({ asOf: NOW, filling, rows: talks, next });
        }
        case '/api/now/left': return ok({ asOf: NOW, rows: lefts });
        case '/api/find': return ok({ from: NOW, filling: false, next: null, days: [], ...hits });
        case '/api/find/one': return ok(one);
        case '/api/files/history': return ok(history);
        default: return new Promise<Response>(() => {});
      }
    }));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
    useViewStore.setState({ views: new Map() });
    useSSEStore.setState({ ...initialSSEState });
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); act(() => setPrivacyMask(false)); });

  it('첫 줄이 골라지고, 답의 첫 문장과 그 뒤가 보이고, 여는 명령을 복사한다', async () => {
    await open();
    expect([names(), on()]).toEqual([['이름 a', '이름 b'], '이름 a']);
    expect([text('h1'), text('.pane-todo')]).toEqual(['답 a', '둘째 문장입니다.']);
    expect(q('.pane-row')!.dataset.copyId).toBe('a');
    await click('ui:now.copy-open');
    expect(copied).toHaveBeenCalledWith('claude --resume a');
    await click('이름 b');
    expect([here, text('h1')]).toEqual(['/sessions/b', '답 b']);
    await click('ui:pane.more');
    expect(here).toBe('/sessions/b/all');
    expect(on()).toBe('이름 b');
  });

  it('하는 중인 대화와 나를 기다리는 대화에는 여는 명령이 없다 — 창이 이미 열려 있다', async () => {
    talks = [talk('a', 1, { state: 'running' }), talk('b', 2, { state: 'permission', waiting: asking('b') }), talk('c', 3, { state: 'stuck', waiting: asking('c', { kind: 'stuck', cause: null }) })];
    await open();
    expect([text('.pane-note'), q('.pane-btn')]).toEqual(['ui:talks.running.note', null]);
    await click('이름 b');
    expect([text('h1'), text('.pane-todo'), q('.pane-btn')]).toEqual(['ui:now.ask.head-command', 'ui:now.ask.todo', null]);
    await click('이름 c');
    expect(text('.pane-todo')).toBe('ui:talks.fail.todo');
  });

  it('왜 멈췄는지 모르면 까닭을 비운다', async () => {
    talks = [talk('a', 1, { state: null })];
    await open();
    expect([text('.pane-row span'), text('h1')]).toEqual(['', '답 a']);
  });

  it('할 일이 남은 대화는 늦게 온 값으로 까닭이 바뀐다', async () => {
    lefts = [{ key: 'todo:a', kind: 'todo', sessionId: 'a', name: null, project: 'shop', projectAliasNo: 1, at: NOW, left: 2, total: 5, items: ['일본어', '중국어'] }];
    await open();
    await settle(1_100);
    expect([text('.pane-row span'), text('.pane-todo')]).toEqual(['ui:now.left.why', 'ui:talks.left.todo']);
  });

  it('대화가 끝나거나 새로 열리면 다시 읽는다. 보던 줄은 그대로 골라져 있다', async () => {
    talks[0] = talk('a', 1, { state: 'running' });
    await open();
    talks = [talk('n', 0), talk('a', 0), talk('b', 2)];
    await act(async () => useSSEStore.getState().applySessionUpdate({ session_id: 'a', action: 'ended', ended_at: NOW } as never));
    await settle(2_300);
    expect([names(), on(), q('.pane-row[aria-current] span')!.textContent]).toEqual([['이름 n', '이름 a', '이름 b'], '이름 a', 'ui:now.answered.why']);
  });

  it('목록에 없는 대화도 주소로 열린다', async () => {
    others = { w: talk('w', 50) };
    await open('/sessions/w');
    expect([on(), text('h1')]).toEqual(['이름 w', '답 w']);
  });
  it('기록에 없는 대화의 주소면 다른 대화의 답을 보이지 않는다', async () => {
    await open('/sessions/nope');
    expect([on(), text('h1'), names().length]).toEqual([undefined, 'ui:talks.gone.head', 2]);
    await click('이름 a');
    expect(text('h1')).toBe('답 a');
  });
  it('그 대화를 읽지 못했으면 다시 시도할 수 있다', async () => {
    others = { w: talk('w', 50) };
    failing = 'id=w';
    await open('/sessions/w');
    expect(text('h1')).toBe('ui:now.down.head');
    failing = '';
    await click('ui:now.down.button');
    expect(text('h1')).toBe('답 w');
  });

  it('더 불러오면 아래에 붙는다', async () => {
    next = '1.b';
    await open();
    await click('ui:talks.more');
    expect(names()).toEqual(['이름 a', '이름 b', '이름 z']);
    expect(container.textContent).not.toContain('ui:talks.more');
  });

  it('지난 기록을 담는 동안에는 받은 줄 아래에 그렇다고 알린다. 줄이 없어도 없다고 하지 않는다', async () => {
    filling = true;
    await open();
    expect(text('.pane-rest')).toBe('ui:talks.filling');
    talks = [];
    await click('ui:talks.filling');
    expect(text('h1')).toBe('ui:talks.filling');
  });

  it('읽지 못하면 다시 시도할 수 있다', async () => {
    fail = true;
    await open();
    expect(text('h1')).toBe('ui:now.down.head');
    fail = false;
    await click('ui:now.down.button');
    expect(names()).toHaveLength(2);
  });

  it('찾기 — 칸을 잃지 않고 내 말의 답을 보인다. 지우면 목록으로 돌아온다', async () => {
    hits = { rows: [found('mine')] };
    await open('/sessions/b');
    const input = q('input');
    await type('합계');
    expect(q('input')).toBe(input);
    expect(here).toBe(`/find?${new URLSearchParams({ q: '합계' }).toString()}`);
    expect([names(), text('h1'), text('.pane-row span')]).toEqual([['장바구니 합계가 틀려'], '할인을 두 번 뺍니다', 'ui:talks.found.kind.mine']);
    await click('ui:talks.found.copy-answer');
    expect(copied).toHaveBeenCalledWith('전문');
    await click('ui:pane.more');
    await click('ui:now.read');
    expect(here).toBe('/sessions/s3/all/t3');
  });
  it('찾는 말을 지우면 보던 대화로 돌아온다', async () => {
    hits = { rows: [found('mine')] };
    await open('/sessions/b');
    await type('합계');
    await type('');
    expect([here, on()]).toEqual(['/sessions/b', '이름 b']);
  });

  it('치고 바로 다른 대화를 누르면 그 대화가 열린 채다', async () => {
    hits = { rows: [found('mine')] };
    await open('/sessions/a');
    await put('합', new Event('input', { bubbles: true }));
    await click('이름 b');
    await settle(320);
    expect([here, on(), q<HTMLInputElement>('input')!.value]).toEqual(['/sessions/b', '이름 b', '']);
  });
  it('한글을 치다가 찾은 줄을 누르면 그 줄에 남는다', async () => {
    hits = { rows: [found('mine', { text: '첫째 줄' }), found('mine', { id: 'mine:2', text: '둘째 줄' })] };
    await open('/find?q=합');
    await composeAndLeave('합계');
    await click('둘째 줄');
    await settle(320);
    expect([on(), q<HTMLInputElement>('input')!.value]).toEqual(['둘째 줄', '합']);
  });
  it('한글을 치다가 지난 기록을 열면 그 기록에 남는다', async () => {
    hits = { rows: [found('mine')] };
    await open('/find?q=합');
    await click('ui:pane.more');
    await composeAndLeave('합계');
    await click('ui:now.read');
    await settle(320);
    expect(here).toBe('/sessions/s3/all/t3');
  });
  it('한글을 치다가 메뉴를 누르면 그 화면에 남고, 돌아와도 치던 말로 찾지 않는다', async () => {
    await open('/sessions/a', <AppRoutes />);
    await composeAndLeave('합계');
    await act(async () => go('/usage'));
    await settle(320);
    expect(here).toBe('/usage');
    await act(async () => go('/sessions/a'));
    await settle(320);
    expect([here, q<HTMLInputElement>('input')!.value]).toEqual(['/sessions/a', '']);
  });
  it('낱말 사이를 띄우고 쉬어도 띄어 쓴 것이 남는다', async () => {
    hits = { rows: [found('mine')] };
    await open('/sessions/a');
    await type('합계 ');
    expect([here, q<HTMLInputElement>('input')!.value]).toEqual([`/find?${new URLSearchParams({ q: '합계' }).toString()}`, '합계 ']);
  });
  it.each([
    ['상세', found('mine'), 'id=mine', '할인을 두 번 뺍니다'],
    ['파일의 내력', found('file', { path: 'a/cart.ts' }), 'path=', 'ui:talks.file.head'],
  ])('찾은 줄을 읽지 못했으면 다시 시도할 수 있다 — %s', async (_, row, broken, head) => {
    hits = { rows: [row] };
    failing = broken;
    await open('/find?q=합계');
    expect(text('h1')).toBe('ui:now.down.head');
    failing = '';
    await click('ui:now.down.button');
    expect(text('h1')).toBe(head);
  });

  it('찾기 — 고른 답을 그대로 첫 문장으로 쓴다', async () => {
    hits = { rows: [found('decision', { text: '합계는 어디에 둘까요? → 맨 위' })] };
    one = { ...one, answer: null, decision: { question: '합계는 어디에 둘까요?', chosen: '맨 위', others: ['맨 아래'] } };
    await open('/find?q=합계');
    expect([names(), text('h1'), text('.pane-btn')]).toEqual([['합계는 어디에 둘까요?'], '맨 위', 'ui:talks.found.copy-choice']);
  });

  it('고친 파일 — 마지막으로 고친 날에 두 대화가 부딪혔을 때만 확인하라고 한다', async () => {
    hits = { rows: [found('file', { path: 'shop-web/src/cart.ts', text: 'shop-web/src/cart.ts' })] };
    const edit = (sessionId: string, turnId: string, ask: string, askBy: 'me' | 'auto' = 'me') => ({ at: NOW, sessionId, turnId, name: '결제', ask, askBy, edits: 1 });
    history = { ...history, rows: [edit('s3', 't4', '할인 시험', 'auto'), edit('s3', 't3', '할인 시험'), edit('s2', 't1', '검색')], clashes: [{ at: NOW, sessionIds: ['s3', 's2'], turnIds: ['t3', 't1'] }] };
    await open('/find?q=cart');
    expect([names(), text('h1'), text('.pane-todo')]).toEqual([['cart.ts'], 'ui:talks.file.clash', 'ui:talks.file.todo']);
    expect([...container.querySelectorAll('.pane-line span:first-child')].map((e) => e.textContent)).toEqual(['할인 시험', '검색']);
  });
  it('고친 파일 — 부딪힌 적이 없으면 마지막으로 고친 때만 말한다', async () => {
    hits = { rows: [found('file', { path: 'a/cart.ts' })] };
    await open('/find?q=cart');
    expect([text('h1'), q('.pane-todo'), q('.pane-btn')]).toEqual(['ui:talks.file.head', null, null]);
  });

  it('지난 기록을 담는 동안에는 없다고 하지 않는다', async () => {
    hits = { rows: [], filling: true };
    await open('/find?q=합계');
    expect([text('h1'), q('.pane-todo')]).toEqual(['ui:talks.filling', null]);
  });
  it('찾은 것이 없으면 언제부터 찾았는지 말한다', async () => {
    await open('/find?q=합계');
    expect([text('h1'), text('.pane-todo')]).toEqual(['ui:talks.none.head', 'ui:talks.none.todo']);
  });

  it('가리기가 켜지면 업무 글이 하나도 없고, 글로 찾지 않는다', async () => {
    act(() => setPrivacyMask(true));
    talks = [talk('a'), talk('b', 2, { state: 'running' }), talk('c', 3, { state: null })];
    await open('/find?q=합계');
    expect(asked.some((x) => x.startsWith('/api/find'))).toBe(false);
    expect(q('input')).toBeNull();
    for (const i of [0, 1, 2]) {
      await act(async () => container.querySelectorAll<HTMLElement>('.pane-list .pane-row')[i].click());
      expect(container.textContent).not.toMatch(/이름 |답 [abc]|마지막 [abc]|둘째 문장|shop/);
    }
  });

  it('덜 보인다 — 글 조각과 으뜸 단추의 수', async () => {
    talks = Array.from({ length: 10 }, (_, i) => talk(String(i), i));
    next = 'x';
    await open();
    const walk = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let n = 0;
    while (walk.nextNode()) if (walk.currentNode.textContent!.trim()) n += 1;
    expect(n).toBeLessThanOrEqual(34);
    expect(container.querySelectorAll('.pane-btn')).toHaveLength(1);
  });
});
