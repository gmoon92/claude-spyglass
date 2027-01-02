/** 설정의 알림 — 목록 줄, 가리기, 누르면 갈 곳, 종류별 그만 보기와 되돌리기, 읽지 못했을 때. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../../app/App';
import { AppShell } from '../../../app/AppShell';
import { panels } from '../../../components/panels/list';
import { onPanels, togglePanel, usePanelsStore } from '../../../components/panels/panels-store';
import { ensureDom } from '../../../test-support/ensure-dom';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { AlertsButton } from '../AlertsButton';
import type { AlertItem } from '../alert-text';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = new Date(2026, 11, 28, 12, 0).getTime();
const session = { id: 's1', project_name: 'demo-app', alias_no: 7 };
const FAILURES: AlertItem = { id: 3, at: AT, kind: 'failures', count: 1, session, tool: 'Bash', streak: 4 };
const LIMIT: AlertItem = { id: 2, at: AT, kind: 'limit', count: 1, session: null, window: 'five_hour', status: 'allowed_warning', pct: 91, resets_at: AT + 3_600_000 };
const GROUP: AlertItem = { id: 1, at: AT, kind: 'context', count: 5, session: null };

let host: HTMLElement;
let root: Root;
let gone: string[];
let server: { alerts: AlertItem[]; muted: string[] } | null;
let posted: unknown[];

beforeEach(() => {
  gone = [];
  posted = [];
  server = { alerts: [FAILURES, LIMIT, GROUP], muted: [] };
  vi.stubGlobal('fetch', async (_path: string, init?: RequestInit) => {
    if (init?.body && server) {
      const { kind, muted } = JSON.parse(String(init.body)) as { kind: string; muted: boolean };
      posted.push({ kind, muted });
      server = { alerts: muted ? server.alerts.filter((a) => a.kind !== kind) : server.alerts, muted: muted ? [kind] : [] };
    }
    return server ? Response.json({ success: true, data: server }) : new Response('', { status: 503 });
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<AlertsButton onGo={(p) => gone.push(p)} />));
});
afterEach(() => {
  act(() => { root.unmount(); setPrivacyMask(false); });
  host.remove();
  vi.unstubAllGlobals();
});

const fly = () => document.querySelector<HTMLElement>('.alerts-fly');
const press = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); };
const open = () => press(host.querySelector('[data-alerts-toggle]'));
const row = (kind: string) => fly()!.querySelector<HTMLElement>(`[data-alert="${kind}"]`)!;

describe('AlertsButton', () => {
  it('새것부터 한 줄씩, 누르면 창을 닫고 그곳으로 간다', async () => {
    await open();
    expect([...fly()!.querySelectorAll('[data-alert]')].map((li) => li.getAttribute('data-alert'))).toEqual(['failures', 'limit', 'context']);
    expect(row('failures').textContent).toContain('demo-app');
    await press(row('failures').querySelector('.alert-go'));
    expect(fly()).toBeNull();
    await open();
    await press(row('limit').querySelector('.alert-go'));
    await open();
    await press(row('context').querySelector('.alert-go'));
    expect(gone).toEqual(['/sessions/s1', '/?panel=limit', '/sessions']);
  });

  it('컨텍스트가 거의 찼으면 할 일을 함께 적는다', async () => {
    server = { alerts: [{ id: 4, at: AT, kind: 'context', count: 1, session, pct: 90 }], muted: [] };
    await open();
    expect(row('context').querySelector('span')!.textContent).toBe('demo-app · 90% · ui:alerts.context-do');
    server = { alerts: [{ id: 4, at: AT, kind: 'context', count: 1, session, pct: 90, basis: { max: 1_000_000, why: 'model' } }], muted: [] };
    await press(host.querySelector('[data-alerts-toggle]'));
    await open();
    expect(row('context').querySelector('span')!.textContent).toBe('demo-app · ui:context.of-model · ui:alerts.context-do');
  });

  it('가리기가 켜지면 프로젝트 이름을 보이지 않는다', async () => {
    act(() => setPrivacyMask(true));
    await open();
    expect(fly()!.textContent).not.toContain('demo-app');
    expect(row('failures').textContent).toContain('ui:privacy.session');
  });

  it('그만 보기는 그 종류를 빼고, 아래에서 되돌린다', async () => {
    await open();
    await press(row('failures').querySelector('.alert-mute'));
    expect(fly()!.querySelector('[data-alert="failures"]')).toBeNull();
    await press(fly()!.querySelector('[data-unmute="failures"]'));
    expect(posted).toEqual([{ kind: 'failures', muted: true }, { kind: 'failures', muted: false }]);
    expect(fly()!.querySelector('.alerts-muted')).toBeNull();
  });

  it('없으면 빈 목록이라고, 읽지 못하면 못 읽었다고 말한다', async () => {
    server = { alerts: [], muted: [] };
    await open();
    expect(fly()!.textContent).toContain('ui:alerts.empty');
    await press(host.querySelector('[data-alerts-toggle]'));
    server = null;
    await open();
    expect(fly()!.textContent).toContain('ui:unread.head');
    expect(fly()!.textContent).not.toContain('ui:alerts.empty');
  });

  it('Esc 와 바깥 누르기로 닫힌다', async () => {
    await open();
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(fly()).toBeNull();
    await open();
    act(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(fly()).toBeNull();
  });
});

describe('앱 틀 안의 알림', () => {
  it('한도 줄은 몇 번을 눌러도 「오늘」에 한도 패널을 켠다', async () => {
    const limit = panels.find((p) => p.id === 'limit');
    usePanelsStore.setState({ on: { today: [] } });
    const limits = { state: 'ok', observed_at: AT, five_hour: { used_percentage: 91, resets_at: AT + 3_600_000, status: 'allowed_warning' }, seven_day: null };
    vi.stubGlobal('EventSource', class { addEventListener(): void {} removeEventListener(): void {} close(): void {} });
    vi.stubGlobal('fetch', async (path: string) => {
      if (path === '/api/alerts') return Response.json({ success: true, data: server });
      return path === '/api/usage/limits' ? Response.json({ success: true, data: limits }) : new Response('', { status: 503 });
    });
    await act(async () => { root.render(<MemoryRouter initialEntries={['/settings']}><AppShell><AppRoutes /></AppShell></MemoryRouter>); });
    for (let i = 0; i < 2; i += 1) {
      await press(host.querySelector('[data-page="settings"]'));
      const find = (css: string, text: string): Element | null => [...host.querySelectorAll(css)].find((e) => e.textContent!.includes(text)) ?? null;
      await vi.waitFor(() => expect(find('.pane-row', 'settings-pane.bell.name')).not.toBeNull());
      await press(find('.pane-row', 'settings-pane.bell.name'));
      if (!host.querySelector('.pane-more')) await press(host.querySelector('.pane-quiet[aria-expanded]'));
      await press(find('.pane-more .pane-quiet', 'limit'));
      await vi.waitFor(() => expect(onPanels(usePanelsStore.getState(), 'today')).toEqual([limit]));
      expect(host.querySelector('[data-page="today"]')!.getAttribute('aria-current')).toBe('page');
      act(() => togglePanel('today', 'limit'));
    }
  });
});
