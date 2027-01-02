/**
 * settings-sheet.test.tsx — 설정 한 장 화면 (C1·C2·C4)
 *
 * 지키는 것:
 *   - 정상이면 초록 줄 네 개(버전·이벤트·API·서버)뿐이고 고치기 버튼이 하나도 없다.
 *   - 문제 줄에만 버튼이 붙고, 누르면 결과가 그 줄 아래 한 줄로 보인다(셸 흉내 로그 없음). 고친 뒤 상태를 다시 읽는다.
 *     훅 설치는 미리보기를 거친다(자세한 흐름은 hook-preview.test.tsx).
 *   - 셸 선택·보관 기간·포트 변경·스키마·CAS·"전체 진단 다시 실행" 은 화면에 없다. 기술 값은 진단 정보에만 있다.
 *   - 구역 id(version·hooks·proxy·config)로 앵커가 달리고, focusId 로 들어오면 그 줄로 스크롤한다.
 *   - 화면 문구 키는 4개 언어에 모두 있다.
 *
 * 입력: 상태 API 계약 예시(status-fixture) + 설정 API 묶음 가짜. 서버 호출은 fixDeps 로 바꾼다.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { LANGS, msg } from '../../../test-support/locales';
import { ensureDom } from '../../../test-support/ensure-dom';
import { SettingsSheet, type DiagnosticBundle, type PreviewDeps, type SettingsSheetProps } from '../SettingsSheet';
import { HINT_REASONS, KNOWN_REASONS } from '../sheet-logic';
import type { FixDeps } from '../fix-actions';
import type { StorageUsage } from '../storage-logic';
import { useViewStore } from '../../../stores/view-store';
import type { DiagData, HookData } from '../types';
import type { StatusPayload } from '../../../lib/status-api';
import { envelope, STATUS_EXAMPLE, withItem } from './status-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const K = 'ui:settings-view.sheet';

const hooks: HookData = {
  path: '/h/.claude/settings.json', exists: true, parsed: true, spyglassDir: '/s', events: [],
  registeredCount: 10, expectedCount: 10, fileSize: 1, totalRegistered: 27, profileEventCount: 27, missingProfileEvents: [],
};
const tool = (name: string) => ({ name, available: true, version: '1.0', raw: null, installHint: '' });
const diag: DiagData = {
  versions: { bun: tool('bun'), claude: tool('claude'), git: tool('git'), curl: tool('curl'), jq: tool('jq') },
  hooks,
  graph: { configFile: '/cfg', circuit: { state: 'CLOSED', consecutiveFailures: 0, fallbackRate: 0 }, sync: { running: true, cursor: 1 }, cacheDir: '/g', cacheSizeBytes: 1024 },
  server: { port: 9999, pid: 1234, uptimeSec: 60, bunVersion: '1.2', spyglassHome: '/h/.spyglass', logsDir: '/l', cwd: '/c' },
  ladybug: { installed: true },
  proxy: null,
  sqlite: null,
  retention: { days: 30 },
};
const bundle: DiagnosticBundle = {
  diag,
  sqlite: { dbPath: '/h/.spyglass/spyglass.db', dbSizeBytes: 1024, migration: { version: 75, filename: '075.sql' }, cliVersion: null },
  ladybug: { method: 'brew', installed: true, version: '0.16', bunAvailable: true, brewAvailable: true, npmAvailable: true },
  proxy: { shell: 'zsh', profilePath: '/h/.zshrc', profileExisted: true, installed: true, corrupted: false, hasMarkerOpen: true, hasMarkerClose: true },
  logs: { dir: '/l', files: [] },
};

const ALL_OK: StatusPayload = [
  ['version', 'up-to-date'], ['proxy', 'receiving'],
].reduce((d, [id, reason]) => withItem(id as 'version', { level: 'ok', reason }, d), STATUS_EXAMPLE);

function fixDeps(): FixDeps {
  return {
    hookApply: vi.fn(async () => ({ diff: { applied: [], modified: [], preserved: [], spyglassDir: '', spyglassDirAfter: '' }, backupPath: null, verify: 'ok' as const })),
    fetchDiag: vi.fn(async () => diag),
    proxyInstall: vi.fn(async () => ({ installedTo: '/h/.zshrc', shell: 'zsh', backupPath: null, action: 'replaced' as const, nextAction: '', verify: 'ok' as const })),
    ladybugInstall: vi.fn(async () => null),
    graphRestart: vi.fn(async () => ({ running: true, circuitState: 'CLOSED' })),
  };
}

function previewDeps(): PreviewDeps {
  return {
    hookPreview: vi.fn(async () => ({
      profile: 'full' as const,
      diff: { applied: ['Stop'], modified: [], preserved: [], spyglassDir: 'unchanged', spyglassDirAfter: '/s' },
      changes: [{ event: 'Stop', kind: 'added' as const, removed: [], added: ['bash $SPYGLASS_DIR/hooks/spyglass-collect.sh'], foreignRemoved: [] }],
      noop: false,
      unreadable: false,
      fingerprint: 'fp1',
    })),
    fetchHookUndo: vi.fn(async () => null),
    hookRestore: vi.fn(async () => ({ restoredFrom: '/b', preRestoreBackup: null, finalSize: 1 })),
    proxyPreview: vi.fn(async () => ({
      shell: 'zsh', profilePath: '/h/.zshrc', existed: true, action: 'appended' as const,
      removed: [], added: ['# >>> spyglass proxy >>>', 'claude() {', '}', '# <<< spyglass proxy <<<'],
      legacyUnmarked: false, noop: false, fingerprint: 'pfp',
    })),
    fetchProxyUndo: vi.fn(async () => null),
    proxyRestore: vi.fn(async () => ({ restoredFrom: '/z', preRestoreBackup: null })),
  };
}

const SMALL_USAGE: StorageUsage = {
  total_bytes: 100, items: { db: 1, wal: 1, graph: 1, archive: 1, logs: 1 }, saved_bytes: 5, saved_state: 'ready',
  disk_free_bytes: 7, daily_growth_bytes: 1, last_cleanup: null,
};

describe('SettingsSheet', () => {
  let container: HTMLElement;
  let root: Root;
  let statusCalls: number;
  let statusUrls: string[];
  let copied: string[];

  const realFetch = globalThis.fetch;
  async function mount(status: StatusPayload | Error, props: Partial<SettingsSheetProps> = {}) {
    statusCalls = 0;
    statusUrls = [];
    copied = [];
    // 상태 API 만 fetch 로 받는다(설정 API 묶음은 bundleFetcher 로 주입).
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/status')) {
        statusCalls += 1;
        statusUrls.push(String(input));
        return status instanceof Error ? new Response('x', { status: 404 }) : new Response(envelope(status), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;
    await act(async () => {
      root.render(createElement(SettingsSheet, {
        onCopy: (text: string) => copied.push(text),
        bundleFetcher: async () => bundle,
        fixDeps: fixDeps(),
        previewDeps: previewDeps(),
        now: () => 0,
        ...props,
      }));
    });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  }
  const $ = (sel: string) => container.querySelector<HTMLElement>(sel);
  const $$ = (sel: string) => [...container.querySelectorAll<HTMLElement>(sel)];
  /** 진단 정보(펼침)를 뺀 본문 — 평소 사용자가 보는 부분. 저장 공간 [자세히] 도 펼침이라 진단 칸을 콕 집어 뺀다. */
  const surface = () => {
    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelector('details.settings-sheet-diag')?.remove();
    return clone.innerHTML;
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

  it('[다시 확인] 은 상태를 서버 캐시 없이 새로 읽고 버전도 지금 다시 확인한다 — 끝나면 상태를 한 번 더 (C1)', async () => {
    let finish: () => void = () => {};
    const recheckVersion = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    await mount(STATUS_EXAMPLE, { recheckVersion });
    expect(statusUrls).toEqual(['/api/status']);
    await act(async () => { $('[data-sheet-recheck]')!.click(); });
    expect(recheckVersion).toHaveBeenCalledTimes(1);
    expect(statusUrls).toEqual(['/api/status', '/api/status?fresh=1']);
    await act(async () => { finish(); await Promise.resolve(); });
    expect(statusUrls).toEqual(['/api/status', '/api/status?fresh=1', '/api/status?fresh=1']);
  });

  it('[고치기] 뒤에는 상태를 새로 읽되 버전은 다시 확인하지 않는다', async () => {
    const recheckVersion = vi.fn(async () => {});
    await mount(withItem('hooks', { level: 'error', reason: 'not-registered' }, STATUS_EXAMPLE), { recheckVersion });
    await act(async () => { $('[data-line="hooks"] .sheet-line-action')!.click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    await act(async () => { $('[data-preview-apply]')!.click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(statusUrls.at(-1)).toBe('/api/status?fresh=1');
    expect(recheckVersion).not.toHaveBeenCalled();
  });

  it('정상이면 초록 줄(연결 넷 + 관계 그래프)뿐이고 고치기 버튼이 없다', async () => {
    await mount(ALL_OK);
    // 판정 줄(언어 고르기 줄·진단 정보 복사 줄은 판정 줄이 아니다).
    const lines = $$('.sheet-line:not([data-line="language"]):not([data-line="diag-info"])');
    expect(lines.map((l) => l.dataset.line)).toEqual(['version', 'hooks', 'proxy', 'config', 'graph']);
    expect(lines.every((l) => l.classList.contains('sheet-line--ok'))).toBe(true);
    expect($$('.sheet-line-action:not(.is-quiet)')).toHaveLength(0);
    expect($('[data-line="config"]')!.textContent).not.toContain('data-size');
  });

  it('5.0.0 설정 최소안 — 값·설명 두 칸(가운데점 없음), 연결 머리 아래 4줄, 맨 아래 화면 언어, 진단 복사는 quiet', async () => {
    await mount(ALL_OK);
    // ① 값과 설명은 다른 칸이고 사이에 가운데점을 붙이지 않는다.
    const proxy = $('[data-line="proxy"]')!;
    expect(proxy.querySelector('.sheet-line-message')).not.toBeNull();
    expect(proxy.querySelector('.sheet-line-hint')).not.toBeNull();
    expect(proxy.querySelector('.sheet-line-message')!.contains(proxy.querySelector('.sheet-line-hint'))).toBe(false);
    for (const l of $$('.sheet-line')) expect(l.textContent).not.toContain(' · ');
    // ② 버전·이벤트 수집·사용량 수집·서버 4줄이 "연결" 머리 한 구역에.
    const conn = $('#sheet-connection-title')!.closest('section')!;
    expect([...conn.querySelectorAll('.sheet-line')].map((l) => (l as HTMLElement).dataset.line)).toEqual(['version', 'hooks', 'proxy', 'config']);
    // ③ 맨 아래 "화면 언어" 한 줄(언어 고르기).
    const sections = $$('.settings-sheet > section');
    const last = sections[sections.length - 1];
    expect(last.querySelector('[data-line="language"]')).not.toBeNull();
    expect(last.querySelector('select')).not.toBeNull();
    // ④ 진단 정보 복사는 대표 색이 아닌 quiet 단추.
    const copy = $('[data-copy-diagnostics]')!;
    expect(copy.classList.contains('is-primary')).toBe(false);
    expect(copy.classList.contains('is-quiet')).toBe(true);
  });

  describe('저장 공간(F30)', () => {
    const USAGE = {
      total_bytes: 380_000_000,
      items: { db: 225_000_000, wal: null, graph: 23_000_000, archive: 110_000_000, logs: 2_600_000 },
      saved_bytes: 6_200_000_000,
      disk_free_bytes: 2_100_000_000,
      daily_growth_bytes: null,
      last_cleanup: { at: new Date().setHours(3, 0, 0, 0), deleted_sessions: 12, freed_bytes: 1, retention_days: 30 },
    };
    const row = (id: string) => $(`[data-storage-row="${id}"]`)!;

    it('서버 줄의 용량은 저장 공간의 전체 한 값이다 — 다른 이름의 두 번째 용량(옛 「데이터」)을 보이지 않는다(5.2 R8)', async () => {
      await mount(ALL_OK, { storageFetcher: async () => USAGE });
      const server = $('[data-line="config"]')!.textContent!;
      expect(server).toContain(`${K}.server.storage-size`);
      expect(server).not.toContain('data-size');
    });

    it('서버 줄 아래 새 묶음 — 본 줄 다섯과 [자세히] 의 항목별 크기·하루 증가, 한 줄 한 정보', async () => {
      await mount(ALL_OK, { storageFetcher: async () => USAGE });
      const section = $('[data-storage-section]')!;
      expect(section).not.toBeNull();
      // 서버 줄(연결 묶음) 뒤, 진단 앞.
      expect(section.compareDocumentPosition($('#sheet-connection-title')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
      expect(section.compareDocumentPosition($('#diagnostics')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect([...section.querySelectorAll('.storage-kv')[0].querySelectorAll('[data-storage-row]')].map((e) => e.getAttribute('data-storage-row')))
        .toEqual(['used', 'saved', 'disk-free', 'last-cleanup', 'retention']);
      expect(row('used').textContent).toContain('362.4 MB');
      // 압축으로 아낀 공간 — 사용 줄 바로 아래 보조 줄, 이름에 툴팁.
      expect(row('saved').classList.contains('storage-kv-row--secondary')).toBe(true);
      expect(row('saved').previousElementSibling).toBe(row('used'));
      expect(row('saved').querySelector('.storage-kv-label')!.getAttribute('data-tip')).toBe('ui:help.glossary.compression-saved.desc');
      expect(row('last-cleanup').querySelector('.storage-kv-value')!.textContent).toBe('3:00\u00a0AM');
      expect(row('last-cleanup').querySelector('.storage-kv-sub')!.textContent).toContain('cleaned-older');
      expect(row('retention').textContent).toContain('retention-raw');
      // [자세히] — 잴 수 없는 항목·하루 증가 빈 상태.
      expect(section.querySelector('details.storage-details')).not.toBeNull();
      expect(row('wal').querySelector('.storage-kv-value')!.textContent).toBe('ui:settings-view.sheet.storage.unknown');
      expect(row('daily-growth').querySelector('.storage-kv-value')!.textContent).toBe('ui:settings-view.sheet.storage.growth-pending');
      // 가운데점·줄표로 잇지 않는다.
      expect(section.textContent).not.toMatch(/·|—/);
    });

    it('디스크 여유 색은 disk 판정 — 부족이면 문제 색', async () => {
      await mount(withItem('disk', { level: 'error', reason: 'critical' }, ALL_OK), { storageFetcher: async () => USAGE });
      expect(row('disk-free').querySelector('.storage-kv-value--error')).not.toBeNull();
    });

    it('정리 기록이 없으면 "아직 정리 전", 읽지 못하면 확인할 수 없다는 한 줄(빈 칸이 아니다)', async () => {
      await mount(ALL_OK, { storageFetcher: async () => ({ ...USAGE, last_cleanup: null }) });
      expect(row('last-cleanup').querySelector('.storage-kv-value')!.textContent).toBe('ui:settings-view.sheet.storage.not-cleaned');
      act(() => root.unmount());
      root = createRoot(container);
      // 보던 값이 있으면 다시 읽다 실패해도 그 값을 둔다.
      await mount(ALL_OK, { storageFetcher: async () => { throw new Error('boom'); } });
      expect($('[data-storage-row="last-cleanup"]')).not.toBeNull();
      expect($('[data-storage-section]')!.textContent).not.toContain(`${K}.storage.failed`);
      act(() => root.unmount());
      root = createRoot(container);
      useViewStore.setState({ views: new Map() }); // 한 번도 읽지 못한 때
      await mount(ALL_OK, { storageFetcher: async () => { throw new Error('boom'); } });
      expect($('[data-storage-section]')!.textContent).toContain('ui:settings-view.sheet.storage.failed');
    });

    it('[오래된 기록 정리…](5.1 B1) — 정리 API 가 있는 서버만 단추, 정리 중이면 "정리 중" 단추가 창 대신 안내 한 줄', async () => {
      // 옛 서버 응답(cleanup_job 키 없음) — 단추 없음.
      await mount(ALL_OK, { storageFetcher: async () => USAGE });
      expect($('[data-cleanup-open]')).toBeNull();
      act(() => root.unmount());
      root = createRoot(container);

      const running = {
        id: 1, days: 7, cutoff: 1, state: 'running' as const, step: 2 as const, failed_step: null, error: null, started_at: 1, finished_at: null,
        expected_sessions: 3, deleted_sessions: null, backup: null, backup_skipped: false, freed_bytes: null, unreclaimed_bytes: null,
        reclaim: null, reclaim_only: false,
      };
      await mount(ALL_OK, { storageFetcher: async () => ({ ...USAGE, cleanup_job: running }) });
      const open = $('[data-cleanup-open]')!;
      expect(open.getAttribute('data-cleanup-open')).toBe('running');
      expect(row('last-cleanup').querySelector('.storage-kv-value')!.textContent).toBe('ui:settings-view.sheet.storage.cleanup.last-running');
      await act(async () => { open.click(); });
      expect($('[data-cleanup-dialog]')).toBeNull();
      expect($('[data-cleanup-notice]')!.textContent).toBe('ui:settings-view.sheet.storage.cleanup.running-announce');
      act(() => root.unmount());
      root = createRoot(container);

      // 도는 정리가 없으면 창을 연다.
      await mount(ALL_OK, { storageFetcher: async () => ({ ...USAGE, cleanup_job: null }) });
      await act(async () => { $('[data-cleanup-open]')!.click(); });
      expect($('[data-cleanup-dialog]')).not.toBeNull();
    });

    it('정리가 도는 동안 작업 상태만 1.5초마다 읽고, 끝나면 저장 공간을 다시 읽어 마지막 정리 줄을 바꾼다', async () => {
      const base = {
        id: 4, days: 7, cutoff: 1, step: 1 as const, failed_step: null, error: null, started_at: 1, finished_at: null,
        expected_sessions: 2, deleted_sessions: null, backup: null, backup_skipped: false, freed_bytes: null, unreclaimed_bytes: null,
        reclaim: null, reclaim_only: false,
      };
      const done = { ...base, state: 'done' as const, step: 3 as const, deleted_sessions: 2, finished_at: 2 };
      let storageCalls = 0;
      const storageFetcher = async () => {
        storageCalls += 1;
        return storageCalls === 1
          ? { ...USAGE, cleanup_job: { ...base, state: 'running' as const } }
          : { ...USAGE, cleanup_job: done, last_cleanup: { ...USAGE.last_cleanup, deleted_sessions: 2, retention_days: 7, manual: true } };
      };
      const cleanupJobFetcher = vi.fn(async () => done);
      await mount(ALL_OK, { storageFetcher, cleanupJobFetcher });
      expect(row('last-cleanup').querySelector('.storage-kv-value')!.textContent).toBe('ui:settings-view.sheet.storage.cleanup.last-running');
      await act(async () => { await new Promise((r) => setTimeout(r, 1_700)); });
      expect(cleanupJobFetcher).toHaveBeenCalled();
      expect(storageCalls).toBe(2);
      expect(row('last-cleanup').querySelector('.storage-kv-value')!.textContent).toBe('3:00\u00a0AM');
    });

    it('이어서 끝낸 정리가 백업 둘을 남기면 끝 알림에 백업 문장을 붙이고, 저장 공간에 줄로도 남긴다', async () => {
      const kept = { count: 2, bytes: 2_048 };
      const job = {
        id: 9, days: 7, cutoff: 1, state: 'done' as const, step: 3 as const, failed_step: null, error: null, started_at: 1, finished_at: 2,
        expected_sessions: 2, deleted_sessions: 2, backup: { path: '~/b', bytes: 1_024 }, backup_skipped: false, kept_backups: kept,
        freed_bytes: null, unreclaimed_bytes: null, reclaim: null, reclaim_only: false,
      };
      const preview = {
        generated_at: 1, total_bytes: 9_000, auto: { retention_days: 30, last_cleanup: null, next_after: 2 }, job: null,
        periods: [{ days: 7, cutoff: 1, sessions: 2, kept_sessions: 1, oldest_at: 1, estimated_bytes: 10, after_bytes: 8_990 }],
        backup: { possible: true, needed_bytes: 1, required_bytes: 2, unfinished: true, free_bytes: 10, path: '~/b/' },
      };
      await mount(ALL_OK, { storageFetcher: async () => ({ ...USAGE, cleanup_job: null, kept_backups: kept }) });
      expect(row('cleanup-backups')).not.toBeNull();
      const statusFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).endsWith('/storage/cleanup')) return statusFetch(input, init);
        return new Response(JSON.stringify({ success: true, data: init?.method === 'POST' ? { job } : preview }), { status: 200 });
      }) as unknown as typeof fetch;
      await act(async () => { $('[data-cleanup-open]')!.click(); });
      for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
      await act(async () => { $('[data-cleanup-run]')!.click(); });
      for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
      expect($('[data-cleanup-dialog]')).toBeNull();
      const C = 'ui:settings-view.sheet.storage.cleanup';
      expect($('[data-cleanup-notice]')!.textContent).toBe(`${C}.done-announce ${C}.done-backups`);
    });

    it('4개 언어에 저장 공간 문구가 다 있다', () => {
      const keys = ['title', 'used', 'saved', 'disk-free', 'last-cleanup', 'retention', 'unknown', 'computing', 'not-cleaned', 'cleaned-older',
        'retention-raw', 'retention-summary', 'details', 'item.db', 'item.wal', 'item.graph', 'item.archive', 'item.logs',
        'daily-growth', 'growth-pending', 'growth-value', 'failed', 'loading'];
      for (const lang of LANGS) {
        for (const k of keys) {
          const v = msg(lang, `ui:settings-view.sheet.storage.${k}`);
          expect(v, `${lang} ${k}`).toBeTruthy();
          expect(v, `${lang} ${k}`).not.toMatch(/·|—/);
        }
      }
    });
  });

  it('수집기 자기 진단 두 줄을 진단 구역에 그린다 — 4.17 F11', async () => {
    await mount({
      ...ALL_OK,
      diagnostics: [
        { id: 'api-errors', level: 'warn', reason: 'errors', detail: { rateLimited: 3, serverErrors: 0 } },
        { id: 'limit-headers', level: 'warn', reason: 'not-read', detail: {} },
      ],
    });
    const diag = $$('#diagnostics .sheet-line:not([data-line="graph"]):not([data-line="diag-info"])');
    expect(diag.map((l) => l.dataset.line)).toEqual(['api-errors', 'limit-headers']);
    expect(diag.every((l) => l.classList.contains('sheet-line--warn'))).toBe(true);
    expect(diag[0].textContent).toContain(`${K}.diag.api.errors`);
    expect(diag[1].textContent).toContain(`${K}.diag.limit.not-read-hint`);
    expect($$('#diagnostics .sheet-line-action:not(.is-quiet)')).toHaveLength(0);
  });

  it('5.0.0 설정 손질 — 줄 상태는 아이콘(글자 아님), 펼침 머리는 공용 chevron, 진단 복사는 아이콘 있는 quiet 단추', async () => {
    await mount(withItem('hooks', { level: 'error', reason: 'not-registered' }, ALL_OK));
    // #8 연결 줄 상태: 글자 기호 대신 상태 아이콘(svg). 막힘은 막힘 모양.
    for (const icon of $$('.sheet-line[data-line] .sheet-line-icon')) expect(icon.querySelector('svg') !== null || icon.textContent === '').toBe(true);
    expect($('[data-line="version"] .sheet-line-icon svg[data-status-icon="ok"]')).not.toBeNull();
    expect($('[data-line="hooks"] .sheet-line-icon svg[data-status-icon="error"]')).not.toBeNull();
    // #9 펼침 머리: 기본 삼각형 대신 ds-chevron.
    for (const summary of $$('details.settings-details > summary')) {
      expect(summary.querySelector('.ds-chevron'), summary.textContent ?? '').not.toBeNull();
    }
    // #10 진단 정보 복사: 복사 아이콘 + quiet.
    const copy = $('[data-copy-diagnostics]')!;
    expect(copy.classList.contains('is-quiet')).toBe(true);
    expect(copy.querySelector('svg.settings-copy-icon')).not.toBeNull();
  });

  it('구역 앵커 id 는 상태 API fix 키의 구역 이름과 같다', async () => {
    await mount(STATUS_EXAMPLE);
    for (const item of STATUS_EXAMPLE.items) {
      if (!item.fix) continue;
      const anchor = item.fix.replace(/^settings#/, '');
      expect(container.querySelector(`#${anchor}`), anchor).not.toBeNull();
    }
  });

  it('탭·셸 선택·보관 기간·포트 변경·스키마·CAS·다시 실행 버튼이 평소 화면에 없다', async () => {
    await mount(STATUS_EXAMPLE);
    const html = surface();
    for (const gone of ['settings-nav', 'data-settings-tab', 'data-proxy-shell', 'settings-refresh-btn', 'port-change', 'retention', 'migration', 'cas-label', 'install-stream']) {
      expect(html).not.toContain(gone);
    }
  });

  it('업데이트 줄의 [업데이트] 는 설치 방식(brew·git)과 상관없이 확인 창을 연다', async () => {
    for (const updateChannel of ['brew', 'git']) {
      const onOpenUpdate = vi.fn();
      await mount(withItem('version', { detail: { updateChannel } }), { onOpenUpdate });
      const btn = $('[data-line="version"] .sheet-line-action')!;
      expect(btn.dataset.fix).toBe('open-update');
      act(() => btn.click());
      expect(onOpenUpdate).toHaveBeenCalledOnce();
      expect(copied).toEqual([]);
    }
  });

  it('이벤트 수집이 끊겼으면 그 줄에만 고치기, 누르면 결과 한 줄 + 상태 다시 읽기', async () => {
    const deps = fixDeps();
    await mount(withItem('hooks', { level: 'error', reason: 'not-registered' }, ALL_OK), { fixDeps: deps });
    const buttons = $$('.sheet-line-action:not(.is-quiet)');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].closest('.sheet-line')!.getAttribute('data-line')).toBe('hooks');
    const before = statusCalls;
    await act(async () => { buttons[0].click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    // 바로 쓰지 않고 미리보기부터 — [적용] 을 눌러야 미리보기 지문과 함께 적용한다.
    expect(deps.hookApply).not.toHaveBeenCalled();
    await act(async () => { $('[data-line="hooks"] [data-preview-apply]')!.click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(deps.hookApply).toHaveBeenCalledWith('full', 'fp1');
    expect($('[data-install-preview]')).toBeNull();
    const result = $('[data-line="hooks"] .sheet-line-result')!;
    expect(result.textContent).toContain(`${K}.result.hooks-ok`);
    expect($$('.sheet-line-result')).toHaveLength(1);
    expect(statusCalls).toBeGreaterThan(before);
  });

  it('프록시가 꺼져 있으면 자동 감지 셸로 설치한다(셸을 고르지 않는다) — 미리보기를 거쳐', async () => {
    const deps = fixDeps();
    await mount(withItem('proxy', { level: 'warn', reason: 'not-installed' }, ALL_OK), { fixDeps: deps });
    await act(async () => { $('[data-line="proxy"] .sheet-line-action')!.click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(deps.proxyInstall).not.toHaveBeenCalled();
    await act(async () => { $('[data-line="proxy"] [data-preview-apply]')!.click(); });
    expect(deps.proxyInstall).toHaveBeenCalledWith('auto', 'pfp');
  });

  it('진단 정보 복사는 펼침 화면과 같은 기술 정보를 담는다', async () => {
    await mount(STATUS_EXAMPLE);
    act(() => $('[data-copy-diagnostics]')!.click());
    const text = copied[0];
    for (const needle of ['## Status', 'proxy: warn (bypassed)', 'port: 9999', 'schema: v75', 'retention: 30d', 'shell: zsh']) {
      expect(text).toContain(needle);
    }
    expect($('details')!.textContent).toContain('9999');
  });

  it('가리기가 켜져 있으면 진단 정보 화면과 복사 모두 값이 "내용 가림" 이다(4.17 E5 — 복사도 가린다)', async () => {
    setPrivacyMask(true);
    try {
      await mount(STATUS_EXAMPLE);
      act(() => $('[data-copy-diagnostics]')!.click());
      const text = copied[0];
      expect(text).toContain('port: ui:privacy.content');
      expect(text).not.toContain('9999');
      expect(text).not.toContain('zsh');
      expect($('details')!.textContent).not.toContain('9999');
    } finally {
      setPrivacyMask(false);
    }
  });

  it('상태를 못 읽으면 오류 한 줄을 보이고 진단 정보 복사는 그대로 된다', async () => {
    await mount(new Error('status 404'));
    expect($('[role="alert"]')!.textContent).toContain(`${K}.status-failed`);
    act(() => $('[data-copy-diagnostics]')!.click());
    expect(copied[0]).toContain('port: 9999');
    expect(copied[0]).not.toContain('## Status');
  });

  it('focusId 로 들어오면 그 줄로 스크롤한다', async () => {
    const spy = vi.fn();
    const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
    const orig = proto.scrollIntoView;
    proto.scrollIntoView = spy;
    try {
      await mount(STATUS_EXAMPLE, { focusId: 'proxy' });
      expect(spy).toHaveBeenCalled();
      expect(spy.mock.contexts[0]).toBe($('#proxy'));
    } finally {
      proto.scrollIntoView = orig;
    }
  });

  // 5.0.0 #5(디자이너 4 반복 동작 대조): 상단 줄 이유를 두 번째 누를 때부터 설정 줄 강조가 다시 나오지 않았다 —
  // 같은 #구역으로 다시 오면 focusId 가 그대로라 강조 effect 가 돌지 않았다. 이동마다 달라지는 focusNonce(location.key)로 다시 강조한다.
  it('같은 구역으로 다시 들어와도(focusNonce 만 바뀜) 그 줄을 다시 강조한다', async () => {
    const spy = vi.fn();
    const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
    const orig = proto.scrollIntoView;
    proto.scrollIntoView = spy;
    try {
      await mount(STATUS_EXAMPLE, { focusId: 'proxy', focusNonce: 'k1' });
      expect($('#proxy')!.classList.contains('is-flash')).toBe(true);
      $('#proxy')!.classList.remove('is-flash'); // 1.4초 뒤 강조가 끝난 상태
      spy.mockClear();
      await mount(STATUS_EXAMPLE, { focusId: 'proxy', focusNonce: 'k2' });
      expect($('#proxy')!.classList.contains('is-flash')).toBe(true);
      expect(spy).toHaveBeenCalled();
    } finally {
      proto.scrollIntoView = orig;
    }
  });

  // 상단 경고 「관계 그래프 멈춤」 → /settings#graph. 그 줄은 진단 묶음이 온 뒤에야 그려지고, 저장 공간은 더 늦게 와 높이를 바꾼다.
  describe('늦게 그려지는 줄로 이동', () => {
    const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
    const orig = proto.scrollIntoView;
    let spy: ReturnType<typeof vi.fn>;
    let sendBundle: () => Promise<void>;
    let sendStorage: () => Promise<void>;
    let late: Partial<SettingsSheetProps>;
    const last = () => spy.mock.contexts[spy.mock.contexts.length - 1];

    beforeEach(() => {
      spy = vi.fn();
      proto.scrollIntoView = spy;
      let giveBundle: (b: DiagnosticBundle) => void = () => {};
      let giveStorage: (u: StorageUsage) => void = () => {};
      const bundleLater = new Promise<DiagnosticBundle>((r) => { giveBundle = r; });
      const storageLater = new Promise<StorageUsage>((r) => { giveStorage = r; });
      sendBundle = () => act(async () => { giveBundle(bundle); });
      sendStorage = () => act(async () => { giveStorage(SMALL_USAGE); });
      late = { bundleFetcher: () => bundleLater, storageFetcher: () => storageLater, focusId: 'graph', focusNonce: 'k1' };
    });
    afterEach(() => { proto.scrollIntoView = orig; });

    it('줄이 그려지는 대로 그 줄을 보이고 강조한다', async () => {
      await mount(STATUS_EXAMPLE, late);
      expect($('#graph')).toBeNull();
      await sendBundle();
      expect(last()).toBe($('#graph'));
      expect($('#graph')!.classList.contains('is-flash')).toBe(true);
    });

    it('뒤늦게 온 칸이 높이를 바꾸면 자리를 다시 맞춘다 — 강조는 한 번', async () => {
      await mount(STATUS_EXAMPLE, late);
      await sendBundle();
      $('#graph')!.classList.remove('is-flash');
      spy.mockClear();
      await sendStorage();
      expect(last()).toBe($('#graph'));
      expect($('#graph')!.classList.contains('is-flash')).toBe(false);
    });

    it('그사이 사용자가 스크롤했으면 끌어오지 않는다', async () => {
      await mount(STATUS_EXAMPLE, late);
      act(() => { container.dispatchEvent(new Event('wheel', { bubbles: true })); });
      await sendBundle();
      await sendStorage();
      expect(spy).not.toHaveBeenCalled();
    });

    it('다 온 뒤에 다시 읽은 것으로는 움직이지 않는다', async () => {
      await mount(STATUS_EXAMPLE, late);
      await sendBundle();
      await sendStorage();
      await act(async () => { await new Promise((r) => setTimeout(r, 400)); });
      spy.mockClear();
      await act(async () => { $('[data-sheet-recheck]')!.click(); });
      expect(spy).not.toHaveBeenCalled();
    });
  });

  it('관계 그래프 줄은 늘 보인다 — 정상이면 정상·동기화 중(단추 없음), 멈추면 [다시 시작]', async () => {
    await mount(ALL_OK);
    const ok = $('[data-line="graph"]')!;
    expect(ok.classList.contains('sheet-line--ok')).toBe(true);
    expect(ok.querySelector('.sheet-line-message')!.textContent).toBe(`${K}.graph.ok`);
    expect(ok.querySelector('.sheet-line-hint')!.textContent).toBe(`${K}.graph.ok-hint`);
    expect(ok.querySelector('.sheet-line-action')).toBeNull();
    const stopped = { ...bundle, diag: { ...diag, graph: { ...diag.graph, sync: { running: false, cursor: 1 } } } };
    act(() => root.unmount());
    root = createRoot(container);
    await mount(ALL_OK, { bundleFetcher: async () => stopped });
    expect($('[data-line="graph"]')!.textContent).toContain(`${K}.graph.stopped`);
    expect($('[data-line="graph"] [data-fix="restart-graph"]')).not.toBeNull();
  });

  it('5.0.1 대조 — 카드 제목은 연결·진단, 진단 정보는 이름·설명·[복사] 한 줄, 다시 확인·언어 줄은 아이콘', async () => {
    // ST1 제목 문구(4개 언어 중 ko 기준) — '연결 상태'·'문제가 있나요?' 가 아니다.
    expect(msg('ko', 'settings-view.sheet.connection-title')).toBe('연결');
    expect(msg('ko', 'settings-view.sheet.diagnostics-title')).toBe('진단');
    await mount(ALL_OK);
    // ST3 진단 정보: 다른 줄과 같은 칸 구조 — 이름 / (값 없음) / 설명 / 오른쪽 [복사].
    const info = $('#diagnostics .sheet-line[data-line="diag-info"]')!;
    expect(info).not.toBeNull();
    expect(info.querySelector('.sheet-line-label')!.textContent).toBe(`${K}.diag-info.label`);
    expect(info.querySelector('.sheet-line-hint')!.textContent).toBe(`${K}.diag-info.hint`);
    const copy = info.querySelector('.sheet-line-action[data-copy-diagnostics]')!;
    expect(copy.textContent).toBe(`${K}.diag-info.copy`);
    expect(info.textContent).not.toContain(' · ');
    expect($('.settings-sheet-diag-actions [data-copy-diagnostics]')).toBeNull();
    // ST6 다시 확인: 새로고침 아이콘 + quiet.
    expect($('[data-sheet-recheck] svg')).not.toBeNull();
    // ST6 화면 카드 언어 줄: 지구 아이콘 + '이 브라우저에 저장' 설명.
    const lang = $('[data-line="language"]')!;
    expect(lang.querySelector('.sheet-line-icon svg[data-icon="globe"]')).not.toBeNull();
    expect(lang.querySelector('.sheet-line-hint')!.textContent).toBe(`${K}.language.hint`);
  });

  it('ST-1 카드 4개 — 연결 / 저장 공간 / 진단 / 화면, 버전은 연결 첫 줄, 그래프는 진단, 화면 언어는 화면 카드', async () => {
    const stopped = { ...bundle, diag: { ...diag, graph: { ...diag.graph, sync: { running: false, cursor: 1 } } } };
    await mount(ALL_OK, { bundleFetcher: async () => stopped });
    const cards = $$('.settings-sheet > section.settings-card');
    expect(cards.map((c) => c.querySelector('.settings-section-title')?.id)).toEqual([
      'sheet-connection-title', 'sheet-storage-title', 'sheet-diagnostics-title', 'sheet-display-title',
    ]);
    expect((cards[0].querySelector('.sheet-line') as HTMLElement).dataset.line).toBe('version');
    expect($('[data-line="graph"]')!.closest('section')).toBe(cards[2]);
    expect($('[data-line="language"]')!.closest('section')).toBe(cards[3]);
    expect(cards[3].querySelector('.settings-section-title')!.textContent).toBe(`${K}.display-title`);
  });
  it('관계 그래프가 멈췄으면 [다시 시작] — 확인 한 번 뒤에만 다시 시작하고 결과 한 줄 + 상태 다시 읽기', async () => {
    const deps = fixDeps();
    const stopped = { ...bundle, diag: { ...diag, graph: { ...diag.graph, circuit: { state: 'OPEN', consecutiveFailures: 5, fallbackRate: 1 } } } };
    await mount(ALL_OK, { fixDeps: deps, bundleFetcher: async () => stopped });
    const btn = $('[data-line="graph"] .sheet-line-action')!;
    expect(btn.getAttribute('data-fix')).toBe('restart-graph');

    // 누르면 확인 칸만 — 아직 다시 시작하지 않는다. [취소] 하면 아무것도 하지 않는다.
    await act(async () => { btn.click(); });
    expect($('[data-graph-restart-confirm]')).not.toBeNull();
    expect(deps.graphRestart).not.toHaveBeenCalled();
    await act(async () => { $('[data-graph-restart-cancel]')!.click(); });
    expect($('[data-graph-restart-confirm]')).toBeNull();
    expect(deps.graphRestart).not.toHaveBeenCalled();

    await act(async () => { $('[data-line="graph"] .sheet-line-action')!.click(); });
    const before = statusCalls;
    await act(async () => { $('[data-graph-restart-apply]')!.click(); });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
    expect(deps.graphRestart).toHaveBeenCalledOnce();
    expect($('[data-graph-restart-confirm]')).toBeNull();
    expect($('[data-line="graph"] .sheet-line-result')!.textContent).toContain(`${K}.result.graph-restarted`);
    expect(statusCalls).toBeGreaterThan(before);
  });

  it('상태 응답 전에도 카드 제목과 줄 자리를 먼저 잡는다(ST7) — 응답이 오며 카드가 끼어들어 아래를 밀지 않게', async () => {
    // 상태 API·저장 공간이 아직 안 온 상태(서버를 막 켰을 때 6초 넘게 이렇다).
    globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    await act(async () => {
      root.render(createElement(SettingsSheet, {
        onCopy: () => {},
        bundleFetcher: () => new Promise<DiagnosticBundle>(() => {}),
        storageFetcher: () => new Promise<never>(() => {}),
        fixDeps: fixDeps(),
        previewDeps: previewDeps(),
        now: () => 0,
      }));
    });
    // 연결 카드: 제목 + 줄 4개 자리(예전에는 카드 없이 '불러오는 중…' 한 줄).
    const conn = $('[aria-labelledby="sheet-connection-title"]')!;
    expect(conn).not.toBeNull();
    expect(conn.querySelector('#sheet-connection-title')!.textContent).toBe('ui:settings-view.sheet.connection-title');
    expect(conn.querySelectorAll('[data-skeleton-line]')).toHaveLength(4);
    // 보조기술에는 '불러오는 중' 을 한 번 알린다(눈에는 줄 모양만).
    expect(conn.querySelector('[role="status"] .sr-only')!.textContent).toBe('ui:settings-view.loading');
    expect($('.settings-loading')).toBeNull();
    // 저장 공간: 줄 5개 + 자세히 자리.
    expect($$('#storage > .storage-kv [data-skeleton-row]')).toHaveLength(5);
    expect($('#storage .storage-note')).toBeNull();
    // 진단: 그래프 줄 + 진단 줄 둘 자리, 진단 정보 줄은 그대로.
    expect($$('#diagnostics [data-skeleton-line]')).toHaveLength(3);
    expect($('#diagnostics [data-line="diag-info"]')).not.toBeNull();
  });

  it('저장 공간은 응답 전후로 줄 이름과 순서가 같고 값만 채워진다', async () => {
    let answer: (v: StorageUsage) => void = () => {};
    await mount(STATUS_EXAMPLE, { storageFetcher: () => new Promise<StorageUsage>((res) => { answer = res; }) });
    const labels = (): Array<string | null> => $$('#storage .storage-kv-label').map((el) => el.textContent);
    const before = labels();
    const firstRow = $('#storage [data-storage-row="used"]');
    expect($$('#storage > .storage-kv [data-skeleton-row]')).toHaveLength(5);
    await act(async () => { answer(SMALL_USAGE); });
    expect(labels()).toEqual(before);
    expect($('#storage [data-storage-row="used"]')).toBe(firstRow);
    expect($$('#storage [data-skeleton-row]')).toHaveLength(0);
  });

  it('나갔다 다시 열면 지난 값부터 보인다 — 스켈레톤으로 돌아가지 않는다', async () => {
    await mount(STATUS_EXAMPLE, { storageFetcher: async () => SMALL_USAGE });
    const lines = $$('.sheet-line[data-line]').length;
    act(() => root.unmount());
    root = createRoot(container);
    globalThis.fetch = vi.fn(() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const never = () => new Promise<never>(() => {});
    await act(async () => {
      root.render(createElement(SettingsSheet, {
        onCopy: () => {}, bundleFetcher: never, storageFetcher: never, fixDeps: fixDeps(), previewDeps: previewDeps(), now: () => 0,
      }));
    });
    expect($$('[data-skeleton-line]')).toHaveLength(0);
    expect($$('#storage [data-skeleton-row]')).toHaveLength(0);
    expect($$('.sheet-line[data-line]')).toHaveLength(lines);
  });

  it('다시 읽다 실패하면 보던 값을 두고, 언제 값인지와 읽지 못했음을 머리에 밝힌다', async () => {
    let clock = 1_000_000;
    const time = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    await mount(STATUS_EXAMPLE, { storageFetcher: async () => SMALL_USAGE });
    expect($('.settings-card-note .load-failed')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    clock += 60_000;
    let reads = 0;
    await mount(new Error('서버 꺼짐'), { storageFetcher: async () => { reads += 1; throw new Error('서버 꺼짐'); } });
    for (const card of ['#storage', '[aria-labelledby="sheet-connection-title"]']) {
      expect($(`${card} .settings-card-note .as-of`), card).not.toBeNull();
      expect($(`${card} .settings-card-note .load-failed`), card).not.toBeNull();
    }
    expect($('[data-storage-row="used"] .storage-kv-value')!.textContent).not.toBe('');
    // [다시 시도] 는 그 카드만 다시 읽는다.
    await act(async () => { ($('#storage .load-failed-retry') as HTMLButtonElement).click(); });
    expect(reads).toBe(2);
    time.mockRestore();
  });

  it('응답이 오면 스켈레톤은 사라지고 실제 줄로 바뀐다', async () => {
    await mount(STATUS_EXAMPLE);
    expect($$('[data-skeleton-line]')).toHaveLength(0);
    expect($('[aria-labelledby="sheet-connection-title"] [data-line]')).not.toBeNull();
  });
});

describe('설정 한 장 문구 키 — 4개 언어', () => {
  it.each(LANGS)('%s 에 줄 판정이 만드는 문구 키가 모두 있다', (lang) => {
    // 무엇이 문제인가 — 대시보드와 공용(ui:status.<id>.<reason>).
    for (const [id, reasons] of Object.entries(KNOWN_REASONS)) {
      for (const r of reasons) expect(msg(lang, `ui:status.${id}.${r}`), `status.${id}.${r}`).toBeTypeOf('string');
    }
    // 무엇을 하면 되나 — 설정 화면 전용 hint.
    for (const [id, reasons] of Object.entries(HINT_REASONS)) {
      for (const r of reasons) expect(msg(lang, `ui:settings-view.sheet.hint.${id}.${r}`), `hint.${id}.${r}`).toBeTypeOf('string');
    }
    for (const lvl of ['ok', 'warn', 'error']) expect(msg(lang, `ui:settings-view.sheet.level.${lvl}`)).toBeTypeOf('string');
    // 관계 그래프 [다시 시작] — 버튼·확인·결과.
    for (const k of ['action.restart', 'graph.restart-confirm', 'result.graph-restarted', 'result.graph-restart-stuck']) {
      expect(msg(lang, `ui:settings-view.sheet.${k}`), k).toBeTypeOf('string');
    }
  });

});
