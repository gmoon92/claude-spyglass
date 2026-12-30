/**
 * worktree-hook-polish.test.tsx — 옛 워크트리 훅 정리 창의 남은 차이 W1~W6 (5.1 C11, 디자이너 4 대조 08-503)
 *
 * 지키는 것:
 *   W1 옛 훅만 지운 뒤 결과는 훅 등록 문구("연결했습니다")가 아니라 "옛 워크트리 훅을 지웠습니다", 다시 시작 안내는 다음 줄.
 *      상태 표시는 아이콘 컴포넌트(✓ 같은 글자 기호 없음).
 *   W2 적용 뒤 초점은 상단 줄로 빠지지 않고 그 줄의 결과 알림에 남는다([고치기] 가 사라져도).
 *   W3 되돌리기 단추 이름 "옛 워크트리 훅 되돌리기", 확인 문구도 옛 훅 기준. 창 안 안내가 가리키는 단추 이름 = 실제 단추.
 *   W4 옛 훅만 지우는 창 제목은 "옛 워크트리 훅 지우기".
 *   W5 설정 줄 오류 아이콘은 기초 error(원 + ✕) — 팔각형(blocked) 아님.
 *   W6 창 안 접힘 갈매기: 닫힘 ›, 열림 ⌄(설정 "자세히" 와 같은 방향).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LANGS, msg } from '../../../test-support/locales';
import { ensureDom } from '../../../test-support/ensure-dom';
import { SettingsSheet, type DiagnosticBundle, type PreviewDeps } from '../SettingsSheet';
import type { FixDeps } from '../fix-actions';
import type { HookPreviewData } from '../types';
import type { StatusPayload } from '../../../lib/status-api';
import { envelope, STATUS_EXAMPLE, withItem } from './status-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const K = 'ui:settings-view.sheet';
const SPY = 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh';
const RETIRED: StatusPayload = withItem('hooks', { level: 'error', reason: 'retired-hooks' }, STATUS_EXAMPLE);
const CLEAN: StatusPayload = withItem('hooks', { level: 'ok', reason: 'receiving' }, STATUS_EXAMPLE);
const bundle: DiagnosticBundle = { diag: null, sqlite: null, ladybug: null, proxy: null, logs: null };
const RETIRED_DIFF = { applied: [], modified: [], preserved: [], retired: ['WorktreeCreate', 'WorktreeRemove'], spyglassDir: 'unchanged' as const, spyglassDirAfter: '/s' };
const ONLY_RETIRED: HookPreviewData = {
  profile: 'full',
  diff: RETIRED_DIFF,
  changes: [
    { event: 'WorktreeCreate', kind: 'replaced', removed: [SPY], added: [], foreignRemoved: [] },
    { event: 'WorktreeRemove', kind: 'removed', removed: [SPY], added: [], foreignRemoved: [] },
  ],
  noop: false, unreadable: false, fingerprint: 'fp1',
};
const BACKUP = '/h/.claude/settings.json.bak-20261211-101010';

describe('옛 워크트리 훅 정리 창 (C11)', () => {
  let container: HTMLElement;
  let root: Root;
  let current: StatusPayload;
  const realFetch = globalThis.fetch;

  async function flush() {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  }
  async function mount(hook: Partial<PreviewDeps> = {}) {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/api/status') ? new Response(envelope(current), { status: 200 }) : new Response('{}', { status: 404 }),
    ) as unknown as typeof fetch;
    const fixDeps: FixDeps = {
      hookApply: vi.fn(async () => { current = CLEAN; return { diff: RETIRED_DIFF, backupPath: BACKUP, verify: 'ok' as const }; }),
      fetchDiag: vi.fn(async () => ({ hooks: { registeredCount: 10, expectedCount: 10, totalRegistered: 27, profileEventCount: 27, missingProfileEvents: [] } }) as never),
      proxyInstall: vi.fn(async () => { throw new Error('unused'); }),
      ladybugInstall: vi.fn(async () => null),
      graphRestart: vi.fn(async () => ({ running: true, circuitState: 'CLOSED' })),
    };
    const previewDeps: PreviewDeps = {
      hookPreview: vi.fn(async () => ONLY_RETIRED),
      // 적용 전에는 되돌릴 것이 없고, 적용 뒤에는 이번 정리 직전 백업이 되돌리기 지점이다(서버 hooks/undo).
      fetchHookUndo: vi.fn(async () => (current === CLEAN ? { backupPath: BACKUP, createdAt: Date.now() - 60_000 } : null)),
      hookRestore: vi.fn(async () => ({ restoredFrom: BACKUP, preRestoreBackup: null, finalSize: 1 })),
      proxyPreview: vi.fn(async () => { throw new Error('unused'); }),
      fetchProxyUndo: vi.fn(async () => null),
      proxyRestore: vi.fn(async () => ({ restoredFrom: '/z', preRestoreBackup: null })),
      ...hook,
    };
    await act(async () => {
      root.render(createElement(SettingsSheet, { onCopy: () => {}, bundleFetcher: async () => bundle, fixDeps, previewDeps, now: () => 0 }));
    });
    await flush();
  }
  const $ = (sel: string) => container.querySelector<HTMLElement>(sel);
  const click = async (sel: string) => {
    await act(async () => { $(sel)!.focus(); $(sel)!.click(); });
    await flush();
  };
  const openAndApply = async () => {
    await click('[data-line="hooks"] .sheet-line-action');
    await click('[data-install-preview] [data-preview-apply]');
  };

  beforeEach(() => {
    current = RETIRED;
    try { localStorage.clear(); } catch { /* 없음 */ }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    globalThis.fetch = realFetch;
  });

  it('W1 옛 훅만 지운 결과는 정리 문구 + 다음 줄 다시 시작 안내, 상태는 아이콘이고 ✓ 글자가 없다', async () => {
    await mount();
    await openAndApply();
    const result = $('[data-line="hooks"] .sheet-line-result')!;
    expect(result.querySelector('[data-result-text]')!.textContent).toBe(`${K}.result.hooks-retired-ok`);
    expect(result.querySelector('[data-result-note]')!.textContent).toBe(`${K}.result.restart-claude`);
    expect(result.textContent).not.toContain(`${K}.result.hooks-ok`);
    expect(result.querySelector('svg[data-status-icon="ok"]')).not.toBeNull();
    expect(result.textContent).not.toMatch(/[✓⚠✕]/);
  });

  it('W2 적용 뒤 [고치기] 가 사라져도 초점은 그 줄의 결과 알림에 있다', async () => {
    await mount();
    await openAndApply();
    expect($('[data-line="hooks"] .sheet-line-action')).toBeNull();
    expect(document.activeElement).toBe($('[data-line="hooks"] .sheet-line-result'));
  });

  it('W3 되돌리기 단추·확인 문구가 옛 워크트리 훅 기준이고, 창 안 안내가 그 단추 이름을 가리킨다', async () => {
    await mount();
    await click('[data-line="hooks"] .sheet-line-action');
    const note = $('[data-install-preview] [data-undo-note]')!;
    await click('[data-install-preview] [data-preview-apply]');
    const btn = $('[data-undo="hooks"]')!;
    expect(btn.textContent).toBe(`${K}.retired-undo.button`);
    expect(note.dataset.undoNote).toBe(`${K}.retired-undo.button`);
    expect(btn.getAttribute('data-tip')).toBe(`${K}.retired-undo.title`);
    expect(btn.getAttribute('aria-description')).toBe(btn.getAttribute('data-tip'));
    await click('[data-undo="hooks"]');
    expect($('[data-undo-confirm="hooks"]')!.textContent).toContain(`${K}.retired-undo.confirm`);
  });

  it('C11 되돌리기 확인은 한 줄 한 정보 — 되돌릴 지점·그 뒤 변경도 돌아감·지금 파일 백업, 세 줄', async () => {
    await mount();
    await openAndApply();
    await click('[data-undo="hooks"]');
    const lines = [...$('[data-undo-confirm="hooks"]')!.querySelectorAll('.hook-preview-note-line')].map((e) => e.textContent);
    expect(lines).toEqual([`${K}.retired-undo.confirm`, `${K}.retired-undo.confirm-after`, `${K}.retired-undo.confirm-backup`]);
  });

  it('W3 새로고침 뒤에도(같은 백업이면) 옛 워크트리 훅 되돌리기 이름을 유지하고, 다른 백업이면 훅 설치 되돌리기', async () => {
    await mount();
    await openAndApply();
    act(() => root.unmount());
    root = createRoot(container);
    await mount();
    expect($('[data-undo="hooks"]')!.textContent).toBe(`${K}.retired-undo.button`);
    act(() => root.unmount());
    root = createRoot(container);
    await mount({ fetchHookUndo: vi.fn(async () => ({ backupPath: '/other.bak', createdAt: Date.now() - 60_000 })) });
    expect($('[data-undo="hooks"]')!.textContent).toBe(`${K}.undo.button`);
  });

  it('W4 옛 훅만 지우는 창 제목은 "옛 워크트리 훅 지우기"', async () => {
    await mount();
    await click('[data-line="hooks"] .sheet-line-action');
    expect($('[data-install-preview] h2')!.textContent).toBe('ui:fix.title-retired');
  });

  it('W5 설정 줄 오류 아이콘은 원 + ✕(error) 이다', async () => {
    await mount();
    expect($('[data-line="hooks"] .sheet-line-icon svg[data-status-icon="error"]')).not.toBeNull();
    expect(container.querySelector('svg[data-status-icon="blocked"]')).toBeNull();
  });

  it('W6 창 안 접힘 갈매기는 닫힘 › 이고 열리면 90도 돌아 ⌄ 가 된다', async () => {
    await mount();
    await click('[data-line="hooks"] .sheet-line-action');
    const paths = [...container.querySelectorAll('[data-install-preview] details.fold > summary > svg.icon:first-child path')].map((p) => p.getAttribute('d'));
    expect(paths.length).toBe(2);
    expect(new Set(paths)).toEqual(new Set(['m9.5 6 6 6-6 6']));
    const css = readFileSync(join(__dirname, '../../../../assets/css/shell.css'), 'utf8');
    expect(css).toContain('.fix-dialog .fold[open] > summary > .icon:first-child { transform: rotate(90deg); }');
  });

  it('새 문구 키는 4개 언어에 있다', () => {
    const keys = [
      'ui:fix.title-retired', 'ui:fix.undo-note', 'ui:fix.undo-note-both',
      `${K}.result.hooks-retired-ok`, `${K}.result.restart-claude`,
      `${K}.retired-undo.button`, `${K}.retired-undo.title`, `${K}.retired-undo.confirm`,
    ];
    for (const lang of LANGS) for (const key of keys) expect(msg(lang, key), `${lang} ${key}`).toBeTruthy();
  });
});
