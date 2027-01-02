/**
 * settings-words.test.tsx — 「설정」의 줄과 말, 보낼 글에서 경로 지우기. 값은 모두 지어낸 것이다
 */
import type { ReactElement } from 'react';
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
const act = Object.fromEntries(['recheck', 'retryStatus', 'retryStorage', 'fix', 'reinstall', 'update', 'ask', 'confirm', 'cancel', 'clean', 'lang', 'mute', 'retryAlerts', 'open', 'mask', 'dev', 'terms', 'copy'].map((k) => [k, vi.fn()])) as unknown as SettingsWordsInput['act'];
const words = (over: Partial<SettingsWordsInput> = {}) => settingsWords({
  t: (key, vars) => (vars ? `${key} ${Object.values(vars).join(',')}` : key),
  lang: 'ko', theme: 'stone', ago: () => '3분 전', clock: () => '10:00', size: (n) => `${n}B`,
  privacy: { masked: false, content: (x: string) => x, session: (_: unknown, x: string) => x } as unknown as PrivacyAlias,
  status: OK, checked: null, old: { status: null, storage: null }, bundle: null, alerts: { alerts: [], muted: [] }, summon: null, app: true, dev: false, share: '글', copied: false,
  install: { busy: false, result: null, asking: null, undo: { hooks: null, proxy: null }, retired: false },
  cleanup: { storage: USAGE, failed: false, job: null, done: null }, act, ...over,
});
const rowsOf = (d: PaneDetail) => (d.middle as ReactElement<{ rows: Array<{ id: string; name: string; why?: string }> }>).props.rows;
const labels = (d: PaneDetail): string[] => (d.more && 'lead' in d.more ? d.more.links?.map((x) => x.label) : undefined) ?? [];

it('주소 — 이름이 없으면 「언어와 테마」, 옛 칸 이름은 새 줄, 모르는 이름은 「연결」이다', () => {
  expect(['', '#disk', '#storage', '#language', '#lang', '#screen', '#hooks', '#version', '#reinstall', '#nope'].map(rowOfHash)).toEqual(['look', 'disk', 'disk', 'look', 'look', 'look', 'link', 'link', 'link', 'link']);
});

it('첫 줄에 지금 언어와 테마가 보인다. 고를 테마가 없으면 언어만 보인다', () => {
  expect(words()('look').why).toBe('한국어 · ui:themes.stone');
  expect(words({ theme: null })('look').why).toBe('한국어');
});

