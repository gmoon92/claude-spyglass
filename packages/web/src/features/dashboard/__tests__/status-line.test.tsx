/**
 * 대시보드 상태 한 줄(D1) 테스트 — `● 정상 · 오늘 세션 6개 · 마지막 활동 방금 · v4.14.0 최신(5분 전 확인)`.
 *
 * 근거: claude-hub .claude/docs/spyglass/ux-clarity/README.md 표 D1, reports/nondev.md 4절,
 *       상태 API 계약 .claude/.tmp/extensions/spyglass-ux/status-api-contract.md (2026-12-09 확정).
 *  - overall 로 점 색. 문제(level!=ok) 항목만 reason 문구로 보이고, 누르면 fix(`settings#<구역>`)로 간다.
 *  - '마지막 활동' 은 hooks.detail.lastEventAt, 버전 칸은 version.detail, 오늘 세션 수는 대시보드 API.
 *  - 상태 API 가 아직 없으면(응답 없음) 줄을 그리지 않는다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { buildStatusLine, StatusLineView, StatusLine, fixToPath, formatGapRange } from '../StatusLine';
import { parseStatus, type StatusPayload } from '../../../lib/status-api';
import { STATUS_FIXTURE, statusEnvelope } from '../../../test-support/status-fixture';
import { ensureDom } from '../../../test-support/ensure-dom';
import { LANGS, msg } from '../../../test-support/locales';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type TestT = (key: string, vars?: Record<string, unknown>) => string;
/** key|vars JSON — 어떤 문구 키에 어떤 값이 들어갔는지 그대로 본다. */
const t: TestT = (key, vars) => (vars && Object.keys(vars).length ? `${key}|${JSON.stringify(vars)}` : key);
const rel = (ts: number | null | undefined): string => (ts ? `rel(${ts})` : '');

const WARN = parseStatus(STATUS_FIXTURE) as StatusPayload;
const ALL_OK: StatusPayload = {
  ...WARN,
  overall: 'ok',
  items: WARN.items.map((i) =>
    i.id === 'version' ? { ...i, level: 'ok', reason: 'up-to-date' } :
    i.id === 'proxy' ? { ...i, level: 'ok', reason: 'receiving' } : i),
};

