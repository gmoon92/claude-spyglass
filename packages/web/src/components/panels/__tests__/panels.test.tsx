/**
 * panels.test.tsx — 켜고 닫는 패널의 틀. 패널과 답은 모두 지어냈다. 번역을 읽지 않아 문구는 열쇠로 온다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ScreenContext } from '../../../lib/screen-visible';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { PanelButton } from '../PanelButton';
import { PanelRead } from '../PanelRead';
import { Panels } from '../Panels';
import { panels } from '../list';
import { noteDelegated, setDevPanels, usePanelsStore } from '../panels-store';
import type { Panel, PanelPlace, PanelScene } from '../types';

const reads = (id: string, more: Partial<Panel> = {}): Panel => ({
  id, titleKey: `이름 ${id}`, whatKey: `설명 ${id}`, scenes: ['talk'],
  render: ({ talkId }) => <PanelRead<string[]> path={`/api/${id}/${talkId}`} live={talkId ?? undefined} empty={`없음 ${id}`}>{(rows) => (rows.length ? <ul>{rows.map((r) => <li key={r}>{r}</li>)}</ul> : null)}</PanelRead>,
  ...more,
});
const MINE = [reads('files', { first: true }), reads('tools', { first: true }), reads('inside', { first: 'delegated' }), reads('rules'), reads('docs', { scenes: ['docs'], first: true })];

/** 요청마다 주소, 신호, 답하는 손. */
interface Call { path: string; signal: AbortSignal; answer: (data: unknown, ok?: boolean) => Promise<void> }
let calls: Call[];
const call = (path: string): Call => calls.filter((c) => c.path === path).at(-1)!;
const paths = (): string[] => calls.map((c) => c.path);

const mac = { narrow: false, tight: false, tell: new Set<() => void>() };
const resize = (narrow: boolean) => act(async () => { mac.narrow = narrow; mac.tell.forEach((tell) => tell()); });

let root: Root;
let host: HTMLElement;
const kept = panels.slice();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  panels.splice(0, panels.length, ...MINE);
  calls = [];
  mac.narrow = false;
  mac.tight = false;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return query.includes('1099px') ? mac.narrow : query.includes('1359px') && mac.tight; },
    addEventListener: (_: string, tell: () => void) => mac.tell.add(tell), removeEventListener: (_: string, tell: () => void) => mac.tell.delete(tell),
  }));
  vi.stubGlobal('fetch', vi.fn((path: string, init?: { signal: AbortSignal }) => new Promise((done, fail) => {
    // 문구를 읽는 요청은 세지 않는다.
    if (!init) return;
    const { signal } = init;
    signal.addEventListener('abort', () => fail(new DOMException('끊김', 'AbortError')));
    calls.push({ path, signal, answer: (data, ok = true) => act(async () => { done({ ok, status: ok ? 200 : 500, json: async () => ({ success: ok, data }) }); }) });
  })));
  usePanelsStore.setState({ on: {}, delegated: false, unfolded: false, tight: false });
  useSSEStore.setState(initialSSEState);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  panels.splice(0, panels.length, ...kept);
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const render = (node: ReactElement) => act(async () => { root.render(node); });
const scene = (place: PanelPlace = { talkId: 'a' }, name: PanelScene = 'talk') => <MemoryRouter><PanelButton scene={name} place={place} /><main tabIndex={-1}>본문</main><Panels scene={name} place={place} /></MemoryRouter>;
const shown = (): string[] => [...host.querySelectorAll<HTMLElement>('.panel')].map((p) => p.dataset.panel!);
const panel = (id: string) => host.querySelector<HTMLElement>(`[data-panel="${id}"]`)!;
const headButton = () => host.querySelector<HTMLElement>('.panels-button')!;
const rows = () => [...document.querySelectorAll<HTMLElement>('.panel-menu button')];
const row = (text: string) => rows().find((r) => r.textContent!.includes(text))!;
const click = (el: Element) => act(async () => { (el as HTMLElement).click(); });
/** 단추 위의 Enter 는 브라우저가 click 으로 바꾼다. jsdom 은 바꾸지 않아 여기서 한다. */
const key = (name: string) => act(async () => {
  const at = document.activeElement as HTMLElement;
  if (at.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })) && name === 'Enter') at.click();
});
const frame = () => act(async () => { await new Promise((done) => { requestAnimationFrame(done); }); });

