/** 「이 컴퓨터」 — 보이는 동안에만 읽고, 못 잰 값을 0 이라고 하지 않는다. 값은 모두 지어냈고 문구는 열쇠로 온다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { ComputerTalk, ThisComputer } from '@spyglass/types';
import { ComputerBoard } from '../ComputerBoard';
import { ComputerPanel } from '../ComputerPanel';

/** 닫혀도 값이 45초 남으므로, 시험마다 한 시간 뒤에서 시작해 앞 시험의 값이 보이지 않게 한다. */
let NOW = Date.now();
const HOUR = 3_600_000;
const talk = (sessionId: string, more: Partial<ComputerTalk> = {}): ComputerTalk => ({
  sessionId, name: `이름 ${sessionId}`, project: null, projectAliasNo: null, aliasNo: 3, state: 'working', since: NOW - 60_000, doing: 'plan.md', full: .38, basis: { max: 400_000, why: 'default' }, cpu: 13, memory: 8e8,
  programs: [{ name: 'claude', count: 1, cpu: 1, memory: 1 }, { name: 'node', count: 2, cpu: 12, memory: 1 }], path: ['working'], ...more,
});
const answer = (more: Partial<ThisComputer> = {}): ThisComputer => ({
  asOf: NOW, memory: 16e9, all: 41, claude: 26, hour: [{ at: NOW - 60_000, all: 41, claude: 26 }],
  talks: [talk('a'), talk('b', { state: 'waiting' }), talk('c', { state: 'idle', since: NOW - 4 * HOUR, doing: null, cpu: 0 })], ...more,
});

