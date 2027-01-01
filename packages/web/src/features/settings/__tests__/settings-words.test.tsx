/**
 * settings-words.test.tsx — 「설정」의 줄과 말, 보낼 글에서 경로 지우기. 값은 모두 지어낸 것이다
 */
import { describe, expect, it, vi } from 'vitest';
import type { PaneDetail } from '../../../components/pane/PaneScreen';
import type { PrivacyAlias } from '../../../lib/privacy-alias';
import type { StatusPayload } from '../../../lib/status-api';
import { shareText } from '../diagnostic-info';
import type { DiagnosticBundle } from '../install-sources';
import { problemsOf, rowOfHash } from '../settings-rows';
import { settingsWords, type SettingsWordsInput } from '../settings-words';
import type { StorageUsage } from '../storage-logic';
import { STATUS_EXAMPLE, withItem } from './status-fixture';

const K = 'ui:settings-pane';
const at = (id: 'version' | 'hooks' | 'proxy' | 'disk' | 'config', level: 'ok' | 'warn' | 'error', reason: string, base: StatusPayload, detail = {}): StatusPayload => withItem(id, { level, reason, detail }, base);
const OK = at('disk', 'ok', 'enough', at('hooks', 'ok', 'receiving', at('proxy', 'ok', 'receiving', at('version', 'ok', 'up-to-date', at('config', 'ok', 'valid', STATUS_EXAMPLE)))));
const USAGE: StorageUsage = {
  total_bytes: 100, items: { db: 1, wal: 1, graph: 1, archive: 1, logs: 1 }, saved_bytes: 5, disk_free_bytes: 7, daily_growth_bytes: 1,
  last_cleanup: { at: 1, deleted_sessions: 2, freed_bytes: 3, retention_days: 30 }, cleanup_job: null,
};
const act = Object.fromEntries(['recheck', 'fix', 'reinstall', 'update', 'ask', 'confirm', 'cancel', 'clean', 'lang', 'mute', 'retryAlerts', 'open', 'mask', 'terms', 'copy'].map((k) => [k, vi.fn()])) as unknown as SettingsWordsInput['act'];
const words = (over: Partial<SettingsWordsInput> = {}) => settingsWords({
  t: (key, vars) => (vars ? `${key} ${Object.values(vars).join(',')}` : key),
  lang: 'ko', ago: () => '3분 전', clock: () => '10:00', size: (n) => `${n}B`,
  privacy: { masked: false, content: (x: string) => x, session: (_: unknown, x: string) => x } as unknown as PrivacyAlias,
  status: OK, bundle: null, alerts: { alerts: [], muted: [] }, share: '글', copied: false,
  install: { busy: false, result: null, asking: null, undo: { hooks: null, proxy: null }, retired: false },
  cleanup: { storage: USAGE, job: null, done: null }, act, ...over,
});
const labels = (d: PaneDetail): string[] => (d.more && 'lead' in d.more ? d.more.links?.map((x) => x.label) : undefined) ?? [];

it('주소 — 옛 칸 이름도 새 줄로 연다. 모르는 이름이면 첫 줄이다', () => {
  expect(['', '#disk', '#storage', '#language', '#hooks', '#version', '#reinstall', '#nope'].map(rowOfHash)).toEqual(['link', 'disk', 'disk', 'lang', 'link', 'link', 'link', 'link']);
});

