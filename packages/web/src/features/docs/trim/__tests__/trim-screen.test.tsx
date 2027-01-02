/** trim-screen.test.tsx — 「다듬기」의 패널 둘과 장면. 번역을 읽지 않아 글은 열쇠로 온다. 값은 지어낸 것이다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { Trim } from '@spyglass/types';
import { setPrivacyMask } from '../../../../lib/privacy-mask';
import { useThemeStore } from '../../../../themes/theme-store';
import { onPanels, togglePanel, usePanelsStore } from '../../../../components/panels/panels-store';
import { initialSSEState, useSSEStore } from '../../../../stores/sse-store';
import { watchSlides } from '../../../../test-support/slid-rows';
import { openRoom } from '../../../../test-support/theme-room';
import { trimAfter, trimNone, trimTwelve, trimUsual, trimWanted } from '../../../../test-support/trim-fixture';
import { DocsScreen } from '../../DocsScreen';
import { keptSift } from '../../docs-sift';
import { TrimPanel } from '../TrimPanel';
import { TrimBody } from '../TrimScreen';
import { resetTrim, useTrimRead, useTrimStore } from '../use-trim';

let answer: Trim | null;
let canPut: boolean;
let sent: unknown[];
let copied: string | null;
let root: Root;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  [answer, canPut, sent, copied] = [trimUsual, true, [], null];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    // 답은 누른 모습이 한 번 그려진 뒤에 온다
    if (init?.method === 'POST') { sent.push([url, JSON.parse(String(init.body))]); await new Promise((next) => { setTimeout(next, 0); }); return new Response('{}', { status: canPut ? 200 : 500 }); }
    const data = String(url).startsWith('/api/trim') ? answer : null;
    return new Response(JSON.stringify({ success: data !== null, data }), { status: data === null ? 500 : 200 });
  }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
  useSSEStore.setState(initialSSEState);
  localStorage.clear();
  resetTrim();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  useThemeStore.setState({ chosen: null, shown: null });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const Panel = ({ of }: { of: 'todo' | 'done' }): ReactElement => <TrimPanel of={of} go={useNavigate()} />;
// 화면 없이 패널만 볼 때는 화면이 읽는 것을 대신 읽는다.
const TodoPanel = (): ReactElement => { useTrimRead(); return <Panel of="todo" />; };
const DonePanel = (): ReactElement => { useTrimRead(); return <Panel of="done" />; };
const Where = (): ReactElement => { const { pathname, search } = useLocation(); return <i id="where">{pathname + search}</i>; };
const settle = () => act(async () => { await new Promise((next) => { setTimeout(next, 0); }); });
const render = async (node: ReactElement, at = '/docs?view=trim') => {
  await act(async () => { root.render(<MemoryRouter initialEntries={[at]}>{node}<Where /></MemoryRouter>); });
  await settle();
};
const all = (query: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(query)];
const names = (): string[] => all('.trim-row > b:first-child').map((b) => b.textContent!);
const button = (text: string, from: ParentNode = host): HTMLElement => [...from.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent!.includes(text))!;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(); };

describe('속을 아직 받지 못했을 때', () => {
  it('값은 기다리지 않고 읽고, 그동안은 값을 기다릴 때와 같은 모습이다. 받으면 그 자리에 선다', async () => {
    openRoom();
    let come = (): void => {};
    vi.spyOn(TrimBody, 'came').mockReturnValue(false);
    vi.spyOn(TrimBody, 'preload').mockReturnValue(new Promise((done) => { come = done; }));
    await render(<DocsScreen />);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith('/api/trim'))).toBe(true);
    expect([all('.trim[data-season] > .trim-stage > .trim-lead').length, host.querySelector('.kit-big')]).toEqual([1, null]);
    await vi.waitFor(() => expect(host.querySelector('.trim-lead [role=status]')!.textContent).toBe('ui:panels.reading'));
    await act(async () => come());
    await vi.waitFor(() => expect(host.querySelector('.trim-lead .kit-big')).not.toBeNull());
    expect(host.querySelector('[role=status]')).toBeNull();
  });
});

describe('한 답', () => {
  it('세는 중에 답이 바뀌어도 머리와 패널이 저마다 읽지 않는다', async () => {
    const few = { ...trimTwelve, items: trimTwelve.items.slice(0, 3), waiting: true };
    let asked = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const ours = String(url).startsWith('/api/trim');
      if (ours) asked += 1;
      return new Response(JSON.stringify({ success: ours, data: ours ? (asked === 1 ? few : trimTwelve) : null }), { status: ours ? 200 : 500 });
    }));
    await render(<><DocsScreen /><Panel of="todo" /></>);
    expect([asked, names().length, button('ui:trim.rest')]).toEqual([1, 3, undefined]);
    await act(async () => { useTrimStore.setState({ moves: 1 }); });
    await settle();
    expect([asked, names().length, button('ui:trim.rest') !== undefined]).toEqual([2, 5, true]);
  });
});

describe('문서를 세지 못했을 때', () => {
  const lead = (): string => host.querySelector('.trim-lead')!.textContent!;
  const reread = async () => { await act(async () => { useTrimStore.setState(({ moves }) => ({ moves: moves + 1 })); }); await settle(); };

  it('다른 후보가 있으면 머리에서 말하고, 다시 시도하는 동안 후보와 나무가 남는다', async () => {
    openRoom();
    answer = { ...trimUsual, gap: 'failed' };
    await render(<><DocsScreen /><Panel of="todo" /></>);
    const before = names();
    expect(lead()).toContain('ui:trim.count');
    expect(lead()).toContain('ui:unread.head');
    answer = { ...trimUsual, waiting: true };
    act(() => button('ui:load-failed.retry').click());
    expect(names()).toEqual(before);
    await settle();
    expect(lead()).toContain('ui:docs-home.filling');
    answer = trimUsual;
    await reread();
    expect(lead()).not.toContain('ui:unread.head');
    expect(names()).toEqual(before);
  });
  it('후보가 없어도 없다고 하지 않고, 패널을 닫아도 머리에서 다시 시도한다', async () => {
    openRoom();
    answer = { ...trimNone, gap: 'failed' };
    await render(<DocsScreen />);
    expect(host.querySelector('.trim-lead h1')!.textContent).toBe('ui:unread.head');
    expect(host.textContent).not.toContain('ui:trim.none');
    answer = trimNone;
    await press(button('ui:now.down.button', host.querySelector('.trim-lead')!));
    expect(host.querySelector('.trim-lead h1')!.textContent).toBe('ui:trim.none');
  });
  it('누르지 않았는데 서버가 또 세는 동안에는 못 셌다는 말이 그대로 있고, 세면 사라진다', async () => {
    openRoom();
    answer = { ...trimNone, gap: 'failed' };
    await render(<DocsScreen />);
    for (const next of [{ ...trimNone, waiting: true }, { ...trimNone, gap: 'failed' as const }, { ...trimNone, waiting: true }]) {
      answer = next;
      await reread();
      expect(host.querySelector('.trim-lead h1')!.textContent).toBe('ui:unread.head');
    }
    answer = trimNone;
    await reread();
    expect(host.querySelector('.trim-lead h1')!.textContent).toBe('ui:trim.none');
  });
  it('좁은 창은 머리 아래에 목록이 서므로 머리만 말한다', async () => {
    openRoom();
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(max-width: 1099px)', addEventListener() {}, removeEventListener() {} }));
    for (const [gap, word] of [['failed', 'ui:unread.head'], ['unread', 'ui:trim.gap-unread']] as const) {
      answer = { ...trimNone, gap };
      await render(<DocsScreen key={gap} />);
      await reread();
      expect(lead()).toContain(word);
      expect(host.querySelector('.trim-under')!.textContent).not.toContain(word);
    }
  });
  it('다듬은 것이 있으면 머리는 그것을 말하고 못 읽은 것을 아래에 적는다', async () => {
    openRoom();
    answer = { ...trimAfter, items: [], gap: 'unread' };
    await render(<DocsScreen />);
    expect(host.querySelector('.trim-lead h1')!.textContent).toBe('ui:trim.saved');
    expect(lead()).toContain('ui:trim.gap-unread-note');
  });
});

describe('다듬을 것', () => {
  it('서버의 차례대로 다섯을 보이고 첫 것이 펴진다. 나머지는 수로 적고 누르면 모두 보인다', async () => {
    answer = trimTwelve;
    await render(<TodoPanel />);
    expect(names()).toEqual(trimTwelve.items.slice(0, 5).map((i) => i.name));
    expect(all('[data-open] .trim-row > b:first-child').map((b) => b.textContent)).toEqual([trimTwelve.items[0].name]);
    await press(button('ui:trim.rest'));
    expect(names()).toEqual(trimTwelve.items.map((i) => i.name));
  });
  it('읽지 못한 문서가 있으면 단추 없이 그렇다고만 말한다', async () => {
    answer = { ...trimNone, gap: 'unread' };
    await render(<TodoPanel />);
    expect(host.textContent).toContain('ui:trim.gap-unread-note');
    expect(host.textContent).not.toContain('ui:trim.none');
    expect(button('ui:load-failed.retry')).toBeUndefined();
  });
  it('복사하면 글이 담기고 아직 바뀐 것이 없다고 말한다', async () => {
    answer = { ...trimUsual, items: trimUsual.items.filter((i) => i.name === 'compost-guide') }; // 첫 것은 펴져 있다
    await render(<TodoPanel />);
    await press(button('ui:talks.turn.copy-ask'));
    expect(copied).toBe('ui:trim.ask-doc');
    expect(host.textContent).toContain('ui:trim.copied-note');
    expect(sent).toEqual([]);
  });
  it('제외하면 바로 빠지고 되돌리면 돌아온다. 저장하지 못하면 제자리에 남고 알린다', async () => {
    await render(<TodoPanel />);
    const [first] = trimUsual.items;
    await press(button('ui:trim.leave-out'));
    expect(sent).toEqual([['/api/trim/excluded', { key: first.key, on: true }]]);
    expect(names()).not.toContain(first.name);
    canPut = false;
    const [next] = names();
    await press(button('ui:trim.leave-out'));
    expect(names()).toContain(next);
    expect(host.textContent).toContain('ui:again.failed');
    canPut = true;
    const row = all('.trim-pair').find((p) => p.textContent!.startsWith(first.name))!;
    await press(button('ui:pane.undo', row));
    expect(names()).toContain(first.name);
  });
  it('제외하면 남은 줄과 그 밑의 것이 미끄러지고, 되돌리면 사이에 끼어 바로 바뀐다. 고르기만 하면 움직이지 않는다', async () => {
    answer = { ...trimTwelve, items: trimTwelve.items.slice(0, 5) };
    await render(<TodoPanel />);
    const { slid, stop } = watchSlides();
    try {
      await press(all('.trim-row')[1]);
      expect(slid).toEqual([]);
      const keys = [...answer.items, ...answer.excluded].map((i) => i.key).sort();
      const [first, , third] = answer.items.map((i) => String(keys.indexOf(i.key)));
      await press(all('.trim-row')[0]);
      await press(button('ui:trim.leave-out'));
      expect(slid).toEqual(expect.arrayContaining([third, 'foot']));
      expect(slid).not.toContain(first);
      slid.length = 0;
      await press(button('ui:pane.undo'));
      expect([names().length, slid]).toEqual([5, []]);
    } finally { stop(); }
  });
  it('저장하지 못하면 그것이 펴진 채로 까닭이 보인다. 다섯 밖의 것과 하나뿐이던 되돌리기도 그렇다', async () => {
    answer = { ...trimTwelve, excluded: trimUsual.excluded.slice(0, 1) };
    canPut = false;
    const far = trimTwelve.items[8];
    useTrimStore.setState({ pick: far.key });
    await render(<TodoPanel />);
    expect(names()).toHaveLength(6);
    await press(button('ui:trim.leave-out', all('[data-open]')[0]));
    expect(all('[data-open]').map((c) => c.querySelector('b')!.textContent)).toEqual([far.name]);
    expect(all('[data-open]')[0].textContent).toContain('ui:again.failed');
    const undo = () => all('details').find((d) => d.textContent!.includes('ui:pane.undo')) as HTMLDetailsElement;
    const was = undo();
    was.open = true;
    await press(button('ui:pane.undo', was));
    const fold = undo();
    expect(fold).not.toBe(was);
    const line = fold.querySelector('.trim-pair')!;
    expect([fold.open, line.textContent!.includes('ui:again.failed'), line.firstElementChild!.textContent]).toEqual([true, true, trimUsual.excluded[0].name]);
  });
  it('열린 대화는 모두 글로도 읽힌다', async () => {
    const talks = Array.from({ length: 10 }, (_, i) => ({ session_id: `s${i}`, name: i === 9 ? null : `대화 ${i}`, state: 'normal' as const }));
    answer = { ...trimUsual, talks: talks as Trim['talks'] };
    await render(<TodoPanel />);
    const list = all('.trim-twigs').at(-1)!;
    expect(list.querySelector('b')!.textContent).toBe('ui:trim.key-talk 10');
    expect(list.querySelectorAll('p')).toHaveLength(10);
    expect(list.textContent).toContain('대화 8');
  });
  it('기록이 모자라 가리지 못할 때는 없다고 하지 않는다', async () => {
    answer = { ...trimNone, unused_from: '2026-06-01' };
    await render(<TodoPanel />);
    expect(host.textContent).toContain('ui:trim.young');
    expect(host.textContent).not.toContain('ui:trim.none');
  });
  it('대화는 복사하지 않고 연다', async () => {
    answer = { ...trimUsual, items: trimUsual.items.filter((i) => i.kind === 'long-talk') };
    await render(<TodoPanel />);
    expect(button('ui:talks.turn.copy-ask')).toBeUndefined();
    await press(button('ui:frame.open-talk'));
    expect(host.querySelector('#where')!.textContent).toBe('/sessions/s-long');
  });
  it('문서의 상세로 가는 줄은 스킬, 에이전트, 명령에만 있다', async () => {
    for (const item of trimUsual.items) {
      answer = { ...trimUsual, items: [item], excluded: [] };
      await act(async () => { root.render(null); });
      resetTrim();
      await render(<TodoPanel />);
      expect(button('ui:docs-panels.open-doc') !== undefined, item.kind).toBe(item.kind === 'unused-doc');
    }
  });
  it('뺀 수의 [목록 보기]는 「최근 30일에 사용되지 않음」으로 거른 목록을 연다', async () => {
    await render(<TodoPanel />);
    await press(button('ui:trim.open-list'));
    expect(host.querySelector('#where')!.textContent).toBe('/docs');
    expect(keptSift()).toMatchObject({ kind: 'all', show: 'unused' });
  });
  it('이름을 가리면 이름, 문장, 경로가 보이지 않고 복사할 수 없다', async () => {
    setPrivacyMask(true);
    for (const item of trimUsual.items) {
      answer = { ...trimUsual, items: [item], excluded: [] };
      await act(async () => { root.render(null); });
      resetTrim();
      await render(<TodoPanel />);
      const shown = host.innerHTML;
      for (const secret of [item.name, item.place, ...(item.kind === 'repeated-rule' ? item.why.sentences : [])]) if (secret) expect(shown, item.kind).not.toContain(secret);
      expect(button('ui:talks.turn.copy-ask')).toBeUndefined();
    }
  });
});

describe('다듬은 것', () => {
  it('다시 찾은 것이 먼저 서고, 겹친 문장에는 상태와 되돌리기가 없다', async () => {
    answer = trimWanted;
    await render(<DonePanel />);
    const rows = all('.trim-done');
    expect(rows[0].textContent).toContain('ui:trim.need');
    const cut = rows.find((r) => r.textContent!.includes('ui:trim.how-cut'))!;
    expect(cut.textContent).not.toMatch(/ui:trim\.(quiet|need|restore)/);
    expect(cut.textContent).toContain('−60');
    expect(rows.filter((r) => r.textContent!.includes('ui:trim.restore'))).toHaveLength(2);
  });
});

/** jsdom 은 크기를 모른다. 그림 칸은 1400x800, 이름표는 90x26 이고 풀이는 그 바닥에 있다. */
const giveSizes = (): void => {
  const of = (name: 'offsetWidth' | 'offsetHeight' | 'offsetTop', size: (el: HTMLElement) => number) => vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: HTMLElement) { return size(this); });
  of('offsetWidth', (el) => (el.tagName === 'CANVAS' ? 1400 : el.dataset.name ? 90 : 240));
  of('offsetHeight', (el) => (el.tagName === 'CANVAS' ? 800 : el.dataset.name ? 26 : 60));
  of('offsetTop', (el) => (el.classList.contains('trim-keys') ? 740 : 40));
};