describe('켠 것만 읽는다', () => {
  it('꺼 둔 패널은 요청을 하나도 내지 않는다', async () => {
    await render(scene());
    expect(paths()).toEqual(['/api/files/a', '/api/tools/a']);
    // 고르는 메뉴를 펴서 이름을 보는 것만으로는 읽지 않는다.
    await click(headButton());
    expect(rows()).toHaveLength(4);
    expect(paths()).toHaveLength(2);
  });
  it('모두 닫으면 대화를 옮겨도, 새 기록이 와도 읽지 않는다', async () => {
    usePanelsStore.setState({ on: { talk: [] } });
    await render(scene());
    await render(scene({ talkId: 'b' }));
    await act(async () => useSSEStore.setState({ feed: [{ id: 'r1', session_id: 'b' }] as never, resyncs: 1 }));
    expect(calls).toHaveLength(0);
    expect(host.querySelector('.panels')).toBeNull();
  });
  it('읽는 중에 닫으면 그 요청이 끊기고 다른 패널의 것은 남는다', async () => {
    await render(scene());
    await click(panel('files').querySelector('.panel-close')!);
    expect(call('/api/files/a').signal.aborted).toBe(true);
    expect(call('/api/tools/a').signal.aborted).toBe(false);
  });
  it('켜면 그때 읽는다', async () => {
    await render(scene());
    await click(headButton());
    await click(row('이름 rules'));
    expect(paths()).toEqual(['/api/files/a', '/api/tools/a', '/api/rules/a']);
  });
  it('화면을 떠나면 끊고, 돌아오면 다시 읽는 동안 보던 값을 둔다', async () => {
    usePanelsStore.setState({ on: { talk: ['files'] } });
    const at = (visible: boolean, visit: number) => <ScreenContext.Provider value={{ visible, visit }}>{scene()}</ScreenContext.Provider>;
    await render(at(true, 1));
    await call('/api/files/a').answer(['가.ts']);
    await render(at(false, 1));
    await act(async () => useSSEStore.setState({ resyncs: 1 }));
    expect(calls).toHaveLength(1);
    await render(at(true, 2));
    expect(calls).toHaveLength(2);
    expect(panel('files').textContent).toContain('가.ts');
    await render(at(false, 2));
    expect(calls[1].signal.aborted).toBe(true);
  });
  it('보는 대화의 기록이 오면 다시 읽고, 다른 대화의 것에는 읽지 않는다', async () => {
    usePanelsStore.setState({ on: { talk: ['files'] } });
    await render(scene());
    await call('/api/files/a').answer(['가.ts']);
    vi.useFakeTimers();
    const feed = (id: string, session_id: string) => act(async () => useSSEStore.setState((s) => ({ feed: [{ id, session_id } as never, ...s.feed] })));
    await feed('r1', 'b');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(calls).toHaveLength(1);
    await feed('r2', 'a');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(calls).toHaveLength(2);
  });
});

