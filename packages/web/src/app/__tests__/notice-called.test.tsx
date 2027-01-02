/** 사람이 부른 안내와 시킨 일의 경과는 첫 화면이 무슨 말을 하든 보인다 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import type { UpdateInfo } from '@spyglass/types';
import { AppShell } from '../AppShell';
import { useNowStore } from '../../features/now/now-store';
import { useVersionStore } from '../../stores/version-store';
import { STATUS_FIXTURE, statusEnvelope } from '../../test-support/status-fixture';

const realFetch = globalThis.fetch;
const realEventSource = globalThis.EventSource;
const info: UpdateInfo = {
  state: 'available', version: 'v5.9.1', current: 'v5.9.0', action: 'app', command: null, downloadUrl: null,
  pending: null, blocked: null, activeSessions: 0, phase: null, failure: null, done: null, releaseUrl: null,
};
const empty = { asOf: 1, waiting: [], finished: { rows: [], more: 0, workers: 0 }, running: [], settling: [] };

let container: HTMLDivElement;
let root: Root;
let saved: string[];
let open: () => void;
let tell: (state: UpdateInfo) => void;
let lose: () => void;

/** hooks: 기록이 들어오는 길의 상태, any: 받은 기록이 있나. */
async function start(hooks: 'ok' | 'error', any: boolean): Promise<void> {
  const items = STATUS_FIXTURE.items.map((i) => (
    i.id === 'hooks' ? { ...i, level: hooks, reason: hooks === 'ok' ? 'receiving' : 'not-registered', detail: { ...i.detail, lastEventAt: any ? 1 : null } }
      : i.id === 'proxy' ? { ...i, detail: { ...i.detail, lastRequestAt: any ? 1 : null } } : i));
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { if (url.includes('/update/prompt')) saved.push(String(init.body)); return Response.json({ success: true, data: {} }); }
    if (url.includes('/api/status')) return Response.json(statusEnvelope({ items }));
    if (url.includes('/update/prompt')) return Response.json({ success: true, data: { promptedVersion: null, doneSeenVersion: null } });
    if (/\/api\/now(\?|$)/.test(url)) return Response.json({ success: true, data: empty });
    return new Promise<Response>(() => {});
  }) as unknown as typeof fetch;
  await act(async () => root.render(<MemoryRouter initialEntries={['/']}><AppShell><div /></AppShell></MemoryRouter>));
  await vi.waitFor(() => act(async () => { expect(useNowStore.getState().blank).not.toBeUndefined(); }));
}
const card = (): HTMLElement | null => container.querySelector('.notice-card');

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  saved = [];
  const sources: Array<{ onerror?: (e: Event) => void; heard: Record<string, (e: Event) => void> }> = [];
  globalThis.EventSource = class {
    onerror?: (e: Event) => void;
    heard: Record<string, (e: Event) => void> = {};
    constructor() { sources.push(this); }
    addEventListener(name: string, cb: (e: Event) => void): void { this.heard[name] = cb; }
    removeEventListener(): void {}
    close(): void {}
  } as unknown as typeof EventSource;
  lose = () => act(() => { for (const s of sources) { s.onerror?.(new Event('error')); s.heard.error?.(new Event('error')); } });
  const off = (): void => {};
  (window as unknown as { electronAPI?: unknown }).electronAPI = { update: {
    getState: async () => info, apply: async () => true,
    onState: (cb: (s: UpdateInfo) => void) => { tell = (s) => act(() => cb(s)); return off; },
    onOpenDialog: (cb: () => void) => { open = () => act(cb); return off; },
  } };
  useNowStore.setState({ data: null, blank: undefined, seen: false });
  useVersionStore.setState({ modalOpen: false, dialogAuto: false });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
  globalThis.EventSource = realEventSource;
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

describe('첫 화면이 크게 말하는 동안', () => {
  it.each([
    ['ready', 'ok', false], ['first', 'error', false], ['cut', 'error', true],
  ] as const)('%s: 저절로는 묻지도 물었다고 적지도 않고, 사람이 열면 보인다', async (blank, hooks, any) => {
    await start(hooks, any);
    expect(useNowStore.getState().blank).toBe(blank);
    expect(card()).toBeNull();
    expect(saved).toEqual([]);
    open();
    expect(card()?.dataset.notice).toBe('update');
  });

  it('진행과 실패도 보인다. 안내를 열지 않고 시작한 것도 그렇다', async () => {
    await start('ok', false);
    tell({ ...info, state: 'installing', phase: 'install' });
    expect(card()?.textContent).toContain('ui:update.progress.title');
    tell({ ...info, state: 'failed', failure: { reason: 'other', log: [] } });
    expect(card()?.textContent).toContain('ui:update.failed.title');
  });
});

describe('연결이 끊긴 동안', () => {
  it('사람이 열면 보이고, 서버가 죽어서 난 실패도 보인다', async () => {
    await start('ok', true);
    lose();
    expect(container.querySelector('[data-side-note=offline]')).not.toBeNull();
    act(() => useVersionStore.getState().closeModal());
    expect(card()).toBeNull();
    open();
    expect(card()).not.toBeNull();
    act(() => useVersionStore.getState().closeModal());
    tell({ ...info, state: 'installing', phase: 'restart' });
    tell({ ...info, state: 'failed', failure: { reason: 'restart-timeout', log: [] } });
    expect(card()?.textContent).toContain('ui:update.failed.title');
  });
});
