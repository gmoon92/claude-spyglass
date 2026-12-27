/**
 * lib/status-api.ts 명세 테스트 (ux-clarity 2단계 — 상태 API 공용 타입·훅).
 *
 * 계약: claude-hub .claude/.tmp/extensions/spyglass-ux/status-api-contract.md (2026-12-09 확정).
 *  - level ok/warn/error, overall = 가장 나쁜 항목. 화면은 id 로 찾고 모르는 id 는 무시.
 *  - fix 키 `<화면>#<구역>`(구역 version·hooks·proxy·config), null 이면 고칠 버튼 없음.
 *  - 화면은 진입·창 포커스·60초마다 다시 읽는다. 서버가 아직 없으면(404) 조용히 null.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  parseStatus,
  findStatusItem,
  parseFixKey,
  statusReasonKey,
  useStatus,
  type StatusState,
} from '../status-api';
import { STATUS_FIXTURE, statusEnvelope } from '../../test-support/status-fixture';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('parseStatus — 응답 정규화', () => {
  it('계약 예시를 그대로 읽는다', () => {
    const s = parseStatus(STATUS_FIXTURE);
    expect(s?.overall).toBe('warn');
    expect(s?.items.map((i) => i.id)).toEqual(['version', 'hooks', 'proxy', 'disk', 'config']);
    expect(findStatusItem(s, 'hooks')?.detail).toMatchObject({ lastEventAt: 1765262390000 });
    expect(findStatusItem(s, 'version')?.detail).toMatchObject({ latestTag: 'v4.14.1' });
  });

  it('gap 을 { from, to } 로 읽고, 없거나 모양이 틀리면 null(옛 서버)', () => {
    expect(parseStatus(STATUS_FIXTURE)?.gap).toBeNull();
    expect(parseStatus({ ...STATUS_FIXTURE, gap: { from: 1, to: 2 } })?.gap).toEqual({ from: 1, to: 2 });
    expect(parseStatus({ ...STATUS_FIXTURE, gap: null })?.gap).toBeNull();
    expect(parseStatus({ ...STATUS_FIXTURE, gap: { from: 'x', to: 2 } })?.gap).toBeNull();
    expect(parseStatus({ ...STATUS_FIXTURE, gap: { from: 5, to: 2 } })?.gap).toBeNull();
  });

  it('today.sessions 를 읽고, 없거나 숫자가 아니면 null(옛 서버)', () => {
    expect(parseStatus(STATUS_FIXTURE)?.today).toEqual({ sessions: 6 });
    const { today: _omit, ...old } = STATUS_FIXTURE;
    expect(parseStatus(old)?.today).toBeNull();
    expect(parseStatus({ ...STATUS_FIXTURE, today: { sessions: 'x' } })?.today).toBeNull();
  });

  it('모르는 id 는 버린다', () => {
    const s = parseStatus({ ...STATUS_FIXTURE, items: [...STATUS_FIXTURE.items, { id: 'not-a-status-item', level: 'error', reason: 'x', fix: null, detail: {} }] });
    expect(s?.items.map((i) => i.id)).not.toContain('not-a-status-item');
  });

  it('level·overall 이 계약 밖이거나 모양이 틀리면 null', () => {
    expect(parseStatus(null)).toBeNull();
    expect(parseStatus({ overall: 'bad', checkedAt: 1, items: [] })).toBeNull();
    expect(parseStatus({ overall: 'ok', checkedAt: 1, items: 'x' })).toBeNull();
  });

  it('항목 level 이 이상하면 그 항목만 버린다', () => {
    const s = parseStatus({ ...STATUS_FIXTURE, items: [{ id: 'hooks', level: 'red', reason: 'x', fix: null, detail: {} }] });
    expect(s?.items).toEqual([]);
  });
});

describe('parseFixKey·statusReasonKey', () => {
  it("'settings#hooks' → 화면·구역", () => {
    expect(parseFixKey('settings#hooks')).toEqual({ screen: 'settings', section: 'hooks' });
  });
  it('null·형식 오류는 null', () => {
    expect(parseFixKey(null)).toBeNull();
    expect(parseFixKey('settings')).toBeNull();
    expect(parseFixKey('#hooks')).toBeNull();
  });
  it('reason 문구 키는 ui:status.<id>.<reason>', () => {
    const item = findStatusItem(parseStatus(STATUS_FIXTURE), 'proxy')!;
    expect(statusReasonKey(item)).toBe('ui:status.proxy.bypassed');
  });
});

// ── useStatus ────────────────────────────────────────────────────────────────
const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
let latest: StatusState | null = null;
let calls = 0;

function Probe({ intervalMs, keepLastOnError }: { intervalMs?: number; keepLastOnError?: boolean }): null {
  latest = useStatus({ intervalMs, keepLastOnError });
  return null;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  calls = 0;
  latest = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

function mockFetch(handler: () => Response): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/status')) { calls++; return handler(); }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
}

describe('useStatus', () => {
  it('마운트하면 읽어 data 를 채운다', async () => {
    mockFetch(() => new Response(JSON.stringify(statusEnvelope()), { status: 200 }));
    await act(async () => { root.render(<Probe />); });
    await flush();
    expect(calls).toBe(1);
    expect(latest?.data?.overall).toBe('warn');
    expect(latest?.loading).toBe(false);
  });

  it('서버에 아직 없으면(404) data 는 null, 오류를 던지지 않는다', async () => {
    mockFetch(() => new Response('not found', { status: 404 }));
    await act(async () => { root.render(<Probe />); });
    await flush();
    expect(latest?.data).toBeNull();
    expect(latest?.loading).toBe(false);
  });

  it('다시 열면 답이 오기 전에도 지난 상태를 보인다', async () => {
    mockFetch(() => new Response(JSON.stringify(statusEnvelope()), { status: 200 }));
    await act(async () => { root.render(<Probe />); });
    await flush();
    act(() => root.unmount());
    root = createRoot(container);
    globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    await act(async () => { root.render(<Probe />); });
    expect(latest?.data?.overall).toBe('warn');
    expect(latest?.loading).toBe(false);
  });

  it('창 포커스와 주기마다 다시 읽는다', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    mockFetch(() => new Response(JSON.stringify(statusEnvelope()), { status: 200 }));
    await act(async () => { root.render(<Probe intervalMs={60_000} />); });
    await flush();
    expect(calls).toBe(1);

    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await flush();
    expect(calls).toBe(2);

    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(calls).toBe(3);
  });

  it('다시 읽다 실패하면 기본은 null, keepLastOnError 면 이전 값을 둔다', async () => {
    let ok = true;
    mockFetch(() => (ok ? new Response(JSON.stringify(statusEnvelope()), { status: 200 }) : new Response('x', { status: 500 })));
    await act(async () => { root.render(<Probe keepLastOnError />); });
    await flush();
    ok = false;
    await act(async () => { latest?.refresh(); });
    await flush();
    expect(latest?.data?.overall).toBe('warn');

    await act(async () => { root.render(<Probe />); });
    await flush();
    await act(async () => { latest?.refresh(); });
    await flush();
    expect(latest?.data).toBeNull();
  });

  it('refresh() 로 바로 다시 읽는다', async () => {
    mockFetch(() => new Response(JSON.stringify(statusEnvelope()), { status: 200 }));
    await act(async () => { root.render(<Probe />); });
    await flush();
    await act(async () => { latest?.refresh(); });
    await flush();
    expect(calls).toBe(2);
  });
});