describe('buildStatusLine — 칸 구성', () => {
  it('상태 API 가 없으면 줄이 없다', () => {
    expect(buildStatusLine(null, 6, t, rel)).toBeNull();
  });

  it('모두 정상 — 전체 · 오늘 세션 · 마지막 활동 · 버전(최신, 확인 시각)', () => {
    const cells = buildStatusLine(ALL_OK, 6, t, rel)!;
    expect(cells.map((c) => c.key)).toEqual(['overall', 'today', 'hooks', 'version']);
    expect(cells.every((c) => c.tone === 'ok')).toBe(true);
    expect(cells[0].text).toBe('ui:status-line.overall.ok');
    expect(cells[1].text).toBe('ui:status-line.today-sessions|{"count":6}');
    expect(cells[2].text).toBe('ui:status-line.last-activity|{"when":"rel(1765262390000)"}');
    expect(cells[3].text).toBe('ui:status-line.version-latest|{"version":"4.14.0","when":"rel(1765262100000)"}');
    expect(cells.every((c) => c.fix === null)).toBe(true);
  });

  it('문제 항목만 reason 문구로, 색과 고치는 곳을 단다', () => {
    const cells = buildStatusLine(WARN, 6, t, rel)!;
    expect(cells.map((c) => c.key)).toEqual(['overall', 'today', 'hooks', 'version', 'proxy']);
    const version = cells.find((c) => c.key === 'version')!;
    expect(version.tone).toBe('warn');
    expect(version.text).toContain('ui:status.version.update-available');
    expect(version.text).toContain('"latestTag":"v4.14.1"');
    expect(version.fix).toBe('settings#version');
    const proxy = cells.find((c) => c.key === 'proxy')!;
    expect(proxy.text).toContain('ui:status.proxy.bypassed');
    expect(proxy.text).toContain('"bypassedSessions":3');
    // 전체 칸은 가장 먼저 고칠 곳으로 이동
    expect(cells[0].tone).toBe('warn');
    expect(cells[0].text).toBe('ui:status-line.overall.warn');
    expect(cells[0].fix).toBe('settings#version');
  });

  it('error 가 warn 보다 먼저 — 전체 칸은 error 항목의 고치는 곳', () => {
    const s: StatusPayload = {
      ...WARN,
      overall: 'error',
      items: WARN.items.map((i) => (i.id === 'hooks' ? { ...i, level: 'error', reason: 'not-registered' } : i)),
    };
    const cells = buildStatusLine(s, 0, t, rel)!;
    expect(cells[0].fix).toBe('settings#hooks');
    const hooks = cells.find((c) => c.key === 'hooks')!;
    expect(hooks.tone).toBe('error');
    expect(hooks.text).toContain('ui:status.hooks.not-registered');
  });

  it('P2: 관계 그래프는 읽지 못할 때만 칸이 생기고 설정 그래프 줄로 간다(정상·옛 서버는 칸 없음)', () => {
    expect(buildStatusLine(ALL_OK, 0, t, rel)!.map((c) => c.key)).not.toContain('graph');
    const okGraph: StatusPayload = { ...ALL_OK, items: [...ALL_OK.items, { id: 'graph', level: 'ok', reason: 'ready', fix: null, detail: {} }] };
    expect(buildStatusLine(okGraph, 0, t, rel)!.map((c) => c.key)).not.toContain('graph');
    const bad: StatusPayload = {
      ...ALL_OK, overall: 'warn',
      items: [...ALL_OK.items, { id: 'graph', level: 'warn', reason: 'unreadable', fix: 'settings#graph', detail: { client: 'failed', error: 'x', circuit: 'CLOSED' } }],
    };
    const cell = buildStatusLine(bad, 0, t, rel)!.find((c) => c.key === 'graph')!;
    expect(cell).toMatchObject({ tone: 'warn', fix: 'settings#graph' });
    expect(cell.text).toContain('ui:status.graph.unreadable');
  });

  it('F04: 구독 한도는 주의·문제일 때만 칸 — rejected 는 "한도 도달", 429 는 "요청 거절 n번"(CON-009)', () => {
    const withLimits = (level: 'ok' | 'warn' | 'error', reason: string, detail: Record<string, unknown> = {}): StatusPayload => ({
      ...ALL_OK, overall: level, items: [...ALL_OK.items, { id: 'limits', level, reason, fix: null, detail }],
    });
    expect(buildStatusLine(withLimits('ok', 'ok'), 0, t, rel)!.map((c) => c.key)).not.toContain('limits');
    const throttled = buildStatusLine(withLimits('warn', 'throttled', { count_429_1h: 3 }), 0, t, rel)!.find((c) => c.key === 'limits')!;
    expect(throttled).toMatchObject({ tone: 'warn', fix: null });
    expect(throttled.text).toContain('ui:status.limits.throttled');
    expect(throttled.text).toContain('"count_429_1h":3');
    const rejected = buildStatusLine(withLimits('error', 'rejected'), 0, t, rel)!.find((c) => c.key === 'limits')!;
    expect(rejected).toMatchObject({ tone: 'error' });
    expect(rejected.text).toContain('ui:status.limits.rejected');
  });

  it('오늘 세션 수를 모르면 그 칸은 뺀다', () => {
    expect(buildStatusLine(ALL_OK, null, t, rel)!.map((c) => c.key)).not.toContain('today');
  });

  it('fix 가 null 인 문제(디스크)는 누를 수 없다', () => {
    const s: StatusPayload = {
      ...ALL_OK, overall: 'warn',
      items: ALL_OK.items.map((i) => (i.id === 'disk' ? { ...i, level: 'warn', reason: 'low' } : i)),
    };
    const disk = buildStatusLine(s, 1, t, rel)!.find((c) => c.key === 'disk')!;
    expect(disk.fix).toBeNull();
  });
});