describe('패널 하나의 탈은 그 칸에 머문다', () => {
  it('하나가 늦거나 실패해도 나머지는 보이고, 그 칸에서 다시 읽는다', async () => {
    await render(scene());
    await call('/api/tools/a').answer(['Read']);
    expect(panel('tools').textContent).toContain('Read');
    await call('/api/files/a').answer(null, false);
    expect(panel('files').textContent).toContain('ui:unread.head');
    await click(panel('files').querySelector('.load-failed-retry')!);
    await call('/api/files/a').answer(['가.ts']);
    expect(panel('files').textContent).toContain('가.ts');
    expect(paths().filter((p) => p.includes('tools'))).toHaveLength(1);
  });
  it('그리다 오류를 내도 나머지와 본문은 산다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let bad = true;
    panels.push(reads('bad', { render: () => { if (bad) throw new Error('지어낸 오류'); return <b>다시 그림</b>; } }));
    usePanelsStore.setState({ on: { talk: ['bad', 'tools'] } });
    await render(scene());
    await call('/api/tools/a').answer(['Read']);
    expect(host.querySelector('main')).not.toBeNull();
    expect(panel('tools').textContent).toContain('Read');
    expect(panel('bad').textContent).toContain('ui:panels.broken');
    bad = false;
    await click(panel('bad').querySelector('.panel-say button')!);
    expect(panel('bad').textContent).toContain('다시 그림');
  });
  it('속이 비면 비었다고 말하고, 켤 수 없으면 까닭을 말하고 읽지 않는다', async () => {
    panels.push(reads('never', { blocked: ({ talkId }) => (talkId ? null : '고른 대화가 없음') }));
    usePanelsStore.setState({ on: { talk: ['files', 'never'] } });
    await render(scene());
    await call('/api/files/a').answer([]);
    // 정리된 대화인지 답이 오기 전에는 없다고 말하지 않는다.
    expect(panel('files').textContent).not.toContain('없음 files');
    await call('/api/sessions/a/summary').answer({});
    expect(panel('files').textContent).toContain('없음 files');
    calls = [];
    await render(scene({ talkId: null }));
    expect(panel('never').textContent).toContain('고른 대화가 없음');
    expect(paths().some((p) => p.includes('never'))).toBe(false);
  });
  it('켤 수 없는 패널은 메뉴에서 까닭이 보이고 눌러도 켜지지 않는다', async () => {
    panels.push(reads('never', { blocked: () => '고른 대화가 없음' }));
    await render(scene());
    await click(headButton());
    expect(row('이름 never').textContent).toContain('고른 대화가 없음');
    await click(row('이름 never'));
    expect(shown()).toEqual(['files', 'tools']);
  });
});

describe('키보드로', () => {
  it('켜고 닫는다. Esc 는 메뉴만 닫고 장면에 가지 않는다', async () => {
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    await render(scene());
    headButton().focus();
    await key('Enter');
    expect(document.activeElement).toBe(rows()[0]);
    heard.mockClear();
    await key('ArrowUp');
    expect(document.activeElement).toBe(row('이름 rules'));
    await key('Enter');
    expect(row('이름 rules').getAttribute('aria-checked')).toBe('true');
    expect(shown()).toEqual(['files', 'tools', 'rules']);
    heard.mockClear();
    await key('Escape');
    expect(heard).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(0);
    expect(document.activeElement).toBe(headButton());
    document.removeEventListener('keydown', heard);
  });
  it('차례를 옮기면 초점이 그 패널에 남고, 읽던 것을 다시 읽지 않는다', async () => {
    usePanelsStore.setState({ on: { talk: ['files', 'tools', 'rules'] } });
    await render(scene());
    const handle = () => panel('rules').querySelector<HTMLElement>('.panel-move')!;
    handle().focus();
    await key('Enter');
    expect(rows().map((r) => r.textContent)).toEqual(['ui:panels.up']);
    await key('Enter');
    await frame();
    expect(shown()).toEqual(['files', 'rules', 'tools']);
    expect(document.activeElement).toBe(handle());
    await key('Enter');
    expect(rows().map((r) => r.textContent)).toEqual(['ui:panels.up', 'ui:panels.down']);
    expect(calls).toHaveLength(3);
  });
  it('닫으면 초점이 다음 패널로, 마지막 것을 닫으면 창 머리의 단추로 간다', async () => {
    await render(scene());
    const x = (id: string) => panel(id).querySelector<HTMLElement>('.panel-close')!;
    x('files').focus();
    await key('Enter');
    expect(document.activeElement).toBe(x('tools'));
    await key('Enter');
    expect(shown()).toEqual([]);
    expect(document.activeElement).toBe(headButton());
  });
});

describe('마지막 모습', () => {
  it('켠 것과 차례를 장면마다 남기고 다시 열면 그대로다', async () => {
    await render(scene());
    await click(panel('files').querySelector('.panel-close')!);
    await click(headButton());
    await click(row('이름 rules'));
    vi.resetModules();
    const again = await import('../panels-store');
    expect(again.usePanelsStore.getState().on).toEqual({ talk: ['tools', 'rules'] });
    await render(scene({}, 'docs'));
    expect(shown()).toEqual(['docs']);
  });
  it('남긴 것이 깨졌거나 이제 없는 패널이 있어도 선다', async () => {
    usePanelsStore.setState({ on: { talk: ['gone', 'tools', 'files'] } });
    await render(scene());
    expect(shown()).toEqual(['tools', 'files']);
    for (const bad of ['{', 'null', '{"on":{"talk":3}}', '{"on":null}']) {
      localStorage.setItem('spyglass:panels', bad);
      vi.resetModules();
      expect((await import('../panels-store')).usePanelsStore.getState().on).toEqual({});
    }
  });
  it('맡긴 일을 본 적이 있으면 처음에 더 켜지고, 손댄 장면은 그대로 둔다', async () => {
    await render(scene());
    await act(async () => noteDelegated());
    expect(shown()).toEqual(['files', 'tools', 'inside']);
    await click(panel('inside').querySelector('.panel-close')!);
    await act(async () => noteDelegated());
    expect(shown()).toEqual(['files', 'tools']);
  });
});