describe('연결', () => {
  it('고칠 것이 없으면 마지막 기록을 말하고 단추가 없다', () => {
    const { why, detail } = words()('link');
    expect([why, detail!.head, detail!.todo, detail!.action]).toEqual([`${K}.link.why`, `${K}.link.head`, `${K}.link.last 3분 전`, undefined]);
  });
  it('지금 읽지 못해 지난 값이면 「잘 들어온다」고 하지 않고, 마지막 기록과 다시 읽는 단추는 남긴다', () => {
    const { why, detail } = words({ old: { status: 1, storage: null } })('link');
    expect([why, detail!.head, detail!.todo, detail!.note]).toEqual(['ui:now.down.head', 'ui:now.down.head', `${K}.link.last 3분 전`, `${K}.stale 3분 전`]);
    expect(detail!.links).toHaveLength(1);
  });
  it('다시 확인한 뒤 달라진 것이 없으면 그 단추 곁에 확인한 때를 적는다', () => {
    const more = (over: Partial<SettingsWordsInput>) => words(over)('link').detail!.more as { note?: string };
    expect([more({}).note, more({ checked: 1 }).note]).toEqual([undefined, `${K}.link.checked 10:00`]);
    const broken = words({ checked: 1, status: at('config', 'warn', 'parse-error', OK) })('link').detail!;
    expect([broken.action!.label, broken.note]).toEqual(['ui:settings-view.sheet.action.recheck', `${K}.link.checked 10:00`]);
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
  it('사용량을 세지 못한 대화가 하나일 때의 글을 고를 수 있게 수를 count 로 준다', () => {
    const t = vi.fn((key: string) => key);
    words({ t, status: at('proxy', 'warn', 'bypassed', OK, { bypassedSessions: 1 }) })('link');
    expect(t).toHaveBeenCalledWith(`${K}.link.usage-missed`, expect.objectContaining({ count: 1, bypassedSessions: 1 }));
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
  it('버전 번호를 모르면 빈칸을 남기지 않는다', () => {
    const unused = at('proxy', 'ok', 'receiving', OK, { lastRequestAt: null });
    const { note, more } = words({ status: at('version', 'warn', 'update-available', unused, { updateVersion: null, runningVersion: null, lastCheckedAt: null }) })('link').detail!;
    expect([note, (more as { lead: string }).lead]).toEqual([`${K}.link.newer-unnamed`, '']);
  });
  it('새 버전을 확인한 때와 마지막 사용량 기록이 「자세히」에 있다', () => {
    const more = words({ status: at('version', 'ok', 'up-to-date', at('proxy', 'ok', 'receiving', OK, { lastRequestAt: 5 }), { runningVersion: '9.9.9', lastCheckedAt: 4 }) })('link').detail!.more as { lead: string };
    expect(more.lead).toBe(`${K}.link.version 9.9.9 ${K}.link.version-checked 3분 전 ${K}.link.usage-last 3분 전`);
  });
  it('다시 읽지 못하면 언제 읽은 값인지 말하고 다시 읽게 한다', () => {
    const { note, links } = words({ old: { status: 1, storage: null } })('link').detail!;
    expect(note).toBe(`${K}.stale 3분 전`);
    links![0].run();
    expect(act.retryStatus).toHaveBeenCalled();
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
  const storage = (over: Partial<StorageUsage>, more: Partial<SettingsWordsInput> = {}) => words({ cleanup: { storage: { ...USAGE, ...over }, failed: false, job: null, done: null }, ...more })('disk').detail!;
  it('넉넉하면 정리하기는 「자세히」에 있다', () => {
    const d = storage({});
    expect([d.head, d.todo, d.action]).toEqual([`${K}.disk.head`, `${K}.disk.keep 30`, undefined]);
    expect(labels(d)).toEqual([`${K}.disk.clean`]);
  });
  it('쓰는 크기를 항목 다섯으로 나누고 하루 증가와 남은 디스크를 보인다', () => {
    const rows = rowsOf(storage({ total_bytes: 15, items: { db: 1, wal: 2, graph: 3, archive: 4, logs: 5 } }));
    expect(rows.map((r) => r.id)).toEqual(['used', 'db', 'wal', 'graph', 'archive', 'logs', 'daily-growth', 'disk-free']);
    expect(rows.slice(0, 6).map((r) => parseInt(r.why!, 10))).toEqual([15, 1, 2, 3, 4, 5]);
  });
  it('정리한 적이 없으면 없다고 하고, 있으면 지운 것을 말한다', () => {
    const lead = (d: PaneDetail): string => (d.more as { lead: string }).lead;
    expect(lead(storage({}))).toContain(`${K}.disk.cleaned-older 30,2`);
    expect(lead(storage({ last_cleanup: null }))).toContain(`${K}.disk.not-cleaned`);
  });
  it('읽지 못했으면 그렇다고 하고, 지난 값이 있으면 언제 값인지 말한다', () => {
    const none = words({ cleanup: { storage: null, failed: true, job: null, done: null } })('disk').detail!;
    expect([none.middle, none.note, none.links!.length]).toEqual([undefined, 'ui:settings-view.sheet.storage.failed', 1]);
    expect(storage({}, { old: { status: null, storage: 1 } }).note).toBe(`${K}.stale 3분 전`);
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
    const d = words({ cleanup: { storage: USAGE, failed: false, job: { id: 1, state: 'running', step: 2 } as never, done: null } })('disk').detail!;
    expect([d.action, d.note, labels(d)]).toEqual([undefined, `${K}.disk.running 2`, []]);
  });
});

it('단축키 — 앱이면 작은 창을 부르는 줄이 맨 앞에 서고, 켜져 있을 때만 끈다', () => {
  const change = { label: '바꾸기', run: vi.fn() };
  const turnOff = vi.fn();
  const keys = (on: boolean) => words({ summon: { name: '작은 창', why: '지금 할 말', value: on ? '⌥⌘S' : '꺼짐', on, change, turnOff } })('keys').detail!;
  expect(rowsOf(words()('keys').detail!).some((r) => r.id === 'summon')).toBe(false);
  expect(words()('keys').detail!.action).toBeUndefined();
  expect(rowsOf(keys(true))[0]).toMatchObject({ name: '작은 창', why: '⌥⌘S', run: change.run });
  expect(keys(true)).toMatchObject({ todo: '지금 할 말', action: change, links: [{ label: `${K}.keys.turn-off`, run: turnOff }] });
  expect(keys(false).links).toBeUndefined();
});

it('단축키 — ⌘ 과 숫자는 앱에서만 말한다. 용어 풀이는 브라우저에서도 누를 수 있다', () => {
  const inApp = words()('keys').detail!;
  expect(inApp).toMatchObject({ links: undefined, more: { lead: `${K}.keys.lead`, links: [{ label: `${K}.keys.terms`, run: act.terms }] } });
  const inBrowser = words({ app: false })('keys').detail!;
  expect(inBrowser).toMatchObject({ more: undefined, links: [{ label: `${K}.keys.terms`, run: act.terms }] });
});

it('알림 — 모두 켜짐, 일부, 모두 꺼짐을 가르고 통째로 바꾼다', () => {
  const bell = (muted: string[]) => words({ alerts: { alerts: [], muted: muted as never } })('bell');
  const all = ['context', 'failures', 'limit', 'silence', 'usage', 'waiting'];
  expect([bell([]).why, bell(['usage']).why, bell(all).why]).toEqual([`${K}.on`, `${K}.bell.why-some`, `${K}.off`]);
  bell(['usage']).detail!.action!.run();
  expect([...vi.mocked(act.mute).mock.lastCall![0]].sort()).toEqual(all);
  bell(all).detail!.action!.run();
  expect(act.mute).toHaveBeenLastCalledWith([]);
});

it('문제 알리기 — 다 읽기 전에는 누르지 못한다', () => {
  expect(words({ share: null })('help').detail!.action!.disabled).toBe(true);
});

it('문제 알리기 — 수집이 스스로 본 것을 줄로 보인다. 자동 정리는 저장 공간이 말한다', () => {
  const diagnostics = [{ id: 'api-errors', level: 'ok', reason: 'none', detail: {} }, { id: 'cleanup', level: 'ok', reason: 'ok', detail: {} }] as unknown as StatusPayload['diagnostics'];
  const ids = rowsOf(words({ status: { ...OK, diagnostics } })('help').detail!).map((r) => r.id);
  expect(ids).toContain('api-errors');
  expect(ids).not.toContain('cleanup');
});

it('보낼 글 — 가리는 동안에는 오류의 원문도 가린다', () => {
  const status: StatusPayload = { ...OK, diagnostics: [{ id: 'cleanup', level: 'warn', reason: 'failed', detail: { error: '가나다상사 "장부" 잠김' } }] };
  const src = { status, diag: null, proxy: null, sqlite: null, logs: null, ladybug: { installed: false, error: '가나다상사 없음' } } as unknown as Parameters<typeof shareText>[0];
  expect(shareText(src, 0, 'UA')).toContain('장부');
  const text = shareText(src, 0, 'UA', () => '가림');
  expect(text).not.toMatch(/가나다|장부/);
  expect(text).toContain('"error":"가림"');
  expect(text).toContain('missing — 가림');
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