describe('수집 공백 칸(B3)', () => {
  const at = (h: number, m: number, day = 9): number => new Date(2026, 11, day, h, m).getTime();
  const NOW = at(15, 0);

  it('gap 이 있으면 마지막 활동 칸 바로 뒤에 주황 칸 + 툴팁, 누를 곳은 없다', () => {
    const cells = buildStatusLine({ ...ALL_OK, gap: { from: at(9, 5), to: at(11, 42) } }, 6, t, rel, NOW)!;
    expect(cells.map((c) => c.key)).toEqual(['overall', 'today', 'hooks', 'gap', 'version']);
    const gap = cells.find((c) => c.key === 'gap')!;
    expect(gap.tone).toBe('warn');
    expect(gap.text).toBe('ui:status-line.gap|{"range":"09:05~11:42"}');
    expect(gap.tip).toBe('ui:status-line.gap-tip');
    expect(gap.fix).toBeNull();
  });

  it('gap 이 없으면 칸도 없다', () => {
    expect(buildStatusLine(ALL_OK, 6, t, rel, NOW)!.some((c) => c.key === 'gap')).toBe(false);
  });

  it('구간 표기: 오늘이면 시각만, 다른 날이면 날짜를 붙인다', () => {
    expect(formatGapRange(at(9, 5), at(11, 42), NOW)).toBe('09:05~11:42');
    expect(formatGapRange(at(22, 10, 8), at(23, 0, 8), NOW)).toBe('12/08 22:10~23:00');
    expect(formatGapRange(at(23, 30, 8), at(8, 2), NOW)).toBe('12/08 23:30~12/09 08:02');
  });

  it('칸에 툴팁(data-tip)이 붙는다', () => {
    const cells = buildStatusLine({ ...ALL_OK, gap: { from: at(9, 5), to: at(11, 42) } }, 6, t, rel, NOW)!;
    const html = renderToStaticMarkup(<StatusLineView cells={cells} onOpenFix={() => {}} />);
    expect(html).toMatch(/<span[^>]*data-status-cell="gap"[^>]*data-tone="warn"[^>]*data-tip="ui:status-line.gap-tip"/);
  });
});

describe('fixToPath', () => {
  it("'settings#hooks' → '/settings#hooks'", () => {
    expect(fixToPath('settings#hooks')).toBe('/settings#hooks');
  });
  it('모르는 화면·형식 오류는 null', () => {
    expect(fixToPath('nowhere#x')).toBeNull();
    expect(fixToPath(null)).toBeNull();
  });
});

describe('StatusLineView', () => {
  it('고칠 곳이 있는 칸만 버튼, 색은 data-tone', () => {
    const cells = buildStatusLine(WARN, 6, t, rel)!;
    const html = renderToStaticMarkup(<StatusLineView cells={cells} onOpenFix={() => {}} />);
    expect(html).toContain('data-status-cell="version"');
    expect(html).toMatch(/<button[^>]*data-status-cell="proxy"[^>]*data-tone="warn"/);
    expect(html).not.toMatch(/<button[^>]*data-status-cell="today"/);
    expect(html).toMatch(/class="status-line-dot"/);
  });
});