describe('개발자 패널', () => {
  it('아직 없는 패널이 있어도 켜지고, 있는 것만 보인다', async () => {
    panels.push(reads('savings'));
    await render(scene());
    await act(async () => setDevPanels(true));
    expect(shown()).toEqual(['files', 'tools', 'savings']);
    await render(scene({}, 'docs'));
    expect(shown()).toEqual(['docs']);
    await act(async () => setDevPanels(false));
    expect(usePanelsStore.getState().on).toEqual({});
  });
  it('내가 고른 것과 차례는 그대로 두고 더하고 뺀다', () => {
    usePanelsStore.setState({ on: { talk: ['savings', 'rules'], docs: [] } });
    setDevPanels(true);
    expect(usePanelsStore.getState().on).toEqual({ talk: ['savings', 'rules'], docs: ['hook-tools'] });
    setDevPanels(false);
    expect(usePanelsStore.getState().on).toEqual({ talk: ['rules'], docs: [] });
  });
  it('좁은 창에서 켜도 문서에서 처음 켜 두는 것이 남는다', () => {
    usePanelsStore.setState({ tight: true });
    setDevPanels(true);
    expect(usePanelsStore.getState().on.docs).toEqual(['docs', 'hook-tools']);
  });
});

describe('크게 여는 패널', () => {
  it('제목을 누르면 지금 장면의 것을 주며 열고, 떠 있던 패널은 접는다', async () => {
    const open = vi.fn();
    panels.splice(0, panels.length, reads('files', { first: true, open }), reads('tools', { first: true }));
    mac.narrow = true;
    await render(scene());
    await click(headButton());
    await click(row('ui:panels.unfold'));
    expect(panel('tools').querySelector('h2 button')).toBeNull();
    await click(panel('files').querySelector('h2 button')!);
    expect(open).toHaveBeenCalledWith({ talkId: 'a' }, expect.any(Function));
    expect(shown()).toEqual([]);
  });
});

describe('좁은 창', () => {
  it('1100 부터 1359 까지는 문서의 패널만 처음에 닫혀 있다', async () => {
    mac.tight = true;
    await render(scene());
    expect(shown()).toEqual(['files', 'tools']);
    await render(scene({}, 'docs'));
    expect(shown()).toEqual([]);
  });
  it('접혀 있는 동안 읽지 않고, 펴면 읽고, Esc 로 접으면 끊는다', async () => {
    mac.narrow = true;
    await render(scene());
    expect(shown()).toEqual([]);
    expect(calls).toHaveLength(0);
    await click(headButton());
    await click(row('ui:panels.unfold'));
    expect(shown()).toEqual(['files', 'tools']);
    expect(calls).toHaveLength(2);
    panel('files').querySelector<HTMLElement>('.panel-close')!.focus();
    await key('Escape');
    expect(shown()).toEqual([]);
    expect(calls.every((c) => c.signal.aborted)).toBe(true);
    expect(document.activeElement).toBe(headButton());
  });
  it('본문을 누르면 접히고, 켜면 펴지고, 넓어졌다 좁아지면 접힌다', async () => {
    mac.narrow = true;
    await render(scene());
    await click(headButton());
    await click(row('이름 rules'));
    expect(shown()).toEqual(['files', 'tools', 'rules']);
    await act(async () => { host.querySelector('main')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); });
    expect(shown()).toEqual([]);
    await resize(false);
    expect(shown()).toHaveLength(3);
    await resize(true);
    expect(shown()).toEqual([]);
  });
});

it('패널이 없는 장면에는 단추도 자리도 없다', async () => {
  await render(scene({}, 'today'));
  expect(host.textContent).toBe('본문');
});