describe('연결', () => {
  it('고칠 것이 없으면 마지막 기록을 말하고 단추가 없다', () => {
    const { why, detail } = words()('link');
    expect([why, detail!.head, detail!.todo, detail!.action]).toEqual([`${K}.link.why`, `${K}.link.head`, `${K}.link.last 3분 전`, undefined]);
  });
  it('요즘 기록이 없으면 「잘 들어온다」고 하지 않는다', () => {
    expect(words({ status: at('hooks', 'ok', 'idle', OK) })('link').detail!.head).toBe(`${K}.link.head-ready`);
  });
  it('오류가 주의보다 먼저이고, 나머지는 줄로 선다. 새 버전과 디스크는 세지 않는다', () => {
    const bad = at('version', 'warn', 'update-available', at('disk', 'error', 'critical', at('proxy', 'warn', 'not-installed', at('config', 'warn', 'parse-error', at('hooks', 'error', 'script-missing', OK)))));
    expect(problemsOf(bad, null).map((x) => x.id)).toEqual(['hooks', 'proxy', 'config']);
    const { why, detail } = words({ status: bad })('link');
    expect([why, detail!.head.split(' ')[0], detail!.action!.label]).toEqual([`${K}.link.why-fix`, `${K}.link.script-missing`, 'ui:settings-view.sheet.action.fix']);
    expect(detail!.middle).toBeDefined();
    detail!.action!.run();
    expect(act.fix).toHaveBeenCalledWith(expect.objectContaining({ kind: 'install-hooks' }));
  });
  it('깨진 설정 파일은 고쳐 쓰지 않는다 — 다시 확인만 준다', () => {
    const { action } = words({ status: at('hooks', 'error', 'settings-broken', OK) })('link').detail!;
    expect(action!.label).toBe('ui:settings-view.sheet.action.recheck');
  });
  it('서버가 준 까닭을 모르면 서버의 급한 정도로 말한다', () => {
    expect(words({ status: at('hooks', 'error', 'brand-new', OK) })('link').detail!.head).toContain('ui:settings-view.sheet.level.error');
  });
  it('새 버전이 있으면 업데이트가 으뜸 단추다. 확인하지 못했으면 최신이라고 하지 않는다', () => {
    const newer = words({ status: at('version', 'warn', 'update-available', OK, { updateVersion: '9.9.9' }) })('link').detail!;
    expect([newer.head, newer.action!.label, newer.note]).toEqual([`${K}.link.head`, 'ui:settings-view.sheet.action.update', `${K}.link.newer 9.9.9`]);
    const more = words({ status: at('version', 'warn', 'check-failed', OK) })('link').detail!.more as { lead: string };
    expect(more.lead).toContain(`${K}.link.version-unknown`);
  });
  it('되돌리기는 되돌릴 곳이 있을 때만 있고, 한 번 더 묻는다', () => {
    const install = { busy: false, result: null, asking: null, undo: { hooks: { backupPath: '/b', createdAt: 1 }, proxy: null }, retired: false } as unknown as SettingsWordsInput['install'];
    const open = words({ install })('link').detail!;
    expect(labels(open)).toContain('ui:settings-view.sheet.undo.button');
    expect(labels(open)).not.toContain('ui:settings-view.sheet.proxy-undo.button');
    const asked = words({ install: { ...install, asking: 'undo-hooks' } })('link').detail!;
    expect([asked.todo, asked.action!.label]).toEqual(['ui:settings-view.sheet.undo.confirm 3분 전', 'ui:settings-view.sheet.undo.apply']);
  });
  it('읽는 중에는 비우고, 읽지 못하면 그렇다고 말한다', () => {
    expect(words({ status: undefined })('link').detail).toBeNull();
    expect(words({ status: null })('link').detail!.head).toBe(`${K}.down`);
  });
});

