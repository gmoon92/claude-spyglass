/**
 * proxy-preview.test.tsx — 프록시(셸 프로필) 설치 미리보기와 되돌리기
 *
 * 배경: 훅 설치(E2)와 같게 맞춘다. 프록시 설치는 미리보기 없이 셸 설정 파일을 고치고 검증 뒤 백업을 지웠다.
 *
 * 지키는 것:
 *   - API 사용량 [고치기] 는 프록시 칸만 있는 미리보기를 연다: 파일 끝에 더함 / 새로 만듦 / 블록만 바꿈 / 바꿀 것 없음,
 *     예전 claude() 함수 경고, 줄 비교. [적용] 은 프록시 지문을 보낸다. [취소] 하면 쓰지 않는다.
 *   - 연동 다시 설치는 훅·프록시 두 칸을 한 번에 보이고 두 지문을 모두 보낸다.
 *   - 되돌릴 프록시 설치가 있을 때만 [프록시 설치 되돌리기] 가 보이고, 한 번 더 확인한 뒤 되돌린다.
 *   - 새 문구 키는 4개 언어에 있다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LANGS, msg } from '../../../test-support/locales';
import { ensureDom } from '../../../test-support/ensure-dom';
import { SettingsSheet, type DiagnosticBundle, type PreviewDeps } from '../SettingsSheet';
import { proxyDiffText } from '../InstallPreviewPanel';
import { runFix, type FixDeps } from '../fix-actions';
import { fetchProxyUndo, proxyInstall, proxyPreview, proxyRestore } from '../graph-api';
import { ApiError } from '../hooks-api';
import type { HookPreviewData, ProxyPreviewData } from '../types';
import type { StatusPayload } from '../../../lib/status-api';
import { envelope, STATUS_EXAMPLE, withItem } from './status-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const K = 'ui:settings-view.sheet';
const PP = `${K}.proxy-preview`;

const proxy = (patch: Partial<ProxyPreviewData> = {}): ProxyPreviewData => ({
  shell: 'zsh',
  profilePath: '/h/.zshrc',
  existed: true,
  action: 'replaced',
  removed: ['  local port=9999'],
  added: ['  local port=9998'],
  legacyUnmarked: false,
  noop: false,
  fingerprint: 'pfp',
  ...patch,
});
const hook: HookPreviewData = {
  profile: 'full',
  diff: { applied: ['Stop'], modified: [], preserved: [], spyglassDir: 'unchanged', spyglassDirAfter: '/s' },
  changes: [{ event: 'Stop', kind: 'added', removed: [], added: ['bash x'], foreignRemoved: [] }],
  noop: false,
  unreadable: false,
  fingerprint: 'hfp',
};

const bundle: DiagnosticBundle = { diag: null, sqlite: null, ladybug: null, proxy: null, logs: null };
const PROXY_OFF: StatusPayload = withItem('proxy', { level: 'warn', reason: 'not-installed' }, STATUS_EXAMPLE);

function fixDeps(over: Partial<FixDeps> = {}): FixDeps {
  return {
    hookApply: vi.fn(async () => ({ diff: hook.diff, backupPath: '/b', verify: 'ok' as const })),
    fetchDiag: vi.fn(async () => ({ hooks: { registeredCount: 10, expectedCount: 10, totalRegistered: 27, profileEventCount: 27, missingProfileEvents: [] } }) as never),
    proxyInstall: vi.fn(async () => ({ installedTo: '/h/.zshrc', shell: 'zsh', backupPath: '/z', action: 'replaced' as const, nextAction: '', verify: 'ok' as const })),
    ladybugInstall: vi.fn(async () => null),
    graphRestart: vi.fn(async () => ({ running: true, circuitState: 'CLOSED' })),
    ...over,
  };
}
function previewDeps(over: Partial<PreviewDeps> = {}): PreviewDeps {
  return {
    hookPreview: vi.fn(async () => hook),
    fetchHookUndo: vi.fn(async () => null),
    hookRestore: vi.fn(async () => ({})),
    proxyPreview: vi.fn(async () => proxy()),
    fetchProxyUndo: vi.fn(async () => null),
    proxyRestore: vi.fn(async () => ({})),
    ...over,
  };
}

describe('SettingsSheet — 프록시 설치 미리보기·되돌리기', () => {
  let container: HTMLElement;
  let root: Root;
  const realFetch = globalThis.fetch;

  async function flush() {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  }
  async function mount(status: StatusPayload, deps: { fix?: FixDeps; preview?: PreviewDeps } = {}) {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/api/status') ? new Response(envelope(status), { status: 200 }) : new Response('{}', { status: 404 }),
    ) as unknown as typeof fetch;
    await act(async () => {
      root.render(createElement(SettingsSheet, {
        onCopy: () => {},
        bundleFetcher: async () => bundle,
        fixDeps: deps.fix ?? fixDeps(),
        previewDeps: deps.preview ?? previewDeps(),
        now: () => 0,
      }));
    });
    await flush();
  }
  const $ = (sel: string) => container.querySelector<HTMLElement>(sel);
  const click = async (sel: string) => {
    await act(async () => { $(sel)!.click(); });
    await flush();
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    globalThis.fetch = realFetch;
  });

  it('API 사용량 고치기는 프록시 칸만 있는 미리보기 → [적용] 이 지문과 함께 설치', async () => {
    const fix = fixDeps();
    const pd = previewDeps();
    await mount(PROXY_OFF, { fix, preview: pd });
    await click('[data-line="proxy"] .sheet-line-action');
    expect(fix.proxyInstall).not.toHaveBeenCalled();
    expect(pd.hookPreview).not.toHaveBeenCalled();
    const panel = $('[data-line="proxy"] [data-install-preview]')!;
    expect(panel.querySelector('[data-hook-section]')).toBeNull();
    const section = panel.querySelector<HTMLElement>('[data-proxy-section]')!;
    expect(section.textContent).toContain('ui:fix.proxy-sentence');
    expect(section.querySelector('[data-proxy-what]')!.textContent).toBe(`${PP}.replaced`);
    expect(panel.querySelector('.hook-preview-diff pre')!.textContent).toBe('-   local port=9999\n+   local port=9998');
    expect(panel.textContent).toContain('ui:fix.undo-note');
    await click('[data-line="proxy"] [data-preview-apply]');
    expect(fix.proxyInstall).toHaveBeenCalledWith('auto', 'pfp');
    expect($('[data-install-preview]')).toBeNull();
    expect($('[data-line="proxy"] .sheet-line-result')!.textContent).toContain(`${K}.result.proxy-ok`);
  });

  it('[취소] 하면 쓰지 않는다', async () => {
    const fix = fixDeps();
    await mount(PROXY_OFF, { fix });
    await click('[data-line="proxy"] .sheet-line-action');
    await click('[data-preview-cancel]');
    expect($('[data-install-preview]')).toBeNull();
    expect(fix.proxyInstall).not.toHaveBeenCalled();
  });

  it.each([
    [{ action: 'appended' as const, existed: true }, `${PP}.appended`],
    [{ action: 'appended' as const, existed: false }, `${PP}.created`],
    [{ action: 'unchanged' as const, noop: true, removed: [], added: [] }, `${PP}.noop`],
  ])('무엇을 하는지 한 줄 — %o', async (patch, key) => {
    await mount(PROXY_OFF, { preview: previewDeps({ proxyPreview: vi.fn(async () => proxy(patch)) }) });
    await click('[data-line="proxy"] .sheet-line-action');
    expect($('[data-proxy-what]')!.textContent).toBe(key);
  });

  it('파일이 없어 새로 만들면 백업도 되돌리기 단추도 없으니 그렇게 말하지 않는다', async () => {
    await mount(PROXY_OFF, { preview: previewDeps({ proxyPreview: vi.fn(async () => proxy({ action: 'appended', existed: false })) }) });
    await click('[data-line="proxy"] .sheet-line-action');
    expect($('[data-undo-note]')!.textContent).toBe('ui:fix.new-note');
  });

  it('바꿀 것이 없으면 줄 비교·백업 안내가 없다', async () => {
    await mount(PROXY_OFF, { preview: previewDeps({ proxyPreview: vi.fn(async () => proxy({ action: 'unchanged', noop: true, removed: [], added: [] })) }) });
    await click('[data-line="proxy"] .sheet-line-action');
    expect($('[data-proxy-section] .hook-preview-diff')).toBeNull();
    expect($('[data-install-preview]')!.textContent).not.toContain('ui:fix.undo-note');
  });

  it('예전 claude() 함수가 남아 있으면 경고', async () => {
    await mount(PROXY_OFF, { preview: previewDeps({ proxyPreview: vi.fn(async () => proxy({ legacyUnmarked: true })) }) });
    await click('[data-line="proxy"] .sheet-line-action');
    expect($('[data-proxy-legacy]')!.textContent).toBe(`${PP}.legacy`);
  });

  it('미리보기를 못 받으면(마커 손상 등) 쓰지 않고 실패 한 줄', async () => {
    const fix = fixDeps();
    await mount(PROXY_OFF, { fix, preview: previewDeps({ proxyPreview: vi.fn(async () => { throw new Error('corrupted marker'); }) }) });
    await click('[data-line="proxy"] .sheet-line-action');
    expect($('[data-install-preview]')).toBeNull();
    expect($('[data-line="proxy"] .sheet-line-result')!.textContent).toContain(`${K}.result.failed`);
    expect(fix.proxyInstall).not.toHaveBeenCalled();
  });

  it('미리보기 뒤 셸 설정 파일이 바뀌어 409 면 주의 한 줄', async () => {
    const fix = fixDeps({ proxyInstall: vi.fn(async () => { throw new ApiError('changed', 409, 'settings-changed'); }) });
    await mount(PROXY_OFF, { fix });
    await click('[data-line="proxy"] .sheet-line-action');
    await click('[data-preview-apply]');
    const result = $('[data-line="proxy"] .sheet-line-result')!;
    expect(result.className).toContain('sheet-line-result--warn');
    expect(result.textContent).toContain(`${K}.result.hooks-changed`);
  });

  it('연동 다시 설치는 훅·프록시 두 칸 → 두 지문을 모두 보낸다', async () => {
    const fix = fixDeps();
    await mount(STATUS_EXAMPLE, { fix });
    await click('[data-fix="reinstall"]');
    const panel = $('#reinstall [data-install-preview]')!;
    expect(panel.querySelector('[data-hook-section]')).not.toBeNull();
    expect(panel.querySelector('[data-proxy-section]')).not.toBeNull();
    await click('#reinstall [data-preview-apply]');
    expect(fix.hookApply).toHaveBeenCalledWith('full', 'hfp');
    expect(fix.proxyInstall).toHaveBeenCalledWith('auto', 'pfp');
  });

  it('되돌릴 프록시 설치가 없으면 버튼이 없다', async () => {
    await mount(STATUS_EXAMPLE);
    expect($('[data-undo="proxy"]')).toBeNull();
  });

  it('되돌릴 프록시 설치가 있으면 버튼 → 한 번 더 확인 → 그 백업으로 되돌리고 다시 읽는다', async () => {
    const fetchProxyUndo = vi.fn()
      .mockResolvedValueOnce({ backupPath: '/h/.zshrc.bak-20261209-101010', createdAt: Date.now() - 60_000 })
      .mockResolvedValue(null);
    const pd = previewDeps({ fetchProxyUndo });
    await mount(STATUS_EXAMPLE, { preview: pd });
    expect($('[data-undo="hooks"]')).toBeNull();
    const btn = $('[data-undo="proxy"]')!;
    expect(btn.textContent).toBe(`${K}.proxy-undo.button`);
    expect(btn.getAttribute('data-tip')).toBe(`${K}.proxy-undo.title`);
    expect(btn.getAttribute('aria-description')).toBe(btn.getAttribute('data-tip'));
    await click('[data-undo="proxy"]');
    expect(pd.proxyRestore).not.toHaveBeenCalled();
    expect($('[data-undo-confirm="proxy"]')!.textContent).toContain(`${K}.proxy-undo.confirm`);
    await click('[data-undo-apply="proxy"]');
    expect(pd.proxyRestore).toHaveBeenCalledWith('/h/.zshrc.bak-20261209-101010');
    expect(pd.hookRestore).not.toHaveBeenCalled();
    expect($('[data-undo-result="proxy"]')!.textContent).toContain(`${K}.result.proxy-undo-ok`);
    expect(fetchProxyUndo.mock.calls.length).toBeGreaterThan(1);
    expect($('[data-undo="proxy"]')).toBeNull();
  });

  it('훅·프록시 둘 다 되돌릴 것이 있으면 두 버튼이 따로 보인다', async () => {
    const point = { backupPath: '/x.bak-20261209-101010', createdAt: Date.now() };
    await mount(STATUS_EXAMPLE, { preview: previewDeps({ fetchHookUndo: vi.fn(async () => point), fetchProxyUndo: vi.fn(async () => point) }) });
    expect($('[data-undo="hooks"]')).not.toBeNull();
    expect($('[data-undo="proxy"]')).not.toBeNull();
  });
});

describe('proxyDiffText', () => {
  it('- 지워짐 / + 생김', () => {
    expect(proxyDiffText(proxy())).toBe('-   local port=9999\n+   local port=9998');
  });
});

describe('fix-actions — 프록시 지문', () => {
  it('install-proxy 는 proxyFingerprint 를 함께 보낸다', async () => {
    const deps = fixDeps();
    await runFix('install-proxy', deps, { proxyFingerprint: 'p9' });
    expect(deps.proxyInstall).toHaveBeenCalledWith('auto', 'p9');
  });
  it('지문이 없으면 예전처럼 셸만', async () => {
    const deps = fixDeps();
    await runFix('install-proxy', deps);
    expect(deps.proxyInstall).toHaveBeenCalledWith('auto');
  });
});

describe('graph-api — 프록시 미리보기·되돌리기 호출', () => {
  const realFetch = globalThis.fetch;
  let calls: Array<{ url: string; init?: RequestInit }> = [];
  let reply: { status: number; body: unknown } = { status: 200, body: {} };
  beforeEach(() => {
    calls = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }) as unknown as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = realFetch; });

  it('proxyPreview — GET preview?shell=auto', async () => {
    reply = { status: 200, body: { success: true, data: proxy() } };
    expect((await proxyPreview('auto')).fingerprint).toBe('pfp');
    expect(calls[0].url).toBe('/api/settings/proxy/preview?shell=auto');
  });
  it('proxyInstall — 지문을 body 에 싣고, 409 는 reason 을 가진 ApiError', async () => {
    reply = { status: 409, body: { success: false, error: 'changed', data: { reason: 'settings-changed' } } };
    const err = await proxyInstall('auto', 'pfp').catch((e: unknown) => e);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ shell: 'auto', fingerprint: 'pfp' });
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, reason: 'settings-changed' });
  });
  it('fetchProxyUndo — data.undo', async () => {
    reply = { status: 200, body: { success: true, data: { undo: null } } };
    expect(await fetchProxyUndo()).toBeNull();
    expect(calls[0].url).toBe('/api/settings/proxy/undo?shell=auto');
  });
  it('proxyRestore — POST restore { backupPath, shell: auto }', async () => {
    reply = { status: 200, body: { success: true, data: { restoredFrom: '/z', preRestoreBackup: null } } };
    await proxyRestore('/h/.zshrc.bak-1');
    expect(calls[0].url).toBe('/api/settings/proxy/restore');
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ backupPath: '/h/.zshrc.bak-1', shell: 'auto' });
  });
});

describe('프록시 미리보기·되돌리기 문구 키 — 4개 언어', () => {
  const KEYS = [
    'result.proxy-undo-ok',
    'proxy-preview.noop', 'proxy-preview.appended', 'proxy-preview.created', 'proxy-preview.replaced',
    'proxy-preview.legacy',
    'proxy-undo.button', 'proxy-undo.title', 'proxy-undo.confirm', 'proxy-undo.apply',
  ];
  it.each(LANGS)('%s', (lang) => {
    for (const key of KEYS) expect(msg(lang, `ui:settings-view.sheet.${key}`), key).toBeTypeOf('string');
  });
});
