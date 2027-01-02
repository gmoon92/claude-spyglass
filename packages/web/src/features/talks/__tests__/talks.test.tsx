/**
 * talks.test.tsx — 「대화」와 찾기
 *
 * 줄이 저절로 움직이지 않는지, 기록이 말하지 않는 것을 쓰지 않는지, 찾는 칸을 잃지 않는지 본다. 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { FindKind, FindResponse, FindRow, NowLeft, NowWaiting, Talk, TalkCell, TalkTool, TalkTurn } from '@spyglass/types';
import { AppRoutes } from '../../../app/App';
import { AppShell } from '../../../app/AppShell';
import { turnOnFollow } from '../../../components/panels/follow/use-follow';
import { FRAME_START, chooseProject, useFrameStore } from '../../../components/frame/frame-store';
import { usePanelsStore } from '../../../components/panels/panels-store';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { LANGS, loadLocale } from '../../../test-support/locales';
import { addOlder, mergeTalks, namesOf, withOpened } from '../talks-rows';
import { chooseSort } from '../talks-sort';
import { dayText, foundText, splitFound, spanText, timesOf, type T } from '../talks-words';
import { whenName } from '../../../lib/when';
import { TalksScreen } from '../TalksScreen';

const NOW = Date.now();
const MINUTE = 60_000;
const talk = (id: string, ago = 10, over: Partial<Talk> = {}): Talk => ({
  sessionId: id, at: NOW - ago * MINUTE, name: `이름 ${id}`, lastAsk: `마지막 ${id}`, tellingAsk: `가를 말 ${id}`, project: 'shop', projectAliasNo: 1, aliasNo: 4, folder: 'shop-web',
  state: 'answered', live: false, waiting: null, left: null, full: null, answer: `답 ${id}`, rest: '둘째 문장입니다.', ...over,
});
const asking = (id: string, over: Partial<NowWaiting> = {}): NowWaiting => ({
  key: `permission:${id}`, sessionId: id, project: 'shop', projectAliasNo: 1, at: NOW, name: null, kind: 'permission', turnId: 't', folder: 'shop-web',
  ask: null, tool: 'Bash', text: 'rm a', cause: null, tries: [], questions: [], count: 1, ...over,
});
const left = (id: string, items: string[], until: number | null = null): NowLeft => ({ key: `todo:${id}`, kind: 'todo', sessionId: id, name: null, project: 'shop', projectAliasNo: 1, at: NOW, left: 2, total: 5, items, until });
const found = (kind: FindRow['kind'], over: Partial<FindRow> = {}): FindRow => ({
  kind, id: `${kind}:1`, at: NOW, sessionId: 's3', turnId: 't3', name: '결제 시험 고치기', project: 'shop', projectAliasNo: 1, text: '장바구니 합계가 틀려', cut: false, mark: [0, 4], path: null, ...over,
});
const cells = (n: number): TalkCell[] => Array.from({ length: n }, (_, i) => ({
  at: NOW + i, turnId: `t${i + 1}`, turns: 1, human: 1, weight: (i + 1) * 100, model: 'claude-opus-4-1', peak: 50, window_max: 100, tools: {}, edits: 0, failed: i === 1 ? 2 : 0, compacted: 0, rest_before_min: 0,
}));
const turnOf = (id: string, turns: number): TalkTurn => {
  const index = Number(id.slice(1));
  return {
    turnId: id, place: index, at: NOW, index, to: index, last: index, turns, prev: index > 1 ? `t${index - 1}` : null, next: index < turns ? `t${index + 1}` : null, origin: 'human', asks: [{ turnId: id, at: NOW, text: `장바구니 합계가 틀려 ${id}` }], notices: [], end: 'done', error: null, answer: `할인을 두 번 뺍니다 ${id}`, midway: null,
    steps: Array.from({ length: 14 }, (_, i) => ({ id: `s${i}`, at: NOW, kind: 'edit' as const, name: `cart-${i}.ts`, ms: 1000, error: i === 1 ? '파일이 없습니다' : null })),
    more: 0, weight: 700, calls: 5, model: 'claude-opus-4-1', peak: 9, window_max: 100, ms: 74_000,
  };
};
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
  it('컨텍스트가 많이 찬 순이면 새 줄도 제 몫의 자리에 들어가고, 다시 열면 그 차례로 선다', () => {
    const [x, y, z] = [talk('x', 3, { full: 0.9 }), talk('y', 2, { full: 0.4 }), talk('z', 1)];
    const list = { rows: [x, y, z], next: null, filling };
    const now = { rows: [{ ...x, full: 0.1 }, y, talk('n', 0, { full: 0.5 }), z], next: null, filling };
    expect(ids(mergeTalks(list, now, false, 'full').rows)).toBe('nxyz');
    expect(ids(mergeTalks(list, now, true, 'full').rows)).toBe('nyxz');
    expect(ids(withOpened([x, y], z, 'full'))).toBe('xyz');
  });
  it('이름이 겹치면 맞장구가 아닌 마지막 말이 이름이다', () => {
    const names = namesOf([{ ...a, name: '시작하자' }, { ...b, name: '시작하자', tellingAsk: null }, { ...c, name: null }]);
    expect([...names.values()]).toEqual(['가를 말 a', '시작하자', 'shop']);
  });
});

describe('말', () => {
  const row = (text: string, at = 0): string => foundText(found('answer', { text, mark: [at, 1] }));
  it('찾은 줄은 떨어진 부호로 시작하지 않는다. 글에 붙은 부호는 글이다', () => {
    expect(['. 그래서 고쳤습니다', '## 표를\n고쳤습니다', '- — 둘째', '.env 를 고쳐', '-v 를 붙여', '→'].map((x) => row(x))).toEqual(['그래서 고쳤습니다', '표를 고쳤습니다', '둘째', '.env 를 고쳐', '-v 를 붙여', '→']);
  });
  it('찾은 말이 멀리 있으면 그 둘레부터 보인다. 파일은 이름만 보인다', () => {
    expect(row(`${'가'.repeat(40)}합계를 본다`, 40)).toBe(`…${'가'.repeat(14)}합계를 본다`);
    expect(foundText(found('file', { path: 'shop/src/cart.ts' }))).toBe('cart.ts');
  });
  it('찾은 말에만 불을 켠다. 부호는 글자로 찾는다', () => {
    expect(splitFound('Cart 합계와 cart.ts', ['cart', '합계'])).toEqual(['', 'Cart', ' ', '합계', '와 ', 'cart', '.ts']);
    expect(splitFound('a+b (c)', ['a+b', '('])).toEqual(['', 'a+b', ' ', '(', 'c)']);
    expect(splitFound('글', [''])).toEqual(['글']);
  });
  it('평소 대화의 1.5배부터 몇 배인지 말하고, 견줄 대화가 없으면 말하지 않는다', () => {
    const t: T = (key, vars) => `${key.split('.').at(-1)}${vars ? ` ${String(vars.n)}` : ''}`;
    expect([[100, null], [100, 90], [150, 100], [1234, 100], [99_999, 1]].map(([used, usual]) => timesOf(t, used!, usual))).toEqual(['used', 'used', 'used-times 1.5', 'used-times 12', 'used-most']);
  });
  it('하루 안은 얼마 전, 그 앞은 날이다. 자정을 넘겨도 같고, 1분이 안 돼도 1분이다', () => {
    const now = new Date(2026, 11, 20, 12).getTime();
    expect([now, now - 8 * MINUTE, now - 130 * MINUTE, now - 1440 * MINUTE].map((at) => whenName(at, now, 'ko'))).toEqual(['1분 전', '8분 전', '2시간 전', '12월 19일']);
    const dawn = new Date(2026, 11, 20, 1).getTime();
    expect(whenName(dawn - 180 * MINUTE, dawn, 'ko')).toBe('3시간 전');
  });
  it('시작과 마지막은 하루 안이면 시각, 날을 넘기면 날이다', () => {
    const at = (d: number, h: number): number => new Date(2026, 11, d, h, 5).getTime();
    expect([spanText(at(20, 9), at(20, 13), at(20, 14), null), spanText(at(20, 9), at(20, 13), at(20, 14), '지금'), spanText(at(18, 9), at(20, 13), at(20, 14), null)]).toEqual(['9:05\u00a0AM – 1:05\u00a0PM', '9:05\u00a0AM – 지금', 'Dec 18 – Dec 20']);
  });
  it('시작과 마지막이 같은 분이면 시각 하나다', () => {
    const at = new Date(2026, 11, 20, 9, 5).getTime();
    expect([spanText(at, at + 20_000, at, null), spanText(at, at + 20_000, at, '지금')]).toEqual(['9:05\u00a0AM', '9:05\u00a0AM – 지금']);
  });
  it('날은 오늘과 어제, 그 앞은 날짜다', () => {
    const now = new Date(2026, 11, 20, 1).getTime();
    expect([now, now - 2 * 60 * MINUTE, new Date(2026, 11, 8).getTime(), new Date(2025, 11, 8).getTime()].map((at) => dayText(at, now, 'ko'))).toEqual(['오늘', '어제', '12월 8일', '2025년 12월 8일']);
  });
  it('네 언어에 같은 문구가 있다', () => {
    // 하나일 때의 글(_one)은 영어에만 있다.
    const keys = (lang: string): string[] => Object.keys(loadLocale(lang)).filter((k) => k.startsWith('talks.') && !k.endsWith('_one'));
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
  let hits: Partial<FindResponse> & { rows: FindRow[] };
  let turns: number;
  let asked: string[];
  let fail: boolean;
  let failing: string;
  /** 차례의 답에 덮어쓸 값과, 그 대화가 쓴 도구. */
  let midway: Partial<TalkTurn> | null;
  let tools: TalkTool[] | null;
  let filling: boolean;
  let walls: TalkTurn['steps'][number]['wall'][];
  const copied = vi.fn((_: string) => Promise.resolve());
  const q = <E extends HTMLElement>(s: string): E | null => container.querySelector<E>(s);
  const text = (s: string): string | undefined => q(s)?.textContent ?? undefined;
  const names = (): string[] => [...container.querySelectorAll('.talks-row b, .talks-found > span')].map((e) => e.textContent!);
  const on = (): string | undefined => text('.talks-row[aria-current] b, .talks-found[aria-current] > span');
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
  /** 다른 화면에서 온 것처럼 연다(useLeave). */
  const navigateFrom = (path: string): void => (go as ReturnType<typeof useNavigate>)(path, { state: { from: { path: '/now', state: null } } });
  function Spy(): null { go = useNavigate(); const l = useLocation(); here = l.pathname + l.search; return null; }
  const open = async (path = '/sessions', screen = <TalksScreen />): Promise<void> => {
    await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Spy />{screen}</MemoryRouter>));
    await settle();
  };

  beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  beforeEach(() => {
    talks = [talk('a', 1), talk('b', 2)]; next = null; others = {}; hits = { rows: [] }; asked = []; fail = false; failing = ''; midway = null; tools = null; filling = false; copied.mockClear();
    turns = 1; walls = [];
    chooseSort('recent');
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
          if (p.get('group') === 'once') return ok({ asOf: NOW, filling: false, rows: [talk('o', 3000)], next: null });
          if (p.get('project')) return ok({ asOf: NOW, filling, rows: talks.filter((r) => r.project === p.get('project')), next: null });
          return p.get('before') ? ok({ asOf: NOW, rows: [talk('z', 99)], next: null }) : ok({ asOf: NOW, filling, rows: talks, next });
        }
        case '/api/talks/folds': return ok({ once: 1, given: 0 });
        case '/api/find': {
          const kinds = { mine: 0, answer: 0, decision: 0, file: 0 };
          for (const r of hits.rows) kinds[r.kind] += 1;
          return ok({ from: NOW, filling: false, project: null, next: null, days: [], kinds, ...hits, rows: hits.rows.filter((r) => r.kind === (p.get('kind') as FindKind)) });
        }
        case '/api/picture/talk': return p.get('id') === 'nope' ? ok(null, 404) : ok({ talkId: p.get('id'), live: talks.find((x) => x.sessionId === p.get('id'))?.live ?? false, cells: cells(turns), tail: cells(turns).map((c) => c.turnId), compactions: [], one: null, scale: null, marks: [] });
        case '/api/talks/turn': return p.get('turn') === 'gone' ? ok(null, 404) : midway ? ok({ ...turnOf(p.get('turn')!, turns), ...midway }) : ok(walls.length === 0 ? turnOf(p.get('turn')!, turns) : { ...turnOf(p.get('turn')!, turns), steps: turnOf(p.get('turn')!, turns).steps.slice(0, walls.length).map((s, i) => ({ ...s, error: '파일이 없습니다', wall: walls[i] })) });
        case '/api/talks/tools': return ok({ tools: tools ?? [], slowest: null });
        case '/api/talks/step': return p.get('step') === 's2' ? ok({ given: [], got: [] }) : ok({ given: [{ name: 'command', text: 'make cart', more: 0 }, { name: 'cwd', text: '/shop', more: 0 }], got: [{ name: 'stdout', text: '끝', more: 7 }] });
        case '/api/again': return ok({ rows: [{ id: 'w.edit-before-read', talks: 3 }, { id: 'w.one', talks: 1 }] });
        case '/api/talks/asks': return ok({ rows: [2, 1].map((i) => ({ id: `a${i}`, turnId: `t${i}`, at: NOW + i, text: `${i}번째 말` })) });
        case '/api/sessions/a/summary': return ok({ session_id: 'a', usage_weight: 300, usual_weight: 100, edited_files: 4, last_activity_at: NOW, tokens: { input: 1, output: 2, cache_creation: 3, cache_read: 4, by_model: [] } });
        case '/api/sessions/bare/summary': return ok({ session_id: 'bare', usage_weight: tools ? 300 : 0, tokens: { by_model: [] } });
        case '/api/sessions/old/summary': return new Response(JSON.stringify({ success: false, cleaned: { calls: 31, usage_weight: 5000, first_at: NOW, last_at: NOW, model: 'claude-opus-4-1' } }), { status: 404 });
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

  it('첫 줄이 골라지고, 차례가 하나뿐이면 그 차례를 바로 보이고, 여는 명령을 복사한다', async () => {
    await open();
    expect([names(), on(), text('h1')]).toEqual([['이름 a', '이름 b'], '이름 a', '이름 a']);
    expect([text('.ask .say'), text('.answer .say'), q('.talks-life')]).toEqual(['장바구니 합계가 틀려 t1', '할인을 두 번 뺍니다 t1', null]);
    expect(q('.talks-row')!.dataset.copyId).toBe('a');
    await click('ui:now.copy-open');
    expect(copied).toHaveBeenCalledWith('claude --resume a');
    await click('이름 b');
    expect([here, text('h1')]).toEqual(['/sessions/b', '이름 b']);
  });

  it('계속 실패하는 대화는 목록과 머리가 같은 말을 같은 색으로 한다. 잘 되고 있는 것은 그 색이 아니다', async () => {
    talks = [talk('a', 1, { live: true, state: 'stuck' }), talk('b', 2, { live: true, state: 'running' })];
    await open();
    expect([...container.querySelectorAll('.talks-row small em')].map((e) => e.textContent)).toEqual(['ui:now.fail.why']);
    expect([text('.talks-state'), q('.talks-state')!.hasAttribute('data-call')]).toEqual(['ui:now.fail.why', true]);
    await click('이름 b');
    expect([text('.talks-state'), q('.talks-state')!.hasAttribute('data-call')]).toEqual(['ui:talks.running.why', false]);
  });

  describe('연 대화까지 내려가기', () => {
    let height: { mockRestore: () => void };
    const scroller = (): HTMLElement => q('.talks-scroll')!;
    const many = (): Talk[] => Array.from({ length: 15 }, (_, i) => talk(`n${i}`, i + 1));
    beforeEach(() => { height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(290); });
    afterEach(() => height.mockRestore());

    it('주소로 연 대화가 아래에 있으면 보일 만큼만 내려간다', async () => {
      talks = many();
      await open('/sessions/n9');
      expect(scroller().scrollTop).toBe(10 * 58 - 290);
    });
    it('이미 고른 대화를 다른 화면에서 다시 열어도 그 줄로 간다. 여기서 차례만 열면 그대로다', async () => {
      talks = many();
      await open('/sessions/n9');
      scroller().scrollTop = 0;
      await act(async () => go('/sessions/n9/all/t1'));
      await settle();
      expect(scroller().scrollTop).toBe(0);
      await act(async () => navigateFrom('/sessions/n9'));
      await settle();
      expect(scroller().scrollTop).toBe(10 * 58 - 290);
    });
  });

  it('차례가 여럿이면 마지막 말과 답, 아랫줄의 값을 보인다. 막힌 곳을 누르면 그 차례다', async () => {
    turns = 3;
    await open();
    expect([...container.querySelectorAll('.talks-ends p')].map((e) => e.textContent)).toEqual(['마지막 a', '답 a 둘째 문장입니다.']);
    const facts = [...container.querySelectorAll('.talks-facts > *')].map((e) => `${e.querySelector('b')!.textContent}|${e.lastChild!.textContent}`);
    expect(facts.slice(0, 3)).toEqual(['600|ui:talks.fact.used-times', '3|ui:talks.fact.turns', '50%|ui:talks.fact.full']);
    expect(facts.at(-1)).toBe('4|ui:talks.fact.files');
    // 한 차례에서 오류가 둘 났다. 난 차례의 수가 아니라 오류의 수로 말한다.
    expect(facts).toContain('ui:today.asks-count|ui:talks.fact.stuck-first');
    await click('ui:talks.fact.stuck-first');
    expect([here, text('.ask .say'), q('.talks-ends')]).toEqual(['/sessions/a/all/t2', '장바구니 합계가 틀려 t2', null]);
  });

  it('한 일을 누르면 넣은 것과 받은 것이 펴지고, 다시 누르면 접힌다. 가리는 중에는 펴지 않는다', async () => {
    await open();
    const did = (i: number) => container.querySelectorAll<HTMLElement>('.talks-did')[i];
    const press = (i: number) => act(async () => { did(i).click(); });
    const body = () => [...container.querySelectorAll('.talks-step-body section')].map((e) => [...e.querySelectorAll('b, small, code')].map((x) => x.textContent));
    await press(0);
    expect(body()).toEqual([['ui:talks.step-body.given', 'command', 'make cart', 'cwd', '/shop'], ['ui:talks.step-body.got', '끝', 'ui:talks.step-body.cut']]);
    expect(did(0).getAttribute('aria-expanded')).toBe('true');
    await press(0);
    expect(body()).toEqual([]);
    await press(2);
    expect(container.textContent).toContain('ui:talks.step-body.gone');
    await act(async () => setPrivacyMask(true));
    expect([container.querySelectorAll('button.talks-did').length, did(0).tagName]).toEqual([0, 'P']);
  });

  it('앞뒤 차례로 넘기고, Esc 는 차례를 닫는다', async () => {
    turns = 3;
    await open('/sessions/a/all/t2', <AppRoutes />);
    const press = async (key: string): Promise<void> => {
      await act(async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
      await settle();
    };
    await press('ArrowRight');
    expect([here, text('.ask .say')]).toEqual(['/sessions/a/all/t3', '장바구니 합계가 틀려 t3']);
    expect([...container.querySelectorAll<HTMLButtonElement>('.talks-nav button')].map((b) => b.disabled)).toEqual([false, true, false]);
    await press('ArrowRight');
    expect(here).toBe('/sessions/a/all/t3');
    await click('ui:talks.turn.close');
    expect([here, q('.talks-way')]).toEqual(['/sessions/a', null]);
  });

  it('한 일은 처음 열둘만 보이고 나머지는 눌러서 본다. 막힌 일은 받은 오류가 그대로 보인다', async () => {
    await open();
    expect([container.querySelectorAll('.step .talks-did').length, text('.step code')]).toEqual([12, '파일이 없습니다']);
    await click('ui:talks.turn.rest');
    expect(container.querySelectorAll('.step .talks-did')).toHaveLength(14);
  });

  it('오류의 풀이는 처음 한 번만 적고, 시킬 글을 복사한다. 여러 대화에서 난 오류면 「반복되는 문제」로 간다', async () => {
    const wall = { explain: 'edit-before-read', again: 'w.edit-before-read' };
    walls = [wall, wall, { explain: null, again: 'w.one' }];
    await open();
    expect([...container.querySelectorAll('.talks-wall')].map((e) => e.textContent)).toEqual([
      'ui:again.wall.edit-before-read-name ui:again.wall.edit-before-read-meansui:again.wall.edit-before-read-lineui:talks.wall.copyui:talks.wall.again', '',
    ]);
    await click('ui:talks.wall.copy');
    expect(copied).toHaveBeenCalledWith('ui:talks.wall.ask\n\n파일이 없습니다');
    await click('ui:talks.wall.again');
    expect(here).toBe('/docs?again=w.edit-before-read');
  });

  it('할 일의 `이름` 표는 화면에서 코드로 그린다', async () => {
    (globalThis as unknown as { __setTestT: (fn: (key: string) => string) => void }).__setTestT((key) => (key.endsWith('-line') ? '먼저 `Read` 로 연다' : key));
    walls = [{ explain: 'edit-before-read', again: null }];
    await open();
    expect([text('.talks-wall .kit-sub'), text('.talks-wall .kit-sub code')]).toEqual(['먼저 Read 로 연다', 'Read']);
  });

  it('칸에 차례가 여럿이면 그 칸의 내 말을 먼저 고른다', async () => {
    turns = 3;
    await open('/sessions/a/all/t2?cell');
    expect([...container.querySelectorAll('.talks-asks span')].map((e) => e.textContent)).toEqual(['1번째 말']);
    expect(asked.some((x) => x.startsWith('/api/talks/turn'))).toBe(false);
    await click('1번째 말');
    expect([here, text('.ask .say')]).toEqual(['/sessions/a/all/t1', '장바구니 합계가 틀려 t1']);
  });

  it('새 차례가 오면 수만 알리고, 따라가기를 켜면 데려간다. 앞의 차례를 읽는 중이면 켜 두어도 밀지 않는다', async () => {
    const more = async (n: number): Promise<void> => {
      turns = n;
      await act(async () => useSSEStore.setState((s) => ({ resyncs: s.resyncs + 1 })));
      await settle();
    };
    const panels = usePanelsStore.getState();
    turns = 2;
    await open('/sessions/a/all/t2');
    await more(3);
    expect([here, text('.talks-new')]).toEqual(['/sessions/a/all/t2', 'ui:panels.follow-new']);
    await click('ui:panels.follow-new');
    expect([here, q('.talks-new')]).toEqual(['/sessions/a/all/t3', null]);
    act(turnOnFollow);
    await more(4);
    expect(here).toBe('/sessions/a/all/t4');
    await act(async () => go('/sessions/a/all/t1'));
    await settle();
    await more(5);
    expect([here, text('.talks-new')]).toEqual(['/sessions/a/all/t1', 'ui:panels.follow-new']);
    act(() => usePanelsStore.setState(panels, true));
  });

  it('열면 커서가 찾는 칸에 있어 바로 칠 수 있다. 차례를 펴 둔 주소와 다른 화면에서 온 자리에서는 옮기지 않는다', async () => {
    turns = 3;
    await open();
    expect(document.activeElement).toBe(q('[data-pane-search]'));
    for (const [path, state] of [['/sessions/a/all/t2', undefined], ['/sessions/a', { from: { path: '/', state: null } }]] as const) {
      act(() => root.unmount());
      root = createRoot(container);
      await act(async () => root.render(<MemoryRouter initialEntries={[{ pathname: path, state }]}><TalksScreen /></MemoryRouter>));
      await settle();
      expect([path, document.activeElement === q('[data-pane-search]')]).toEqual([path, false]);
    }
  });

  it('차례의 수를 누르면 내가 한 부탁이 모두 나오고, 고르면 그 차례다. 닫으면 대화다', async () => {
    turns = 3;
    await open();
    await click('ui:talks.fact.turns');
    expect([here, [...container.querySelectorAll('.talks-asks span')].map((e) => e.textContent)]).toEqual(['/sessions/a/all', ['1번째 말', '2번째 말']]);
    await click('ui:talks.turn.close');
    expect(here).toBe('/sessions/a');
  });

  it('쓴 양을 누르면 무게를 달기 전의 토큰 넷과 가장 많이 쓴 차례로 가는 길이 나온다', async () => {
    turns = 3;
    await open();
    await click('ui:talks.fact.used-times');
    expect(container.querySelectorAll('.talks-inside dd')).toHaveLength(4);
    await click('ui:talks.most');
    expect(here).toBe('/sessions/a/all/t3');
  });

  it('기록이 정리된 대화는 남은 합계만 보인다', async () => {
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => (String(input).startsWith('/api/picture/talk?') ? new Response('{}', { status: 404 }) : answer(input, init)));
    await open('/sessions/old');
    expect([text('h1'), text('.talks-facts b')]).toEqual(['ui:talks.cleaned', '5K']);
  });

  describe('다른 대화로 옮기기', () => {
    /** b 의 그림만 손에 쥐고 있다가 놓는다. */
    const hold = (): ((ok: boolean) => Promise<void>) => {
      const answer = vi.mocked(fetch).getMockImplementation()!;
      const waiting: ((ok: boolean) => void)[] = [];
      vi.mocked(fetch).mockImplementation((input, init) => (String(input) !== '/api/picture/talk?id=b' ? answer(input, init)
        : new Promise((done) => { waiting.push((ok) => done(ok ? answer(input, init) : new Response('{}', { status: 500 }))); })));
      return async (ok) => { await act(async () => waiting.splice(0).forEach((go) => go(ok))); await settle(); };
    };
    const body = (): HTMLElement => q<HTMLElement>('.talks-body:not([data-phase=coming])')!;
    const press = (label: string) => act(async () => [...container.querySelectorAll<HTMLElement>('.talks-row')].find((e) => e.textContent!.includes(label))!.click());

    it('고른 줄의 표시는 바로 옮기고, 오른쪽은 답이 올 때까지 앞 대화를 통째로 둔다', async () => {
      turns = 3;
      await open('/sessions/a');
      const release = hold();
      await press('이름 b');
      expect([on(), body().querySelector('h1')!.textContent, body().textContent!.includes('답 a')]).toEqual(['이름 b', '이름 a', true]);
      await release(true);
      expect([...container.querySelectorAll('.talks-body h1')].map((h) => h.textContent)).toEqual(['이름 b']);
      expect(body().textContent).not.toContain('답 a');
    });
    it('늦으면 새 제목과 그림의 자리로 바꾸고 앞 대화의 글은 남기지 않는다. 답이 오류면 다시 누를 단추를 보인다', async () => {
      turns = 3;
      await open('/sessions/a');
      const release = hold();
      await press('이름 b');
      await settle(340);
      expect([...container.querySelectorAll('.talks-body')]).toHaveLength(1);
      expect([body().querySelector('h1')!.textContent, body().querySelector('.talks-life') !== null, /이름 a|답 a/.test(body().textContent!)]).toEqual(['이름 b', true, false]);
      await release(false);
      expect(body().textContent).toContain('ui:now.down.button');
    });
    it('앞 대화가 곧 사라지는 동안 누른 것은 주소를 되돌리지 않는다', async () => {
      turns = 3;
      await open('/sessions/a/all/t2');
      hold();
      await press('이름 b');
      await act(async () => [...body().querySelectorAll<HTMLElement>('.talks-nav button')].at(-1)!.click());
      expect(here).toBe('/sessions/b');
    });
  });

  it('하는 중인 대화와 나를 기다리는 대화에는 여는 명령이 없다 — 창이 이미 열려 있다', async () => {
    talks = [talk('a', 1, { state: 'running', live: true }), talk('b', 2, { state: 'waiting', live: true, waiting: asking('b') }), talk('c', 3, { state: 'stuck', live: true, waiting: asking('c', { kind: 'stuck', cause: null }) })];
    await open();
    expect([text('.talks-state'), q('.talks-top button')]).toEqual(['ui:talks.running.why', null]);
    await click('이름 b');
    expect([text('.talks-waiting b'), text('.talks-waiting code'), text('.talks-state'), q('.answer')]).toEqual(['ui:now.ask.head-command', 'rm a', 'ui:today.waiting', null]);
    expect(text('.talks-row[aria-current] em')).toBe('ui:today.waiting');
    await click('이름 c');
    expect([text('.talks-waiting b'), text('.talks-state'), q('.talks-resume')]).toEqual(['ui:now.fail.head-going', 'ui:now.fail.why', null]);
  });

  it('창을 닫은 기록이 없는 대화에는 그 창을 닫은 뒤에 붙여 넣으라고 적는다', async () => {
    const failed = asking('a', { kind: 'stuck', cause: null, stopped: true });
    talks = [talk('a', 1, { state: 'stuck', waiting: failed }), talk('b', 2, { state: 'stopped' }), talk('c', 3, { state: 'ended' })];
    await open();
    expect([text('.talks-waiting b'), text('.talks-resume small')]).toEqual(['ui:now.fail.head', 'ui:mac.resume-note']);
    await click('이름 b');
    expect(text('.talks-resume small')).toBe('ui:mac.resume-note');
    await click('이름 c');
    expect(text('.talks-resume small')).toBe('ui:now.open-note');
  });

  it('답이 기록에 없으면 없다고만 하고, 남은 할 일은 답 밑에 적는다', async () => {
    turns = 2;
    talks = [talk('a', 1, { state: 'stopped', answer: null, rest: null }), talk('b', 2, { left: left('b', ['일본어', '중국어']) })];
    await open();
    expect(text('.talks-ends div:last-child p')).toBe('ui:talks.turn.no-answer');
    await click('이름 b');
    expect(text('.talks-ends small')).toBe('ui:talks.left.todo');
  });

  it('대화가 끝나거나 새로 열리면 다시 읽는다. 보던 줄은 그대로 골라져 있다', async () => {
    talks[0] = talk('a', 1, { state: 'running', live: true });
    await open();
    talks = [talk('n', 0), talk('a', 0), talk('b', 2)];
    await act(async () => useSSEStore.getState().applySessionUpdate({ session_id: 'a', action: 'ended', ended_at: NOW } as never));
    await settle(2_300);
    expect([names(), on(), q('.talks-state')]).toEqual([['이름 n', '이름 a', '이름 b'], '이름 a', null]);
  });

  it('정렬을 고르면 그 차례로 서고 기억한다. 보던 대화는 그대로다', async () => {
    await open();
    expect(on()).toBe('이름 a');
    talks = [talk('b', 2, { full: 0.82 }), talk('a', 1)];
    await click('ui:talks.sort.full');
    expect(useFrameStore.getState().talk).toBe('a');
    expect([names(), on(), asked.some((x) => x.includes('group=open&sort=full'))]).toEqual([['이름 b', '이름 a'], '이름 a', true]);
    expect([...container.querySelectorAll('.talks-row small')].map((e) => e.textContent)).toEqual(['82% · shop', 'shop · 1 min. ago']);
    expect([q('[aria-pressed=true]')?.textContent, localStorage.getItem('spyglass:talks-sort')]).toEqual(['ui:talks.sort.full', 'full']);
  });

  it('정렬을 바꾼 답이 온 그때 줄이 옛 자리에서 미끄러진다. 누른 때에는 움직이지 않는다', async () => {
    const slid: [string, unknown][] = [];
    const rowsIn = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('[data-slides]')];
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value(this: HTMLElement, [from]: Keyframe[]) {
      if (this.dataset.slides && from.transform) slid.push([this.dataset.slides, from.transform]);
      return { cancel: () => undefined };
    } });
    const boxes = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const at = rowsIn().indexOf(this as HTMLElement);
      return at < 0 ? new DOMRect(0, 0, 300, 600) : new DOMRect(0, at * 50, 300, 50);
    });
    try {
      await open();
      talks = [talk('b', 2, { full: 0.82 }), talk('a', 1)];
      const answer = vi.mocked(fetch).getMockImplementation()!;
      let release = (): void => undefined;
      vi.mocked(fetch).mockImplementation((input, init) => (String(input).includes('sort=full')
        ? new Promise((done) => { release = () => done(answer(input, init)); }) : answer(input, init)));
      await click('ui:talks.sort.full');
      expect([names(), slid]).toEqual([['이름 a', '이름 b'], []]);
      await act(async () => release());
      await settle();
      expect([names(), slid]).toEqual([['이름 b', '이름 a'], [['b', 'translate(0px, 50px)'], ['a', 'translate(0px, -50px)']]]);
    } finally {
      boxes.mockRestore();
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it('작은 그림의 색은 늘 하루의 다섯에서 온다. 그 값이 없거나 한 주를 골라 두었으면 따로 읽는다', async () => {
    const day = (): string[] => asked.filter((x) => x.startsWith('/api/picture/day'));
    await open();
    expect(day()).toEqual(['/api/picture/day?range=day']);
    asked.length = 0;
    const give = (range: 'day' | 'week') => act(async () => useFrameStore.setState((s) => ({ range, day: { ...s.day, value: { range, talks: ['a'] } as never } })));
    await give('day');
    await settle(0);
    expect(day()).toEqual([]);
    await give('week');
    await settle(0);
    expect(day()).toEqual(['/api/picture/day?range=day']);
    act(() => useFrameStore.setState(FRAME_START));
  });

  it('접은 묶음은 수만 보이고, 펼칠 때 읽는다. 없는 묶음은 줄도 없다', async () => {
    await open();
    expect([...container.querySelectorAll('.talks-fold')].map((e) => e.textContent)).toEqual(['ui:talks.fold.once1']);
    expect(asked.some((x) => x.includes('group=once'))).toBe(false);
    await click('ui:talks.fold.once');
    expect(names()).toEqual(['이름 a', '이름 b', '이름 o']);
    await click('이름 o');
    expect([on(), names().length]).toEqual(['이름 o', 3]);
  });

  it('일하는 도중의 말은 그 자리에 서고, 끝에는 답이 없다고 적는다', async () => {
    const step = (id: string, at: number) => ({ id, at, kind: 'run' as const, name: id, ms: 1000, error: null });
    midway = { answer: null, midway: { at: NOW + 2, text: '하나만 남았습니다' }, steps: [step('앞', NOW + 1), step('뒤', NOW + 3)] };
    await open('/sessions/a');
    expect([...container.querySelectorAll('.talks-way .step, .talks-way .none')].map((e) => e.querySelector('.talks-did > span')?.textContent ?? e.textContent)).toEqual(['앞', '하나만 남았습니다', '뒤', 'ui:talks.turn.no-answer']);
  });

  const did = (id: string, at: number) => ({ id, at: NOW + at, kind: 'run' as const, name: id, ms: 1000, error: null });
  const way = (): string[] => [...container.querySelectorAll('.talks-way :is(.ask, .step, .notices, .none, .answer)')].map((e) => e.querySelector('.talks-did > span, .say')?.textContent ?? e.querySelector('button')?.textContent ?? e.textContent!);

  it('일하는 사이에 온 알림은 그 자리에 한 줄이다. 누르면 첫 줄이 다섯까지 펴지고, 가리는 중에는 펴지지 않는다', async () => {
    turns = 3;
    midway = { to: 1, next: null, steps: [did('앞', 1), did('뒤', 9)], notices: Array.from({ length: 7 }, (_, i) => ({ at: NOW + 2 + i, text: `알림 ${i}` })) };
    await open('/sessions/a/all/t1');
    expect(way()).toEqual(['장바구니 합계가 틀려 t1', '앞', 'ui:talks.turn.notices', '뒤', '할인을 두 번 뺍니다 t1']);
    await click('ui:talks.turn.notices');
    expect([...container.querySelectorAll('.notices p')].map((e) => e.textContent!.replace(/^.*(?=알림)/, ''))).toEqual(['알림 0', '알림 1', '알림 2', '알림 3', '알림 4', 'ui:talks.turn.cut']);
    act(() => setPrivacyMask(true));
    expect([q('.notices button'), container.textContent!.includes('알림 0')]).toEqual([null, false]);
    act(() => setPrivacyMask(false));
  });

  it('이어 보낸 내 말은 보낸 자리에 모두 서고 답은 마지막 말 아래에 한 번이다. 앞의 말에는 답으로 가는 줄이 있다', async () => {
    turns = 2;
    midway = { index: 1, to: 2, prev: null, next: null, asks: [{ turnId: 't1', at: NOW, text: '첫 말' }, { turnId: 't2', at: NOW + 5, text: '둘째 말' }], steps: [did('앞', 1), did('뒤', 9)], answer: '둘 다 했습니다' };
    await open('/sessions/a/all/t2');
    expect(way()).toEqual(['첫 말', '앞', '둘째 말', '뒤', '둘 다 했습니다']);
    expect([container.querySelectorAll('.below').length, q('.below')!.closest('.talks-part')!.textContent!.includes('첫 말')]).toEqual([1, true]);
    expect([text('.talks-nav h2'), q('[data-opened] .say')?.textContent, text('.talks-facts')!.includes('ui:talks.fact.used-together')]).toEqual(['ui:talks.turn.span', '둘째 말', true]);
    expect([...container.querySelectorAll('.ask .kit-btn')].map((e) => e.textContent)).toEqual(['ui:talks.turn.copy-ask', 'ui:talks.turn.copy-ask']);
  });

  const ENDS: Array<[string, Partial<TalkTurn>, string]> = [
    ['글 없이 일만 하고 끝남', { end: 'done' }, 'ui:talks.turn.worked'],
    ['일도 답도 없이 끝남', { end: 'done', steps: [] }, 'ui:talks.turn.no-answer'],
    ['오류로 끝남', { end: 'failed', error: 'API Error: 529' }, 'ui:talks.turn.failedAPI Error: 529'],
    ['내가 멈춤', { end: 'stopped' }, 'ui:talks.turn.stopped'],
    ['끝남 표시가 없음', { end: null }, 'ui:talks.turn.no-answer'],
  ];
  it.each(ENDS)('답이 없으면 까닭을 아는 데까지만 적는다: %s', async (_, end, words) => {
    turns = 2;
    midway = { answer: null, ...end };
    await open('/sessions/a/all/t1');
    expect(text('.none')).toBe(words);
  });

  it('답하기 전에 다음 요청을 보냈고 이어졌는지 모르면 다음 요청으로 간다', async () => {
    turns = 2;
    midway = { end: 'next', answer: null };
    await open('/sessions/a/all/t1');
    expect([text('.none span'), q('.below')]).toEqual(['ui:talks.turn.asked-next', null]);
    await act(async () => q('.none button')!.click());
    await settle();
    expect(here).toBe('/sessions/a/all/t2');
  });

  it('보던 요청에 알림이 끼고 답이 와도 보던 자리 그대로다. 펴 둔 것도 접히지 않는다', async () => {
    const more = async (n: number, now: Partial<TalkTurn>): Promise<void> => {
      turns = n;
      midway = now;
      await act(async () => useSSEStore.setState((s) => ({ resyncs: s.resyncs + 1 })));
      await settle();
    };
    const panels = usePanelsStore.getState();
    const many = Array.from({ length: 14 }, (_, i) => did(`일 ${i}`, i + 1));
    talks[0] = talk('a', 1, { state: 'running', live: true });
    turns = 2;
    midway = { end: null, answer: null, next: null, steps: many };
    await open('/sessions/a/all/t2');
    expect(text('.none[data-working]')).toBe('ui:talks.running.why');
    await click('ui:talks.turn.rest');
    act(turnOnFollow);
    q('.talks-body')!.scrollTop = 30;
    await more(3, { end: null, answer: null, next: null, index: 2, steps: many, notices: [{ at: NOW + 20, text: '알림' }] });
    await more(3, { answer: '다 했습니다', next: null, index: 2, steps: many, notices: [{ at: NOW + 20, text: '알림' }] });
    expect([here, q('.talks-new'), q('.talks-body')!.scrollTop, container.querySelectorAll('.step').length, text('.answer .say')]).toEqual(['/sessions/a/all/t2', null, 30, 14, '다 했습니다']);
    act(() => usePanelsStore.setState(panels, true));
  });

  it('내 요청이 기록에 없는 대화는 남은 사용량과 도구를 말한다. 아무것도 없을 때에만 없다고 한다', async () => {
    turns = 0;
    others = { bare: talk('bare', 5, { name: null, lastAsk: null, tellingAsk: null }) };
    tools = [{ key: 'read', kind: 'read', name: null, calls: 2, failed: 0, ms: 10, turns: [] }, { key: 'run', kind: 'run', name: null, calls: 11, failed: 0, ms: 5, turns: [] }, { key: 'use Made', kind: 'use', name: 'Made', calls: 1, failed: 0, ms: 0, turns: [] }];
    await open('/sessions/bare');
    expect(text('h1')).toBe('ui:talks.file.no-ask');
    const seen = text('.talks-facts')!;
    expect(['ui:talks.fact.used', 'ui:talks.step.run', 'ui:talks.step.read', 'Made'].map((x) => seen.indexOf(x)).every((at, i, all) => at >= 0 && at > (all[i - 1] ?? -1))).toBe(true);
  });
  it('내 요청도 남은 것도 없으면 기록이 없다고 한다', async () => {
    turns = 0;
    others = { bare: talk('bare', 5) };
    await open('/sessions/bare');
    expect(text('.talks-body h2')).toBe('ui:talks.gone.head');
  });

  it('이름이 겹치는 대화를 열면 머리의 이름도 목록과 같다', async () => {
    talks = [talk('a', 1, { name: '시작하자' }), talk('b', 2, { name: '시작하자' })];
    await open('/sessions/b');
    expect([names(), on(), text('h1')]).toEqual([['가를 말 a', '가를 말 b'], '가를 말 b', '가를 말 b']);
  });

  it('짧은 대화의 긴 첫 요청은 접혀 있고 누르면 펴진다. 긴 대화에서 골라 연 요청은 접지 않는다', async () => {
    const tall = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(90);
    await open('/sessions/a');
    expect(q('.ask .say')!.dataset.short).toBe('true');
    await click('ui:talks.turn.whole-ask');
    expect([q('.ask .say')!.dataset.short, container.textContent!.includes('ui:talks.turn.whole-ask')]).toEqual([undefined, false]);
    turns = 2;
    await act(async () => go('/sessions/b/all/t1'));
    await settle();
    expect(q('.ask .say')!.dataset.short).toBeUndefined();
    tall.mockRestore();
  });

  describe('파일의 코드 변경 이력을 여는 동안의 패널', () => {
    const FILE = '/find?file=%2Fshop%2Fcart.ts';
    const panels = usePanelsStore.getState();
    const from = (path: string, state: unknown = null): { state: unknown } => ({ state: { from: { path, state } } });
    const leave = async (path: string, to: { state: unknown }): Promise<void> => {
      asked = [];
      await act(async () => (go as ReturnType<typeof useNavigate>)(path, to));
      await settle();
    };
    /** 패널이 물은 대화와 차례. */
    const wanted = (): string[] => [...new Set(asked.map((u) => new URL(u, 'http://x').searchParams).flatMap((q) => [q.get('id'), q.get('session_id'), q.get('turn_id')]).filter((x): x is string => x !== null))];
    const shell = <AppShell><AppRoutes /></AppShell>;
    beforeEach(() => {
      vi.stubGlobal('EventSource', class { addEventListener(): void {} removeEventListener(): void {} close(): void {} });
      talks = [talk('a', 1), talk('b', 2), talk('c', 3)];
      turns = 3;
      usePanelsStore.setState({ on: { talk: ['tools', 'sent'] } });
    });
    afterEach(() => act(() => { usePanelsStore.setState(panels, true); chooseProject(null); }));

    it('온 대화와 차례를 그대로 두고, 목록의 첫 대화를 묻지 않는다. 이력에서 이력을 열어도 같고, 닫으면 온 자리다', async () => {
      await open('/sessions/b/all/t2', shell);
      const first = asked.find((u) => u.startsWith('/api/proxy-requests/first'));
      expect(first).toBe('/api/proxy-requests/first?session_id=b&turn_id=t2');
      await leave(FILE, from('/sessions/b/all/t2'));
      expect([useFrameStore.getState().talk, wanted()]).toEqual(['b', []]);
      await leave('/find?file=%2Fshop%2Fsum.ts', from(FILE, from('/sessions/b/all/t2').state));
      expect([useFrameStore.getState().talk, wanted()]).toEqual(['b', []]);
      await click('ui:now.close');
      await click('ui:now.close');
      expect([here, useFrameStore.getState().talk]).toEqual(['/sessions/b/all/t2', 'b']);
    });

    it('찾은 줄에서 열었으면 그 줄의 대화다. 닫으면 찾던 줄로 간다', async () => {
      hits = { rows: [found('mine'), found('mine', { id: 'mine:2', sessionId: 'c' })] };
      const row = '/find?q=%ED%95%A9%EA%B3%84&row=mine%3A2';
      await open(row, shell);
      expect(useFrameStore.getState().talk).toBe('c');
      await leave(FILE, from(row));
      expect([useFrameStore.getState().talk, wanted()]).toEqual(['c', []]);
      await click('ui:now.close');
      expect([here, useFrameStore.getState().talk]).toEqual([row, 'c']);
    });

    it('어느 대화에서 왔는지 모르면 고르라고 하고 아무 대화도 묻지 않는다', async () => {
      useFrameStore.setState({ talk: 'c' }); // 전에 보던 대화
      await open(FILE, shell);
      expect([useFrameStore.getState().talk, wanted()]).toEqual([null, []]);
      expect(container.textContent).toContain('ui:panels.pick');
      await click('ui:now.close');
      expect([here, useFrameStore.getState().talk]).toEqual(['/sessions', 'a']);
      await leave(FILE, from('/now'));
      expect([useFrameStore.getState().talk, wanted()]).toEqual([null, []]);
    });
  });

  it('목록에 없는 대화도 주소로 열린다', async () => {
    others = { w: talk('w', 50) };
    await open('/sessions/w');
    expect([on(), text('h1')]).toEqual(['이름 w', '이름 w']);
  });
  it('기록에 없는 대화의 주소면 다른 대화를 대신 보이지 않는다', async () => {
    await open('/sessions/nope');
    expect([on(), text('.talks-body h2'), names().length]).toEqual([undefined, 'ui:talks.gone.head', 2]);
    await click('이름 a');
    expect(text('h1')).toBe('이름 a');
  });
  it('그 대화를 읽지 못했으면 다시 시도할 수 있다', async () => {
    failing = 'id=a';
    await open('/sessions/a');
    expect(text('.talks-body h2')).toBe('ui:now.down.head');
    failing = '';
    await click('ui:now.down.button');
    expect(text('.answer .say')).toBe('할인을 두 번 뺍니다 t1');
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
    expect(text('.talks-fold')).toBe('ui:talks.filling');
    talks = [];
    await click('ui:talks.filling');
    expect(text('.talks-none b')).toBe('ui:talks.filling');
  });

  it('읽지 못하면 다시 시도할 수 있다', async () => {
    fail = true;
    await open();
    expect(text('.talks-none b')).toBe('ui:now.down.head');
    fail = false;
    await click('ui:now.down.button');
    expect(names()).toHaveLength(2);
  });

  it('찾기 — 칸을 잃지 않고 찾은 줄의 차례를 바로 편다. 지우면 보던 대화로 돌아온다', async () => {
    hits = { rows: [found('mine')] };
    turns = 3;
    await open('/sessions/b');
    const input = q('input');
    await type('합계');
    expect(q('input')).toBe(input);
    expect(here).toBe(`/find?${new URLSearchParams({ q: '합계' }).toString()}`);
    expect([names(), text('.answer .say'), text('.ask mark')]).toEqual([['장바구니 합계가 틀려'], '할인을 두 번 뺍니다 t3', '합계']);
    await click('ui:talks.turn.copy-answer');
    expect(copied).toHaveBeenCalledWith('할인을 두 번 뺍니다 t3');
    await click('ui:talks.turn.close');
    expect([q('.talks-way'), names().length]).toEqual([null, 1]);
    await type('');
    expect([here, on()]).toEqual(['/sessions/b', '이름 b']);
  });
  it('찾기 — 종류마다의 수를 보이고, 내 말에 없으면 있는 종류로 연다', async () => {
    hits = { rows: [found('file', { path: 'a/cart.ts', text: 'a/cart.ts', mark: [2, 4] }), found('decision', { text: '합계는 어디에 둘까요? → 맨 위' })] };
    await open('/find?q=합계');
    const kinds = (): string[] => [...container.querySelectorAll('.talks-kinds button')].map((e) => e.textContent!);
    expect([kinds(), names()]).toEqual([['ui:talks.found.kind.mine 0', 'ui:talks.found.kind.answer 0', 'ui:talks.found.kind.decision 1', 'ui:talks.found.kind.file 1'], ['합계는 어디에 둘까요? → 맨 위']]);
    await click('ui:talks.found.kind.file');
    expect([names(), new URLSearchParams(here.split('?')[1]).get('kind')]).toEqual([['cart.ts'], 'file']);
  });

  describe('프로젝트로 좁히기', () => {
    const last = (path: string): URLSearchParams => new URL(asked.findLast((x) => x.startsWith(`${path}?`))!, 'http://x').searchParams;
    beforeEach(() => {
      talks = [talk('a', 1), talk('b', 2, { project: 'blog' }), talk('c', 3, { project: 'blog' })];
      hits = { project: 'blog', rows: [found('mine')] };
    });

    afterEach(() => act(() => chooseProject(null)));

    it('이름을 치면 맨 위에 나오지만 저절로 좁히지 않는다. 고르면 좁혀지고 칸이 빈다', async () => {
      await open();
      await type('blo');
      expect([text('.talks-found'), names(), on(), here]).toEqual(['blogui:talks.project.button', ['장바구니 합계가 틀려'], '장바구니 합계가 틀려', '/find?q=blo']);
      await click('blog');
      expect([names(), on(), here, q<HTMLInputElement>('input')!.value]).toEqual([['이름 b', '이름 c'], '이름 b', '/sessions', '']);
      await click('이름 c');
      expect([names(), here]).toEqual([['이름 b', '이름 c'], '/sessions/c']);
    });

    it('창 머리에서 고르면 그 프로젝트의 첫 대화부터 보이고, 찾기도 그 안에서만 한다. 풀면 모두다', async () => {
      await open('/sessions/a');
      await act(async () => chooseProject('blog'));
      await settle();
      expect([names(), on(), here]).toEqual([['이름 b', '이름 c'], '이름 b', '/sessions']);
      await type('합계');
      expect([last('/api/find').get('q'), last('/api/find').get('project')]).toEqual(['합계', 'blog']);
      await act(async () => chooseProject(null));
      await settle();
      expect([last('/api/find').get('project'), new URLSearchParams(here.split('?')[1]).get('q')]).toEqual([null, '합계']);
      await type('');
      expect([names().length, here]).toEqual([3, '/sessions']);
    });

    it('이름이 맞는 프로젝트만 있으면 없다고 하지 않는다', async () => {
      hits = { project: 'blog', rows: [] };
      await open('/find?q=blog');
      expect(q('.talks-none')).toBeNull();
      await click('ui:talks.project.button');
      expect(names()).toEqual(['이름 b', '이름 c']);
    });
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
  it('한글을 치다가 메뉴를 누르면 그 화면에 남고, 돌아와도 치던 말로 찾지 않는다', async () => {
    await open('/sessions/a', <AppRoutes />);
    await composeAndLeave('합계');
    await act(async () => go('/docs/7'));
    await settle(320);
    expect(here).toBe('/docs/7');
    await act(async () => go('/sessions/a'));
    await settle(320);
    expect([here, q<HTMLInputElement>('.talks input')!.value]).toEqual(['/sessions/a', '']);
  });
  it('낱말 사이를 띄우고 쉬어도 띄어 쓴 것이 남는다', async () => {
    hits = { rows: [found('mine')] };
    await open('/sessions/a');
    await type('합계 ');
    expect([here, q<HTMLInputElement>('input')!.value]).toEqual([`/find?${new URLSearchParams({ q: '합계' }).toString()}`, '합계 ']);
  });

  it('지난 기록을 담는 동안에는 없다고 하지 않는다', async () => {
    hits = { rows: [], filling: true };
    await open('/find?q=합계');
    expect([text('.talks-none b'), q('.talks-none p')]).toEqual(['ui:talks.filling', null]);
  });
  it('찾은 것이 없으면 언제부터 찾았는지 말한다', async () => {
    await open('/find?q=합계');
    expect([text('.talks-none b'), text('.talks-none p')]).toEqual(['ui:talks.none.head', 'ui:talks.none.todo']);
  });

  it('가리기가 켜지면 업무 글이 하나도 없고, 글로 찾지 않는다. 왜 못 찾는지 적는다', async () => {
    act(() => setPrivacyMask(true));
    talks = [talk('a'), talk('b', 2, { state: 'running', live: true }), talk('c', 3, { state: 'stopped' })];
    await open('/find?q=합계');
    expect(asked.some((x) => x.startsWith('/api/find'))).toBe(false);
    expect([q('input'), text('.talks-masked')]).toEqual([null, 'ui:talks.masked']);
    for (const n of [1, 3]) {
      turns = n;
      for (const i of [0, 1, 2]) {
        await act(async () => container.querySelectorAll<HTMLElement>('.talks-row')[i].click());
        await settle();
        expect(container.textContent).not.toMatch(/이름 |답 [abc]|마지막 [abc]|둘째 문장|shop|장바구니|할인|cart|파일이 없습니다/);
      }
    }
  });
});
