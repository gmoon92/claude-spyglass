/**
 * apply-refresh-status.test.tsx — 설정에서 [적용]·[되돌리기] 한 직후 상단 줄도 바로 다시 읽는다 (5.1 C1, R3)
 *
 * 배경: SettingsSheet reload 가 자기 useStatus 만 다시 읽었다. 상단 줄(useTopStatus)은 따로 useStatus 를 쥐고 있어
 *   60초 주기·창 포커스까지 낡은 값을 그렸다. 그래서 옛 워크트리 훅을 지운 뒤에도 칩이 남고, 되돌린 뒤에는 칩이 다시 안 나왔다
 *   (새로고침해야 맞음). 서버 캐시는 설정 쓰기 성공 때 이미 비운다(routes/settings.ts invalidateDiagCacheNow).
 *
 * 지키는 것: 같은 화면에 설정 한 장과 상단 줄이 함께 있을 때, [적용]·[되돌리기] 성공 직후 상단 줄의 조건 목록이 바뀐 상태를 따른다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ensureDom } from '../../../test-support/ensure-dom';
import { SettingsSheet, type DiagnosticBundle, type PreviewDeps } from '../SettingsSheet';
import type { FixDeps } from '../fix-actions';
import type { StatusPayload } from '../../../lib/status-api';
import { useTopStatus } from '../../topbar/TopStatus';
import { envelope, STATUS_EXAMPLE, withItem } from './status-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SPY = 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh';
const RETIRED: StatusPayload = withItem('hooks', { level: 'error', reason: 'retired-hooks' }, STATUS_EXAMPLE);
const CLEAN: StatusPayload = withItem('hooks', { level: 'ok', reason: 'receiving' }, STATUS_EXAMPLE);
const bundle: DiagnosticBundle = { diag: null, sqlite: null, ladybug: null, proxy: null, logs: null };

/** 상단 줄 흉내 — AppShell 과 같은 훅(useTopStatus)으로 조건 칸 id 만 적는다. */
function TopProbe(): ReactElement {
  const { view } = useTopStatus(true);
  return createElement('output', { 'data-top-conds': view.all.map((c) => c.id).join(',') });
}

describe('설정 [적용]·[되돌리기] 직후 상단 줄 상태', () => {
  let container: HTMLElement;
  let root: Root;
  let current: StatusPayload;
  const realFetch = globalThis.fetch;

  async function flush() {
    for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
  }
  async function mount(fix: Partial<FixDeps>, hook: Partial<PreviewDeps>) {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('/api/status') ? new Response(envelope(current), { status: 200 }) : new Response('{}', { status: 404 }),
    ) as unknown as typeof fetch;
    const fixDeps: FixDeps = {
      hookApply: vi.fn(async () => ({ diff: { applied: [], modified: [], preserved: [], retired: ['WorktreeRemove'], spyglassDir: 'unchanged', spyglassDirAfter: '/s' }, backupPath: '/b', verify: 'ok' as const })),
      fetchDiag: vi.fn(async () => ({ hooks: { registeredCount: 10, expectedCount: 10, totalRegistered: 27, profileEventCount: 27, missingProfileEvents: [] } }) as never),
      proxyInstall: vi.fn(async () => { throw new Error('unused'); }),
      ladybugInstall: vi.fn(async () => null),
      graphRestart: vi.fn(async () => ({ running: true, circuitState: 'CLOSED' })),
      ...fix,
    };
    const previewDeps: PreviewDeps = {
      hookPreview: vi.fn(async () => ({
        profile: 'full' as const,
        diff: { applied: [], modified: [], preserved: [], retired: ['WorktreeRemove'], spyglassDir: 'unchanged' as const, spyglassDirAfter: '/s' },
        changes: [{ event: 'WorktreeRemove', kind: 'removed' as const, removed: [SPY], added: [], foreignRemoved: [] }],
        noop: false, unreadable: false, fingerprint: 'fp1',
      })),
      fetchHookUndo: vi.fn(async () => null),
      hookRestore: vi.fn(async () => ({ restoredFrom: '/b', preRestoreBackup: null, finalSize: 1 })),
      proxyPreview: vi.fn(async () => { throw new Error('unused'); }),
      fetchProxyUndo: vi.fn(async () => null),
      proxyRestore: vi.fn(async () => ({ restoredFrom: '/z', preRestoreBackup: null })),
      ...hook,
    };
    await act(async () => {
      root.render(createElement('div', null,
        createElement(TopProbe),
        createElement(SettingsSheet, { onCopy: () => {}, bundleFetcher: async () => bundle, fixDeps, previewDeps, now: () => 0 }),
      ));
    });
    await flush();
  }
  const $ = (sel: string) => container.querySelector<HTMLElement>(sel);
  const topConds = () => $('[data-top-conds]')!.dataset.topConds!.split(',').filter(Boolean);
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

  it('옛 워크트리 훅을 [적용] 으로 지우면 상단 줄의 훅 칸이 새로고침 없이 사라진다', async () => {
    current = RETIRED;
    await mount({ hookApply: vi.fn(async () => { current = CLEAN; return { diff: { applied: [], modified: [], preserved: [], retired: ['WorktreeRemove'], spyglassDir: 'unchanged', spyglassDirAfter: '/s' }, backupPath: '/b', verify: 'ok' as const }; }) }, {});
    expect(topConds()).toContain('hooks');
    await click('[data-line="hooks"] .sheet-line-action');
    await click('[data-line="hooks"] [data-install-preview] [data-preview-apply]');
    expect(topConds()).not.toContain('hooks');
  });

  it('[되돌리기] 로 옛 훅이 돌아오면 상단 줄의 훅 칸이 새로고침 없이 다시 나온다', async () => {
    current = CLEAN;
    const fetchUndo = vi.fn()
      .mockResolvedValueOnce({ backupPath: '/h/.claude/settings.json.bak-1', createdAt: Date.now() - 60_000 })
      .mockResolvedValue(null);
    await mount({}, {
      fetchHookUndo: fetchUndo,
      hookRestore: vi.fn(async () => { current = RETIRED; return { restoredFrom: '/b', preRestoreBackup: null, finalSize: 1 }; }),
    });
    expect(topConds()).not.toContain('hooks');
    await click('[data-undo="hooks"]');
    await click('[data-undo-apply="hooks"]');
    expect(topConds()).toContain('hooks');
  });
});