describe('문구 키 — 4개 언어', () => {
  const REASONS: Record<string, string[]> = {
    // 업데이트 흐름(4.17.0): 설치됨·재시작 필요·데이터 대기는 서버가 update-available 하나로 낸다.
    version: ['up-to-date', 'checking', 'update-available', 'check-failed'],
    hooks: ['receiving', 'idle', 'profile-incomplete', 'not-registered', 'settings-broken', 'script-missing', 'not-receiving', 'dir-mismatch'],
    proxy: ['receiving', 'idle', 'bypassed', 'not-installed', 'corrupted'],
    disk: ['enough', 'unknown', 'low', 'critical'],
    config: ['valid', 'absent', 'parse-error'],
  };
  it('계약의 모든 reason 과 한 줄 문구가 있다', () => {
    for (const lang of LANGS) {
      for (const [id, reasons] of Object.entries(REASONS)) {
        for (const r of reasons) expect(msg(lang, `ui:status.${id}.${r}`), `${id}.${r}`).toBeTruthy();
      }
      for (const k of ['today-sessions', 'last-activity', 'version-latest', 'aria', 'gap', 'gap-tip']) expect(msg(lang, `ui:status-line.${k}`), k).toBeTruthy();
      expect(msg(lang, 'ui:status-line.gap')).toContain('{{range}}');
      expect(msg(lang, 'ui:status.version.update-available')).toContain('{{updateVersion}}');
      for (const k of ['ok', 'warn', 'error']) expect(msg(lang, `ui:status-line.overall.${k}`)).toBeTruthy();
    }
  });
});

// ── 컨테이너: 상태 API + 오늘 세션 + 이동 ──────────────────────────────────────
const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
let path = '';

function LocationProbe(): null {
  const loc = useLocation();
  path = `${loc.pathname}${loc.hash}`;
  return null;
}

beforeEach(() => {
  path = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
}

let dashboardCalls = 0;

function mount(statusBody: unknown, statusCode = 200): Promise<void> {
  dashboardCalls = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/status')) return new Response(JSON.stringify(statusBody), { status: statusCode });
    if (url.includes('/api/dashboard')) dashboardCalls++;
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="*" element={<><StatusLine /><LocationProbe /></>} />
        </Routes>
      </MemoryRouter>,
    );
  });
}

describe('StatusLine — 컨테이너', () => {
  it('상태 API 가 없으면(404) 아무것도 그리지 않는다', async () => {
    await mount('not found', 404);
    await flush();
    expect(container.querySelector('.status-line')).toBeNull();
  });

  it('오늘 세션 수는 상태 API 의 today.sessions — /api/dashboard 는 부르지 않는다', async () => {
    await mount(statusEnvelope());
    await flush();
    expect(container.querySelector('[data-status-cell="today"]')?.textContent).toBeTruthy();
    expect(dashboardCalls).toBe(0);
  });

  it('옛 서버(today 없음)면 오늘 세션 칸을 숨긴다', async () => {
    await mount(statusEnvelope({ today: undefined }));
    await flush();
    expect(container.querySelector('.status-line')).not.toBeNull();
    expect(container.querySelector('[data-status-cell="today"]')).toBeNull();
    expect(dashboardCalls).toBe(0);
  });

  it('문제 칸을 누르면 설정의 그 구역으로 간다', async () => {
    await mount(statusEnvelope());
    await flush();
    const proxy = container.querySelector<HTMLButtonElement>('button[data-status-cell="proxy"]');
    if (!proxy) throw new Error('proxy cell not found');
    await act(async () => { proxy.click(); });
    expect(path).toBe('/settings#proxy');
  });
});

// ── BrowseLayout 연결 ─────────────────────────────────────────────────────────
describe('BrowseLayout 연결', () => {
  it('라우터 안에서는 대시보드 맨 위에 상태 한 줄을 그린다', async () => {
    const { BrowseLayout } = await import('../../../app/BrowseLayout');
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/status')) return new Response(JSON.stringify(statusEnvelope()), { status: 200 });
      return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/']}><BrowseLayout /></MemoryRouter>);
    });
    await flush();
    const main = container.querySelector('[data-testid="browse-main"]');
    expect(main?.firstElementChild?.classList.contains('status-line')).toBe(true);
  });

  it('라우터 밖에서는 그리지 않고 렌더도 깨지지 않는다', async () => {
    const { BrowseLayout } = await import('../../../app/BrowseLayout');
    const html = renderToStaticMarkup(<BrowseLayout />);
    expect(html).toContain('data-testid="browse-main"');
    expect(html).not.toContain('status-line');
  });
});
