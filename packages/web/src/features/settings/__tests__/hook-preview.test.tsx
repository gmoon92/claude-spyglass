/**
 * hook-preview.test.tsx — 훅 설치 미리보기와 되돌리기 (E2)
 *
 * 배경: 고치기·연동 다시 설치가 미리보기 없이 ~/.claude/settings.json 의 훅 이벤트를 통째로 바꿨고,
 *   검증에 성공하면 백업을 지워 되돌릴 수 없었다. 되돌리기 API 는 화면에서 쓰지 않았다.
 *
 * 지키는 것:
 *   - 훅을 건드리는 설치는 미리보기부터: 바뀌는 이벤트·다른 도구 훅 삭제 경고·줄 비교. [취소] 하면 쓰지 않는다.
 *   - [적용] 은 미리보기 지문을 보낸다. 그 사이 파일이 바뀌면(409 settings-changed) 주의 한 줄.
 *   - 되돌릴 설치가 있을 때만 [훅 설치 되돌리기] 가 보이고, 한 번 더 확인한 뒤 되돌린다.
 *   - 새 문구 키는 4개 언어에 있다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LANGS, msg } from '../../../test-support/locales';
import { ensureDom } from '../../../test-support/ensure-dom';
import { SettingsSheet, type DiagnosticBundle, type PreviewDeps } from '../SettingsSheet';
import { diffText, hookSummary } from '../InstallPreviewPanel';
import { runFix, runHookUndo, type FixDeps } from '../fix-actions';
import { ApiError, fetchHookUndo, hookApply, hookPreview, hookRestore } from '../hooks-api';
import type { HookPreviewData } from '../types';
import type { StatusPayload } from '../../../lib/status-api';
import { envelope, STATUS_EXAMPLE, withItem } from './status-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const K = 'ui:settings-view.sheet';
const OTHER = '[Bash] node /opt/other-tool/guard.js';
const SPY = 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh';

const preview = (patch: Partial<HookPreviewData> = {}): HookPreviewData => ({
  profile: 'full',
  diff: { applied: ['Stop'], modified: ['PreToolUse'], preserved: [], spyglassDir: 'unchanged', spyglassDirAfter: '/s' },
  changes: [
    { event: 'PreToolUse', kind: 'replaced', removed: [OTHER], added: [SPY], foreignRemoved: [OTHER] },
    { event: 'SessionStart', kind: 'unchanged', removed: [], added: [], foreignRemoved: [] },
    { event: 'Stop', kind: 'added', removed: [], added: [SPY], foreignRemoved: [] },
  ],
  noop: false,
  unreadable: false,
  fingerprint: 'fp1',
  ...patch,
});

const bundle: DiagnosticBundle = { diag: null, sqlite: null, ladybug: null, proxy: null, logs: null };
const HOOKS_BROKEN: StatusPayload = withItem('hooks', { level: 'error', reason: 'not-registered' }, STATUS_EXAMPLE);

function fixDeps(over: Partial<FixDeps> = {}): FixDeps {
  return {
    hookApply: vi.fn(async () => ({ diff: preview().diff, backupPath: '/b', verify: 'ok' as const })),
    fetchDiag: vi.fn(async () => ({ hooks: { registeredCount: 10, expectedCount: 10, totalRegistered: 27, profileEventCount: 27, missingProfileEvents: [] } }) as never),
    proxyInstall: vi.fn(async () => ({ installedTo: '/h/.zshrc', shell: 'zsh', backupPath: null, action: 'replaced' as const, nextAction: '', verify: 'ok' as const })),
    ladybugInstall: vi.fn(async () => null),
    graphRestart: vi.fn(async () => ({ running: true, circuitState: 'CLOSED' })),
    ...over,
  };
}
function hookDeps(over: Partial<PreviewDeps> = {}): PreviewDeps {
  return {
    hookPreview: vi.fn(async () => preview()),
    fetchHookUndo: vi.fn(async () => null),
    hookRestore: vi.fn(async () => ({ restoredFrom: '/b', preRestoreBackup: '/p', finalSize: 1 })),
    proxyPreview: vi.fn(async () => ({
      shell: 'zsh', profilePath: '/h/.zshrc', existed: true, action: 'appended' as const,
      removed: [], added: ['# >>> spyglass proxy >>>', 'claude() {', '}', '# <<< spyglass proxy <<<'],
      legacyUnmarked: false, noop: false, fingerprint: 'pfp',
    })),
    fetchProxyUndo: vi.fn(async () => null),
    proxyRestore: vi.fn(async () => ({ restoredFrom: '/z', preRestoreBackup: null })),
    ...over,
  };
}

describe('SettingsSheet — 훅 설치 미리보기·되돌리기', () => {
  let container: HTMLElement;
  let root: Root;
  const realFetch = globalThis.fetch;

  async function flush() {
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
  }
  async function mount(status: StatusPayload, deps: { fix?: FixDeps; hook?: PreviewDeps } = {}) {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/api/status') ? new Response(envelope(status), { status: 200 }) : new Response('{}', { status: 404 }),
    ) as unknown as typeof fetch;
    await act(async () => {
      root.render(createElement(SettingsSheet, {
        onCopy: () => {},
        bundleFetcher: async () => bundle,
        fixDeps: deps.fix ?? fixDeps(),
        previewDeps: deps.hook ?? hookDeps(),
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

  it('고치기는 미리보기를 연다 — 바뀌는 이벤트, 다른 도구 훅 삭제 경고, 줄 비교', async () => {
    const fix = fixDeps();
    await mount(HOOKS_BROKEN, { fix });
    await click('[data-line="hooks"] .sheet-line-action');
    expect(fix.hookApply).not.toHaveBeenCalled();
    const panel = $('[data-line="hooks"] [data-install-preview]')!;
    // 그대로인 이벤트는 목록에 없다.
    expect([...panel.querySelectorAll<HTMLElement>('[data-change]')].map((li) => [li.dataset.change, li.dataset.kind])).toEqual([
      ['PreToolUse', 'replaced'],
      ['Stop', 'added'],
    ]);
    expect(panel.querySelector('[data-preview-foreign]')!.textContent).toContain(`PreToolUse: ${OTHER}`);
    // 원문 비교는 버튼 아래 접힘 "원문 비교와 파일 위치"(주 화면 v4 [고치기] 창 순서).
    expect(panel.querySelector('.hook-preview-diff pre')!.textContent).toBe(`PreToolUse\n- ${OTHER}\n+ ${SPY}\n\nStop\n+ ${SPY}`);
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.textContent).toContain('ui:fix.hook-sentence');
    expect(panel.textContent).toContain('ui:fix.undo-note');
  });

  it('settings.json 이 없어 새로 만들면 백업도 되돌리기 단추도 없으니 그렇게 말하지 않는다', async () => {
    await mount(HOOKS_BROKEN, { hook: hookDeps({ hookPreview: vi.fn(async () => preview({ fingerprint: 'missing' })) }) });
    await click('[data-line="hooks"] .sheet-line-action');
    expect($('[data-undo-note]')!.textContent).toBe('ui:fix.new-note');
  });

  it('은퇴한 Worktree 훅이 남아 있으면 [고치기] 가 있고, 미리보기는 그 이벤트를 "지움" 으로 보인다', async () => {
    const retired = withItem('hooks', { level: 'error', reason: 'retired-hooks' }, STATUS_EXAMPLE);
    const removed = preview({
      changes: [{ event: 'WorktreeCreate', kind: 'removed', removed: [SPY], added: [], foreignRemoved: [] }],
    });
    await mount(retired, { hook: hookDeps({ hookPreview: vi.fn(async () => removed) }) });
    await click('[data-line="hooks"] .sheet-line-action');
    const li = $('[data-line="hooks"] [data-install-preview] [data-change="WorktreeCreate"]')!;
    expect(li.dataset.kind).toBe('removed');
    expect(li.textContent).toContain(`${K}.preview.kind-removed`);
    expect($('[data-line="hooks"] .hook-preview-diff pre')!.textContent).toBe(`WorktreeCreate\n- ${SPY}`);
  });

  it('옛 워크트리 훅 정리만 있으면 요약 문장이 등록 문구가 아니고 접기 제목이 추가가 아니다', async () => {
    const retired = withItem('hooks', { level: 'error', reason: 'retired-hooks' }, STATUS_EXAMPLE);
    const onlyRetired = preview({
      diff: { applied: [], modified: [], preserved: [], retired: ['WorktreeCreate', 'WorktreeRemove'], spyglassDir: 'unchanged', spyglassDirAfter: '/s' },
      changes: [
        { event: 'WorktreeCreate', kind: 'replaced', removed: [SPY], added: [], foreignRemoved: [] },
        { event: 'WorktreeRemove', kind: 'removed', removed: [SPY], added: [], foreignRemoved: [] },
      ],
    });
    await mount(retired, { hook: hookDeps({ hookPreview: vi.fn(async () => onlyRetired) }) });
    await click('[data-line="hooks"] .sheet-line-action');
    const panel = $('[data-line="hooks"] [data-install-preview]')!;
    expect(panel.querySelector('.fix-sentence')!.textContent).toBe('ui:fix.hook-sentence-retired');
    expect(panel.querySelector('details.fold summary')!.textContent).toBe('ui:fix.hook-list');
  });

  it('[취소] 하면 쓰지 않고 닫힌다', async () => {
    const fix = fixDeps();
    await mount(HOOKS_BROKEN, { fix });
    await click('[data-line="hooks"] .sheet-line-action');
    await click('[data-preview-cancel]');
    expect($('[data-install-preview]')).toBeNull();
    expect(fix.hookApply).not.toHaveBeenCalled();
  });

  // 5.0.0 #4(디자이너 4 반복 동작 대조): 창을 닫으면 초점이 body 로 빠져 다음 Tab 이 맨 위 상단 줄 상태 단추로 갔다.
  it('[취소] 로 닫으면 초점이 연 [고치기] 단추로 돌아간다', async () => {
    await mount(HOOKS_BROKEN);
    const opener = $('[data-line="hooks"] .sheet-line-action')!;
    opener.focus();
    await click('[data-line="hooks"] .sheet-line-action');
    expect(document.activeElement?.hasAttribute('data-preview-cancel')).toBe(true);
    await click('[data-preview-cancel]');
    expect(document.activeElement).toBe($('[data-line="hooks"] .sheet-line-action'));
  });

  it('Esc 로 닫아도 초점이 연 [고치기] 단추로 돌아간다', async () => {
    await mount(HOOKS_BROKEN);
    $('[data-line="hooks"] .sheet-line-action')!.focus();
    await click('[data-line="hooks"] .sheet-line-action');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await flush();
    expect($('[data-install-preview]')).toBeNull();
    expect(document.activeElement).toBe($('[data-line="hooks"] .sheet-line-action'));
  });

  it('바꿀 것이 없으면 그렇게 알린다', async () => {
    const empty = preview({ noop: true, changes: preview().changes.map((c) => ({ ...c, kind: 'unchanged' as const, removed: [], added: [], foreignRemoved: [] })) });
    await mount(HOOKS_BROKEN, { hook: hookDeps({ hookPreview: vi.fn(async () => empty) }) });
    await click('[data-line="hooks"] .sheet-line-action');
    expect($('[data-preview-noop]')!.textContent).toContain(`${K}.preview.noop`);
    expect($('[data-change]')).toBeNull();
    expect($('.hook-preview-diff')).toBeNull();
  });

  it('깨진 설정 파일이면 설치할 수 없다고 알리고 [적용] 을 막는다 (예전: 새로 쓴다는 경고만)', async () => {
    const fix = fixDeps();
    await mount(HOOKS_BROKEN, { fix, hook: hookDeps({ hookPreview: vi.fn(async () => preview({ unreadable: true })) }) });
    await click('[data-line="hooks"] .sheet-line-action');
    expect($('[data-preview-unreadable]')!.textContent).toContain(`${K}.preview.unreadable`);
    expect(($('[data-preview-apply]') as HTMLButtonElement).disabled).toBe(true);
    expect(fix.hookApply).not.toHaveBeenCalled();
  });

  it('연동 다시 설치도 설정 파일이 깨져 있으면 [적용] 을 막는다', async () => {
    await mount(STATUS_EXAMPLE, { hook: hookDeps({ hookPreview: vi.fn(async () => preview({ unreadable: true })) }) });
    await click('[data-fix="reinstall"]');
    expect(($('[data-preview-apply]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('서버가 깨진 설정 파일이라고 409 를 주면 직접 고치라는 주의 한 줄', async () => {
    const fix = fixDeps({ hookApply: vi.fn(async () => { throw new ApiError('broken', 409, 'settings-unreadable'); }) });
    await mount(HOOKS_BROKEN, { fix });
    await click('[data-line="hooks"] .sheet-line-action');
    await click('[data-preview-apply]');
    const result = $('[data-line="hooks"] .sheet-line-result')!;
    expect(result.className).toContain('sheet-line-result--warn');
    expect(result.textContent).toContain(`${K}.result.hooks-unreadable`);
  });

  it('미리보기를 못 받으면 쓰지 않고 실패 한 줄', async () => {
    const fix = fixDeps();
    await mount(HOOKS_BROKEN, { fix, hook: hookDeps({ hookPreview: vi.fn(async () => { throw new Error('preview boom'); }) }) });
    await click('[data-line="hooks"] .sheet-line-action');
    expect($('[data-install-preview]')).toBeNull();
    expect($('[data-line="hooks"] .sheet-line-result')!.textContent).toContain(`${K}.result.failed`);
    expect(fix.hookApply).not.toHaveBeenCalled();
  });

  it('미리보기 뒤 파일이 바뀌어 409 면 주의 한 줄', async () => {
    const fix = fixDeps({ hookApply: vi.fn(async () => { throw new ApiError('changed', 409, 'settings-changed'); }) });
    await mount(HOOKS_BROKEN, { fix });
    await click('[data-line="hooks"] .sheet-line-action');
    await click('[data-preview-apply]');
    const result = $('[data-line="hooks"] .sheet-line-result')!;
    expect(result.className).toContain('sheet-line-result--warn');
    expect(result.textContent).toContain(`${K}.result.hooks-changed`);
  });

  it('연동 다시 설치도 미리보기를 거쳐 지문과 함께 훅 → 프록시 순으로 적용', async () => {
    const fix = fixDeps();
    await mount(STATUS_EXAMPLE, { fix });
    await click('[data-fix="reinstall"]');
    expect(fix.hookApply).not.toHaveBeenCalled();
    expect($('#reinstall [data-install-preview]')).not.toBeNull();
    await click('#reinstall [data-preview-apply]');
    expect(fix.hookApply).toHaveBeenCalledWith('full', 'fp1');
    expect(fix.proxyInstall).toHaveBeenCalledWith('auto', 'pfp');
    expect($('#reinstall .sheet-line-result')!.textContent).toContain(`${K}.result.reinstall-ok`);
  });

  it('되돌릴 설치가 없으면 [훅 설치 되돌리기] 가 없다', async () => {
    await mount(STATUS_EXAMPLE);
    expect($('[data-undo="hooks"]')).toBeNull();
  });

  it('되돌릴 설치가 있으면 버튼 → 한 번 더 확인 → 그 백업으로 되돌리고 다시 읽는다', async () => {
    const fetchUndo = vi.fn()
      .mockResolvedValueOnce({ backupPath: '/h/.claude/settings.json.bak-20261209-101010', createdAt: Date.now() - 60_000 })
      .mockResolvedValue(null);
    const hook = hookDeps({ fetchHookUndo: fetchUndo });
    await mount(STATUS_EXAMPLE, { hook });
    const btn = $('[data-undo="hooks"]')!;
    expect(btn.textContent).toContain(`${K}.undo.button`);
    expect(btn.getAttribute('data-tip')).toContain(`${K}.undo.title`);
    expect(btn.getAttribute('aria-description')).toBe(btn.getAttribute('data-tip'));
    await click('[data-undo="hooks"]');
    expect(hook.hookRestore).not.toHaveBeenCalled();
    expect($('[data-undo-confirm="hooks"]')!.textContent).toContain(`${K}.undo.confirm`);
    await click('[data-undo-apply="hooks"]');
    expect(hook.hookRestore).toHaveBeenCalledWith('/h/.claude/settings.json.bak-20261209-101010');
    expect($('[data-undo-result="hooks"]')!.textContent).toContain(`${K}.result.undo-ok`);
    // 되돌린 뒤 다시 읽으면 되돌릴 것이 없어 버튼이 사라진다.
    expect(fetchUndo.mock.calls.length).toBeGreaterThan(1);
    expect($('[data-undo="hooks"]')).toBeNull();
    expect($('[data-undo-confirm="hooks"]')).toBeNull();
  });
});

describe('diffText', () => {
  it('그대로인 이벤트는 빼고 - 지워짐 / + 생김', () => {
    expect(diffText(preview())).toBe(`PreToolUse\n- ${OTHER}\n+ ${SPY}\n\nStop\n+ ${SPY}`);
  });
});

describe('fix-actions — 지문·되돌리기', () => {
  it('지문이 있으면 hookApply 에 함께 보낸다', async () => {
    const deps = fixDeps();
    await runFix('install-hooks', deps, { fingerprint: 'fp9' });
    expect(deps.hookApply).toHaveBeenCalledWith('full', 'fp9');
  });
  it('settings-changed 가 아닌 실패는 실패 한 줄과 원인', async () => {
    const deps = fixDeps({ hookApply: vi.fn(async () => { throw new ApiError('boom', 500); }) });
    expect(await runFix('install-hooks', deps)).toEqual({ tone: 'error', key: `${K}.result.failed`, vars: { error: 'boom' } });
  });
  it('runHookUndo — 성공·실패 한 줄', async () => {
    expect(await runHookUndo('/b', vi.fn(async () => ({ restoredFrom: '/b', preRestoreBackup: null, finalSize: 1 })))).toEqual({ tone: 'ok', key: `${K}.result.undo-ok` });
    expect(await runHookUndo('/b', vi.fn(async () => { throw new Error('nope'); }))).toEqual({
      tone: 'error', key: `${K}.result.undo-failed`, vars: { error: 'nope' },
    });
  });
});

describe('hooks-api — 미리보기·되돌리기 호출', () => {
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

  it('hookPreview — GET preview?profile=full', async () => {
    reply = { status: 200, body: { success: true, data: preview() } };
    expect((await hookPreview('full')).fingerprint).toBe('fp1');
    expect(calls[0].url).toBe('/api/settings/hooks/preview?profile=full');
  });
  it('hookApply — 지문을 body 에 싣고, 409 는 reason 을 가진 ApiError', async () => {
    reply = { status: 409, body: { success: false, error: 'changed', data: { reason: 'settings-changed' } } };
    const err = await hookApply('full', 'fp1').catch((e: unknown) => e);
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ profile: 'full', fingerprint: 'fp1' });
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, reason: 'settings-changed', message: 'changed' });
  });
  it('fetchHookUndo — data.undo 를 돌려준다', async () => {
    reply = { status: 200, body: { success: true, data: { undo: null } } };
    expect(await fetchHookUndo()).toBeNull();
    expect(calls[0].url).toBe('/api/settings/hooks/undo');
  });
  it('hookRestore — POST restore { backupPath }', async () => {
    reply = { status: 200, body: { success: true, data: { restoredFrom: '/b', preRestoreBackup: null, finalSize: 1 } } };
    await hookRestore('/b');
    expect(calls[0].url).toBe('/api/settings/hooks/restore');
    expect(calls[0].init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ backupPath: '/b' });
  });
});

describe('E2 문구 키 — 4개 언어', () => {
  const KEYS = [
    'result.hooks-changed', 'result.undo-ok', 'result.undo-failed', 'result.hooks-unreadable', 'hint.hooks.settings-broken',
    'preview.noop', 'preview.unreadable', 'preview.kind-added', 'preview.kind-removed', 'preview.kind-replaced', 'preview.dir',
    'preview.foreign', 'preview.apply', 'preview.cancel',
    'undo.button', 'undo.title', 'undo.confirm', 'undo.apply',
  ];
  it.each(LANGS)('%s', (lang) => {
    for (const key of KEYS) expect(msg(lang, `ui:settings-view.sheet.${key}`), key).toBeTypeOf('string');
  });
});

describe('hookSummary — 고치기 요약 문장이 등록과 옛 훅 정리를 나눠 센다', () => {
  const retiredDiff = (retired: string[]) => ({ applied: [], modified: [], preserved: [], retired, spyglassDir: 'unchanged', spyglassDirAfter: '/s' });
  const change = (event: string, kind: 'added' | 'replaced' | 'removed' | 'unchanged') => ({ event, kind, removed: [], added: [], foreignRemoved: [] });

  it('정리만: 다른 도구 훅이 남아 "바꿈" 인 WorktreeCreate 도 정리로 센다', () => {
    const s = hookSummary(preview({ diff: retiredDiff(['WorktreeCreate', 'WorktreeRemove']), changes: [change('WorktreeCreate', 'replaced'), change('WorktreeRemove', 'removed')] }));
    expect(s).toEqual({ sentenceKey: 'ui:fix.hook-sentence-retired', n: 0, m: 2, changed: 2 });
  });

  it('섞임: 등록 n 과 정리 m 이 둘 다', () => {
    const s = hookSummary(preview({ diff: retiredDiff(['WorktreeRemove']), changes: [change('Stop', 'added'), change('PreToolUse', 'replaced'), change('SessionStart', 'unchanged'), change('WorktreeRemove', 'removed')] }));
    expect(s).toEqual({ sentenceKey: 'ui:fix.hook-sentence-mixed', n: 2, m: 1, changed: 3 });
  });

  it('등록만: 지금 문장 그대로(옛 서버 응답처럼 diff.retired 가 없어도)', () => {
    expect(hookSummary(preview())).toEqual({ sentenceKey: 'ui:fix.hook-sentence', n: 2, m: 0, changed: 2 });
  });

  it('접기 제목은 추가가 아니라 바뀌는 이벤트 수 — 지우는 이벤트도 들어 있다', () => {
    expect(msg('ko', 'ui:fix.hook-list')).not.toContain('추가');
    expect(msg('en', 'ui:fix.hook-list')).not.toContain('added');
  });

  it.each(LANGS)('%s: 요약 문장 3개·접기 제목 문구가 있다', (lang) => {
    for (const key of ['ui:fix.hook-sentence', 'ui:fix.hook-sentence-mixed', 'ui:fix.hook-sentence-retired', 'ui:fix.hook-list']) {
      expect(msg(lang, key), key).toBeTypeOf('string');
    }
  });
});
