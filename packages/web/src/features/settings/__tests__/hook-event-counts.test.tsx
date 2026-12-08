/**
 * hook-event-counts.test.tsx — 훅 등록 수 표시와 설치 로그가 실제 상태를 따르는지 (A8)
 *
 * 버그:
 *   - 상태줄 "수집 중 (10/10 이벤트)" 은 핵심 10개 기준인데 상세 목록은 27개 — 숫자가 서로 다르고,
 *     full 프로필 30개 중 3개가 빠진 것도 숨겼다.
 *   - 설치 로그 `✓ hook: N/N events registered` 는 적용 응답·재조회와 무관하게 expectedCount 를 두 번 찍었다.
 * 고친 뒤: 숫자는 서버 hook-detect 의 totalRegistered/profileEventCount, 설치 로그는 설치 직후 다시 조회한 값.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { hookEventCounts, hookInstallCheck } from '../logic';
import { IntegrationPanel } from '../IntegrationPanel';
import type { HookData } from '../types';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function hooks(over: Partial<HookData> = {}): HookData {
  return {
    path: '/home/u/.claude/settings.json',
    exists: true,
    parsed: true,
    spyglassDir: '/x',
    events: [],
    registeredCount: 10,
    expectedCount: 10,
    fileSize: 100,
    totalRegistered: 27,
    profileEventCount: 30,
    missingProfileEvents: ['MessageDisplay', 'PostToolBatch', 'UserPromptExpansion'],
    ...over,
  };
}

describe('hookEventCounts — 상태줄 N/M', () => {
  it('프로필 전체 기준(27/30) — 핵심 셋(10/10)이 아니다', () => {
    expect(hookEventCounts(hooks())).toEqual({ n: 27, total: 30 });
  });

  it('옛 서버(새 필드 없음)는 핵심 셋 기준으로 폴백', () => {
    expect(
      hookEventCounts(hooks({ totalRegistered: undefined, profileEventCount: undefined, missingProfileEvents: undefined })),
    ).toEqual({ n: 10, total: 10 });
  });

  it('프로필을 못 읽은 서버(profileEventCount=null)는 등록 수/핵심 셋 수', () => {
    expect(hookEventCounts(hooks({ profileEventCount: null, missingProfileEvents: [] }))).toEqual({ n: 27, total: 10 });
  });
});

describe('hookInstallCheck — 설치 직후 판정', () => {
  it('핵심 다 있고 빠진 것 없으면 ok', () => {
    expect(hookInstallCheck(hooks({ totalRegistered: 30, missingProfileEvents: [] }))).toEqual({ ok: true, n: 30, total: 30 });
  });

  it('프로필 이벤트가 빠져 있으면 ok 아님', () => {
    expect(hookInstallCheck(hooks()).ok).toBe(false);
  });

  it('핵심 이벤트가 빠져 있으면 ok 아님', () => {
    expect(hookInstallCheck(hooks({ registeredCount: 9, missingProfileEvents: [] })).ok).toBe(false);
  });
});

describe('IntegrationPanel — 설치 로그가 재조회 결과를 찍는다', () => {
  let host: HTMLDivElement;
  let root: Root;
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    globalThis.fetch = realFetch;
  });

  it('적용 후 재조회가 27/30 이면 "27/30" 을 실패 톤으로 — 응답과 무관한 N/N 이 아니다', async () => {
    const diag = (h: HookData) => ({
      success: true,
      data: { hooks: h, versions: {}, graph: {}, server: {}, ladybug: null, proxy: null, sqlite: null, retention: { days: 30 } },
    });
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url.startsWith('/api/settings/diag')) return json(diag(hooks()));
      if (url.startsWith('/api/settings/hooks/apply')) {
        return json({ success: true, data: { diff: { applied: [], modified: [], preserved: [], spyglassDir: '/x', spyglassDirAfter: '/x' }, backupPath: null, verify: 'ok' } });
      }
      if (url.startsWith('/api/settings/proxy/snippet')) return json({ success: true, data: { shell: 'zsh', port: 45277, snippet: 'x' } });
      if (url.startsWith('/api/settings/proxy/status')) {
        return json({ success: true, data: { shell: 'zsh', profilePath: '/p', profileExisted: true, installed: true, corrupted: false, hasMarkerOpen: true, hasMarkerClose: true } });
      }
      if (url.startsWith('/api/settings/proxy/install')) {
        return json({ success: true, data: { installedTo: '/p', shell: 'zsh', backupPath: null, action: 'replaced', nextAction: 'open a new terminal', verify: 'ok' } });
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    await act(async () => { root.render(<IntegrationPanel />); });
    // 첫 로드(diag + proxy) 완료 대기.
    for (let i = 0; i < 50 && !host.querySelector('#integrationInstallBtn'); i++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    }
    const btn = host.querySelector('#integrationInstallBtn') as HTMLButtonElement;
    expect(btn).toBeTruthy();

    const diagBefore = calls.filter((u) => u.startsWith('/api/settings/diag')).length;
    await act(async () => { btn.click(); });
    for (let i = 0; i < 200 && !(host.textContent ?? '').includes('hook:'); i++) {
      await act(async () => { await new Promise((r) => setTimeout(r, 25)); });
    }
    const text = host.textContent ?? '';
    expect(text).toContain('hook: 27/30');
    expect(text).not.toContain('10/10');
    // 설치 직후 diag 를 다시 조회했다.
    expect(calls.filter((u) => u.startsWith('/api/settings/diag')).length).toBeGreaterThan(diagBefore);
    const line = Array.from(host.querySelectorAll('.install-stream span')).find((s) => s.textContent?.includes('hook: 27/30'));
    expect(line?.className).toBe('stream-stderr');
  }, 15_000);
});