let root: Root;
let host: HTMLElement;
let asked: AbortSignal[];
let reply: () => Promise<unknown>;
let seen: DocumentVisibilityState;

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  NOW += HOUR;
  vi.useFakeTimers({ now: NOW });
  asked = [];
  seen = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => seen);
  reply = async () => ({ ok: true, json: async () => ({ success: true, data: answer() }) });
  vi.stubGlobal('fetch', vi.fn((_path: string, { signal }: { signal: AbortSignal }) => { asked.push(signal); return reply(); }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const Where = (): ReactElement => { const { pathname, search } = useLocation(); return <output>{pathname + search}</output>; };
const show = (node: ReactElement | null) => act(async () => { root.render(<MemoryRouter><Routes><Route path="*" element={<>{node}<Where /></>} /></Routes></MemoryRouter>); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const click = (at: string) => act(async () => { host.querySelector<HTMLElement>(at)!.click(); });
const look = (next: DocumentVisibilityState) => act(async () => { seen = next; document.dispatchEvent(new Event('visibilitychange')); });

describe('읽기', () => {
  it('보이는 동안 10초에 한 번 읽고, 패널과 판이 함께 떠 있어도 한 번만 읽는다', async () => {
    await show(<><ComputerPanel /><ComputerBoard /></>);
    expect(asked).toHaveLength(1);
    await wait(9_900);
    expect(asked).toHaveLength(1);
    await wait(200);
    expect(asked).toHaveLength(2);
  });

  it('다른 앱을 쓰는 동안에는 30초에 한 번 읽고, 창으로 돌아오면 바로 읽는다', async () => {
    vi.mocked(document.hasFocus).mockReturnValue(false);
    await show(<ComputerPanel />);
    await wait(29_000);
    expect(asked).toHaveLength(1);
    await wait(1_100);
    expect(asked).toHaveLength(2);
    vi.mocked(document.hasFocus).mockReturnValue(true);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(asked).toHaveLength(3);
  });

  it('닫았다가 45초 안에 다시 열면 앞의 값부터 보이고, 바로 읽은 새 값으로 바뀐다', async () => {
    await show(<ComputerPanel />);
    await show(null);
    await wait(44_000);
    expect(asked).toHaveLength(1);
    let send: (answered: unknown) => void = () => undefined;
    reply = () => new Promise((done) => { send = done; });
    await show(<ComputerPanel />);
    expect(asked).toHaveLength(2);
    expect(host.textContent).toContain('이름 a');
    await act(async () => send({ ok: true, json: async () => ({ data: answer({ asOf: NOW + 44_000, talks: [talk('new')] }) }) }));
    expect(host.textContent).toContain('이름 new');
    expect(host.textContent).not.toContain('이름 a');
  });

  it('닫으면 더 읽지 않고, 45초가 지나 다시 열면 빈 데서 시작한다', async () => {
    await show(<ComputerPanel />);
    await show(null);
    await wait(60_000);
    expect(asked).toHaveLength(1);
    reply = () => new Promise(() => undefined);
    await show(<ComputerPanel />);
    expect(asked).toHaveLength(2);
    expect(host.textContent).not.toContain('이름 a');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  });

  it('창이 가려지면 읽던 것을 끊고 멈췄다가, 보이면 바로 읽는다', async () => {
    reply = () => new Promise(() => undefined);
    await show(<ComputerPanel />);
    await look('hidden');
    expect(asked[0].aborted).toBe(true);
    await wait(60_000);
    expect(asked).toHaveLength(1);
    await look('visible');
    expect(asked).toHaveLength(2);
  });

  it('한 번 못 읽어도 앞의 값을 두고, 45초가 지나면 읽지 못했다고 한다', async () => {
    await show(<ComputerPanel />);
    reply = async () => ({ ok: false });
    await wait(10_100);
    expect(host.textContent).toContain('이름 a');
    await wait(45_000);
    expect(host.textContent).not.toContain('이름 a');
    expect(host.textContent).toContain('ui:unread.head');
  });

  it.each([['작은 모습', () => <ComputerPanel />], ['크게 연 판', () => <ComputerBoard />]])('못 읽은 뒤 [다시 시도]를 누르면 바로 읽는다: %s', async (_name, scene) => {
    const fine = reply;
    reply = async () => ({ ok: false });
    await show(scene());
    expect(host.textContent).toContain('ui:unread.head');
    reply = fine;
    await act(async () => { host.querySelector<HTMLButtonElement>('.load-failed-retry')!.click(); });
    expect(asked).toHaveLength(2);
    expect(host.textContent).toContain('이름 a');
  });
});

describe('작은 모습', () => {
  it('일하는 대화만 줄로 서고, 기다림과 쉼은 수로 적는다', async () => {
    await show(<ComputerPanel />);
    expect([...host.querySelectorAll('.mac-row b:first-child')].map((b) => b.textContent)).toEqual(['이름 a']);
    expect(host.querySelector('.mac-sum')!.textContent).toBe('ui:mac.working 1ui:mac.waiting 1ui:mac.resting 1');
  });

  it('알 수 없으면 0% 라고 하지 않고, 이름과 하는 일은 그대로 보인다', async () => {
    reply = async () => ({ ok: true, json: async () => ({ data: answer({ claude: null, talks: [talk('a', { cpu: null, memory: null })] }) }) });
    await show(<ComputerPanel />);
    expect(host.querySelector('.mac-share')!.textContent).toBe('ui:mac.unknown');
    expect(host.querySelector('.mac-row')!.textContent).toContain('이름 aplan.md');
    expect(host.textContent).not.toContain('0%');
  });

  it('도는 대화가 없으면 맥 전체의 값을 보인다', async () => {
    reply = async () => ({ ok: true, json: async () => ({ data: answer({ claude: 0, talks: [] }) }) });
    await show(<ComputerPanel />);
    expect(host.querySelector('.mac-share')!.textContent).toBe('ui:mac.none');
    expect(host.querySelector('.mac-sum')!.textContent).toBe('ui:mac.whole');
  });

  it('컨텍스트를 몇 % 썼는지 적는다. 서버는 0~1 의 몫을 준다', async () => {
    const i18n = createInstance({ lng: 'ko', keySeparator: false, resources: { ko: { ui: { 'mac.full': '{{pct}}% 사용' } } } });
    await i18n.init();
    await show(<I18nextProvider i18n={i18n}><ComputerPanel /></I18nextProvider>);
    expect(host.querySelector('.mac-row')!.textContent).toContain('38% 사용');
  });

  it('이름을 모르는 대화는 아는 것 아래 한 줄로 모으고, 누르면 크게 연 판으로 간다', async () => {
    reply = async () => ({ ok: true, json: async () => ({ data: answer({ talks: [talk('x', { name: null }), talk('a'), talk('y', { name: null, cpu: 4 })] }) }) });
    await show(<ComputerPanel />);
    expect([...host.querySelectorAll('.mac-row')].map((row) => row.textContent)).toEqual(['이름 a13%plan.mdui:mac.full', 'ui:mac.unnamed17%']);
    await click('.mac-row:nth-of-type(2)');
    expect(host.querySelector('output')!.textContent).toBe('/today?computer=1');
  });

  it('막 켰을 때는 조각을 그리지 않고 그 자리에 언제부터 그리는지 적는다', async () => {
    await show(<ComputerPanel />);
    expect(host.querySelector('.mac-hour svg')).toBeNull();
    expect(host.querySelector('.mac-hour')!.textContent).toBe('ui:mac.hour-since');
    const hour = [3, 2, 1].map((ago) => ({ at: NOW - ago * 60_000, all: 41, claude: 26 }));
    reply = async () => ({ ok: true, json: async () => ({ data: answer({ hour }) }) });
    await wait(10_100);
    expect(host.querySelector('.mac-hour svg')).not.toBeNull();
    expect(host.querySelector<HTMLElement>('.mac-hour .yet')!.style.width).toBe('95%');
  });

  it('줄을 누르면 그 대화로, 아래 줄을 누르면 크게 연 판으로 간다', async () => {
    await show(<ComputerPanel />);
    await click('.mac-sum');
    expect(host.querySelector('output')!.textContent).toBe('/today?computer=1');
    await click('.mac-row');
    expect(host.querySelector('output')!.textContent).toBe('/sessions/a');
  });
});

describe('크게 연 판', () => {
  const names = () => [...host.querySelectorAll('.who b')].map((b) => b.textContent);

  it('나를 기다림, 일하는 중, 쉬는 중 차례로 서고, 켠 프로그램에 Claude 자신은 없다', async () => {
    await show(<ComputerBoard />);
    expect(names()).toEqual(['이름 b', '이름 a', '이름 c']);
    expect(host.querySelector('.apps')!.textContent).toBe('ui:mac.programs node');
  });

  it('이름을 모르는 대화는 묶음마다 한 줄이고, 오래 쉬는 것만 볼 때는 저마다 선다', async () => {
    const old = { name: null, state: 'idle' as const, since: NOW - 4 * HOUR, memory: 8e8 };
    reply = async () => ({ ok: true, json: async () => ({ data: answer({ talks: [talk('a'), talk('x', { name: null }), talk('y', old), talk('z', old)] }) }) });
    await show(<ComputerBoard />);
    expect(names()).toEqual(['이름 a', 'ui:mac.unnamed', 'ui:mac.unnamed']);
    await click('.mac-held');
    expect(names()).toHaveLength(2);
    expect(host.querySelectorAll('.mac-do')).toHaveLength(2);
  });

  it('오래 쉬는 대화를 누르면 그것만 남고, 다시 누르면 모두 보인다', async () => {
    await show(<ComputerBoard />);
    await click('.mac-held');
    expect(names()).toEqual(['이름 c']);
    expect(host.querySelector('.mac-do')!.textContent).toBe('ui:now.copy-open');
    expect(host.textContent).toContain('ui:mac.resume-note');
    await click('.mac-held');
    expect(names()).toHaveLength(3);
  });

  it('앱에서는 오래 쉬는 대화가 도는 창을 앞으로 가져올 수 있다', async () => {
    const open = vi.fn(async () => true);
    const app = window as unknown as { electronAPI?: object };
    app.electronAPI = { talkApp: { find: async () => '터미널', open } };
    reply = async () => ({ ok: true, json: async () => ({ data: answer({ talks: [talk('app', { state: 'idle', since: NOW - 4 * HOUR })] }) }) });
    await show(<ComputerBoard />);
    await click('.mac-held');
    expect([...host.querySelectorAll('.mac-do')].map((b) => b.textContent)).toEqual(['ui:menubar.open-app', 'ui:now.copy-open']);
    await click('.mac-do');
    expect(open).toHaveBeenCalledWith({ id: 'app', folder: null });
    delete app.electronAPI;
  });

  it('오래 쉬는 대화가 없으면 그 말이 없다', async () => {
    reply = async () => ({ ok: true, json: async () => ({ data: answer({ talks: [talk('a')] }) }) });
    await show(<ComputerBoard />);
    expect(host.querySelector('.mac-held')).toBeNull();
  });
});