describe('장면', () => {
  beforeEach(() => {
    openRoom();
    // 넓은 창
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  });

  it('테마의 색을 읽기 전에는 그리지 않는다', async () => {
    giveSizes();
    useThemeStore.setState({ chosen: 'landscape', shown: null });
    await render(<DocsScreen />);
    expect(host.querySelector('.trim h1')!.textContent).toBe('ui:trim.count');
    expect(all('button.trim-mark').every((el) => el.style.visibility === 'hidden')).toBe(true);
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
  });
  it('이름표를 누르면 그것이 펴지고, 닫아 둔 패널이면 켜진다', async () => {
    giveSizes();
    useThemeStore.setState({ chosen: 'landscape', shown: { name: 'landscape', pictures: {} as never } });
    await render(<DocsScreen />);
    const marks = all('button.trim-mark').filter((el) => el.style.visibility !== 'hidden');
    expect(marks.length).toBeGreaterThan(2);
    const item = trimUsual.items.find((i) => i.name === marks.at(-1)!.textContent)!;
    const isOn = () => onPanels(usePanelsStore.getState(), 'trim').some((p) => p.id === 'trim-todo');
    if (isOn()) togglePanel('trim', 'trim-todo');
    expect(isOn()).toBe(false);
    await press(marks.at(-1)!);
    expect(useTrimStore.getState().pick).toBe(item.key);
    expect(isOn()).toBe(true);
  });
  it('「기타」를 펴도, 그 안의 것을 골라도 고른 것이 그림에 있다. 보이는 것을 고르면 그림이 그대로다', async () => {
    giveSizes();
    useThemeStore.setState({ chosen: 'landscape', shown: { name: 'landscape', pictures: {} as never } });
    const like = trimUsual.items.find((i) => i.kind === 'unused-doc')!;
    const items = Array.from({ length: 12 }, (_, i) => ({ ...like, key: `unused-doc:skill:s${i}`, name: `s${i}` }));
    const docs = items.map((i) => ({ key: `skill:${i.name}`, name: i.name, days: 0, days_30: 0, bloomed: false, item: i.key, done: null }));
    // 가장 많이 줄어드는 첫 후보가 가지에서는 맨 뒤다
    answer = { ...trimNone, items: [items[11], ...items.slice(0, 11)], branches: [{ kind: 'skill', docs }] } as Trim;
    await render(<><DocsScreen /><Panel of="todo" /></>);
    const marks = () => all('button.trim-mark').map((el) => el.textContent).sort();
    await press(button('ui:trim.rest'));
    expect(marks()).toEqual(['s0', 's1', 's11', 's2', 's3', 's4', 's5', 's6']);
    await press(all('.trim-row').find((row) => row.textContent!.startsWith('s9'))!);
    const was = marks();
    expect(was).toEqual(['s0', 's1', 's2', 's3', 's4', 's5', 's6', 's9']);
    await press(all('.trim-row').find((row) => row.textContent!.startsWith('s2'))!);
    expect(marks()).toEqual(was);
  });
  it('/docs?view=trim 에서 머리와 풀이가 선다', async () => {
    await render(<DocsScreen />);
    expect(host.querySelector('.trim h1')!.textContent).toBe('ui:trim.count');
    expect(host.querySelector('.trim canvas')!.getAttribute('aria-label')).toBe('ui:trim.picture');
    expect(all('.trim-keys li').length).toBeGreaterThan(3);
  });
  it('문서의 수와 대화의 이름을 모르면 적지 않는다', async () => {
    answer = { ...trimUsual, start: { ...trimUsual.start, docs: null }, talks: trimUsual.talks.map((talk) => ({ ...talk, name: null })) } as unknown as Trim;
    await render(<DocsScreen />);
    expect(host.textContent).toContain('ui:trim.num-start');
    expect(host.textContent).not.toContain('ui:trim.num-docs');
  });
  it.each([['쟀다', trimAfter.start.before_tokens, 2], ['전의 값을 모른다', null, 0]] as const)('견주면 나무가 둘 선다. 한쪽이라도 모르면 수를 적지 않는다: %s', async (_, before_tokens, said) => {
    giveSizes();
    useThemeStore.setState({ chosen: 'landscape', shown: { name: 'landscape', pictures: {} as never } });
    answer = { ...trimAfter, start: { ...trimAfter.start, before_tokens } };
    await render(<><DocsScreen /><Panel of="done" /></>);
    await press(button('ui:trim.pair'));
    expect(all('.trim-half > span').map((el) => el.textContent)).toEqual(['ui:trim.before', 'ui:trim.after']);
    expect(all('.trim-half > b')).toHaveLength(said);
    expect(all('.trim-keys li').map((li) => li.textContent).filter((key) => key!.includes('calm'))).toEqual(['ui:trim.key-calm-both']);
  });
  it('읽지 못하면 없다고 하지 않고 다시 읽게 한다. 나무 없이 하늘과 땅은 남는다', async () => {
    giveSizes();
    useThemeStore.setState({ chosen: 'landscape', shown: { name: 'landscape', pictures: {} as never } });
    answer = null;
    await render(<DocsScreen />);
    expect(host.textContent).toContain('ui:unread.head');
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalled();
    expect(host.querySelector('.trim canvas')!.getAttribute('aria-label')).toBeNull();
    answer = trimNone;
    await press(button('ui:now.down.button'));
    expect(host.querySelector('.trim h1')!.textContent).toBe('ui:trim.none');
  });
});