describe('저장 공간', () => {
  const storage = (over: Partial<StorageUsage>, more: Partial<SettingsWordsInput> = {}) => words({ cleanup: { storage: { ...USAGE, ...over }, job: null, done: null }, ...more })('disk').detail!;
  it('넉넉하면 정리하기는 「자세히」에 있다', () => {
    const d = storage({});
    expect([d.head, d.todo, d.action]).toEqual([`${K}.disk.head`, `${K}.disk.keep 30`, undefined]);
    expect(labels(d)).toEqual([`${K}.disk.clean`]);
  });
  it('직접 한 정리의 일수를 두는 기간이라고 하지 않는다', () => {
    expect(storage({ last_cleanup: { ...USAGE.last_cleanup!, manual: true, retention_days: 7 } }).todo).toBe(`${K}.disk.keep-summary`);
  });
  it('모자라면 정리하기가 으뜸 단추다. 재지 못했으면 넉넉하다고 하지 않는다', () => {
    const low = storage({}, { status: at('disk', 'warn', 'low', OK, { freeBytes: 9 }) });
    expect([low.head, low.todo, low.action!.label]).toEqual([`${K}.disk.head-low`, `${K}.disk.todo-low 9B`, `${K}.disk.clean`]);
    expect(storage({}, { status: at('disk', 'ok', 'unknown', OK) }).head).toBe(`${K}.disk.head-unknown`);
  });
  it('자동 정리가 이어서 실패하면 알린다', () => {
    const d = storage({}, { status: { ...OK, diagnostics: [{ id: 'cleanup', level: 'warn', reason: 'failed', detail: { count: 3, error: '잠김' } }] } });
    expect([d.head, d.todo, d.action!.label]).toEqual([`${K}.disk.head-stuck`, `${K}.disk.todo-stuck 3`, `${K}.disk.clean`]);
  });
  it('정리하는 동안에는 단추를 빼고 단계를 말한다', () => {
    const d = words({ cleanup: { storage: USAGE, job: { id: 1, state: 'running', step: 2 } as never, done: null } })('disk').detail!;
    expect([d.action, d.note, labels(d)]).toEqual([undefined, `${K}.disk.running 2`, []]);
  });
});

it('알림 — 모두 켜짐, 일부, 모두 꺼짐을 가르고 통째로 바꾼다', () => {
  const bell = (muted: string[]) => words({ alerts: { alerts: [], muted: muted as never } })('bell');
  const all = ['context', 'failures', 'limit', 'silence', 'usage'];
  expect([bell([]).why, bell(['usage']).why, bell(all).why]).toEqual([`${K}.on`, `${K}.bell.why-some`, `${K}.off`]);
  bell(['usage']).detail!.action!.run();
  expect([...vi.mocked(act.mute).mock.lastCall![0]].sort()).toEqual(all);
  bell(all).detail!.action!.run();
  expect(act.mute).toHaveBeenLastCalledWith([]);
});

it('문제 알리기 — 다 읽기 전에는 누르지 못한다', () => {
  expect(words({ share: null })('help').detail!.action!.disabled).toBe(true);
});

it('보낼 글 — 경로를 모두 지우고 수집기의 판정을 넣는다', () => {
  const status: StatusPayload = {
    ...at('hooks', 'error', 'not-registered', OK, { registeredDir: '/Users/hong/My Work/acme', serverDir: '/opt/acme' }),
    diagnostics: [{ id: 'cleanup', level: 'warn', reason: 'failed', detail: { error: "open '/Volumes/ACME/a.db': denied, see https://example.com/help" } }],
  };
  const bundle = {
    diag: null, ladybug: null, proxy: { shell: 'zsh', profilePath: '/Users/hong/.zshrc', installed: true, corrupted: false, hasMarkerOpen: true, hasMarkerClose: false },
    sqlite: { dbPath: '/Users/hong/Library/Application Support/acme/s.db', dbSizeBytes: 2048, migration: { version: 7, filename: '007_x.sql' }, cliVersion: null },
    logs: { dir: 'file:///Users/hong/logs', files: [] },
  } as unknown as DiagnosticBundle;
  const text = shareText({ status, ...bundle }, 0, 'UA');
  expect(text).not.toMatch(/hong|acme|Application|My Work/i);
  expect(text).toContain('installed / corrupted: yes / no');
  expect(text).toContain('(2.0 KB)');
  expect(text).toContain('denied, see https://example.com/help');
  expect(text).toContain('## Collector');
});
