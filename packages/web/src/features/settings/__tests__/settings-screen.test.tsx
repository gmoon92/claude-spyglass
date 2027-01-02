/**
 * settings-screen.test.tsx — 「설정」 화면
 *
 * 주소가 여는 줄, 고치기가 미리보기와 지문을 거치는지, 되돌리기를 한 번 더 묻는지, 알림·가리기·언어가 눌리는지 본다.
 * 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18next from 'i18next';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DEV_PANELS, usePanelsStore } from '../../../components/panels/panels-store';
import { readPrivacyMask, setPrivacyMask } from '../../../lib/privacy-mask';
import { useViewStore } from '../../../stores/view-store';
import { SettingsScreen } from '../SettingsScreen';
import { STATUS_EXAMPLE, withItem } from './status-fixture';

const K = 'ui:settings-pane';
const S = 'ui:settings-view.sheet';
const BROKEN = withItem('hooks', { level: 'error', reason: 'not-registered' });
const PREVIEW = {
  profile: 'full', diff: { applied: ['Stop'], modified: [], preserved: [], spyglassDir: 'unchanged', spyglassDirAfter: '/s' },
  changes: [{ event: 'Stop', kind: 'added', removed: [], added: ['x'], foreignRemoved: [] }], noop: false, unreadable: false, fingerprint: 'fp1',
};
const tool = { available: true, version: '1.0', raw: null, installHint: '' };
const DIAG = {
  versions: { bun: tool, claude: tool, git: tool, curl: tool, jq: tool },
  hooks: { path: '/h/.claude/settings.json', exists: true, parsed: true, spyglassDir: '/s', events: [], registeredCount: 1, expectedCount: 1, missingProfileEvents: [] },
  graph: { circuit: { state: 'CLOSED', consecutiveFailures: 0, fallbackRate: 0 }, sync: { running: true, cursor: 1 }, cacheDir: '/g', cacheSizeBytes: 1 },
  server: { port: 1, pid: 1, uptimeSec: 1, spyglassHome: '/h', logsDir: '/l', cwd: '/c' }, retention: { days: 30 },
};

let container: HTMLDivElement;
let root: Root;
let here = '';
let sent: string[];
let muted: string[];
/** 주소의 앞부분 → 답. 긴 것이 먼저다. 없으면 실패한 답이다. */
let answers: Record<string, (body: Record<string, unknown>) => unknown>;
const q = <E extends HTMLElement>(s: string): E | null => document.querySelector<E>(s);
const head = (): string | undefined => q('.pane-detail h1')?.textContent ?? undefined;
const settle = (ms = 10): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const click = async (s: string, text?: string): Promise<void> => {
  await act(async () => {
    const all = [...document.querySelectorAll<HTMLElement>(s)];
    (text ? all.find((e) => e.textContent!.startsWith(text)) : all[0])!.click();
  });
  await settle();
};
function Spy(): null { const l = useLocation(); here = l.pathname + l.hash; return null; }
const open = async (path: string): Promise<void> => {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Spy /><SettingsScreen /></MemoryRouter>));
  await settle();
};

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  sent = [];
  muted = [];
  answers = {
    '/api/status': () => BROKEN,
    '/api/settings/hooks/preview': () => PREVIEW,
    '/api/settings/hooks/apply': () => ({ diff: PREVIEW.diff, backupPath: '/b', verify: 'ok' }),
    '/api/settings/hooks/undo': () => ({ undo: { backupPath: '/b', createdAt: 1 } }),
    '/api/settings/hooks/restore': () => ({}),
    '/api/alerts/mute': ({ kind, muted: on }) => { muted = on ? [...muted, String(kind)] : muted.filter((k) => k !== kind); return { alerts: [], muted }; },
    '/api/alerts': () => ({ alerts: [], muted }),
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${input} ${String(init?.body ?? '')}`.trim());
    const key = Object.keys(answers).sort((a, b) => b.length - a.length).find((k) => input.startsWith(k));
    return key ? new Response(JSON.stringify({ success: true, data: answers[key](init?.body ? JSON.parse(String(init.body)) : {}) })) : new Response('{}', { status: 500 });
  }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(() => Promise.resolve()) } });
  useViewStore.setState({ views: new Map() });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); setPrivacyMask(false); vi.unstubAllGlobals(); });

it('주소의 줄이 열리고, 줄을 고르면 주소가 바뀐다. 옛 이름도 연다', async () => {
  await open('/settings#storage');
  expect(q('.pane-row[aria-current]')?.textContent).toContain(`${K}.disk.name`);
  await click('.pane-row', `${K}.keys.name`);
  expect([here, head()]).toEqual(['/settings#keys', `${K}.keys.head`]);
});

it('고치기는 바뀌는 것을 먼저 보이고, 그때 받은 지문을 보낸다', async () => {
  answers['/api/settings/diag'] = () => DIAG;
  await open('/settings#link');
  expect(head()).toBe(`${K}.link.not-registered`);
  await click('.pane-btn', `${S}.action.fix`);
  expect(q('[data-install-preview]')).not.toBeNull();
  expect(sent.some((x) => x.includes('hooks/apply'))).toBe(false);
  await click('[data-preview-apply]');
  expect(sent.find((x) => x.includes('hooks/apply'))).toContain('"fingerprint":"fp1"');
  expect(q('[data-install-preview]')).toBeNull();
  expect(q('.pane-note')?.textContent).toBe(`${S}.result.hooks-ok`);
});

it('적용하지 못하면 창을 닫지 않고 까닭을 보인다', async () => {
  delete answers['/api/settings/hooks/apply'];
  await open('/settings#link');
  await click('.pane-btn');
  await click('[data-preview-apply]');
  expect(q('[data-preview-error]')?.textContent).toContain(`${S}.result.failed`);
});

it('되돌리기는 한 번 더 묻고, 취소하면 아무것도 보내지 않는다', async () => {
  await open('/settings#link');
  const ask = async (): Promise<void> => {
    if (!q('.pane-more')) await click('.pane-acts .pane-quiet', 'ui:pane.more');
    await click('.pane-more .pane-quiet', `${S}.undo.button`);
  };
  await ask();
  expect(head()).toBe(`${S}.undo.button`);
  await click('.pane-acts .pane-quiet', `${S}.preview.cancel`);
  expect([head(), sent.some((x) => x.includes('hooks/restore'))]).toEqual([`${K}.link.not-registered`, false]);
  await ask();
  await click('.pane-btn', `${S}.undo.apply`);
  expect(sent.find((x) => x.includes('hooks/restore'))).toContain('"backupPath":"/b"');
  expect(q('.pane-note')?.textContent).toBe(`${S}.result.undo-ok`);
});

it('알림 — 하나만 끄고, 모두 끄고, 되돌린다', async () => {
  await open('/settings#bell');
  await click('.pane-line', 'ui:alerts.kind.usage');
  expect(muted).toEqual(['usage']);
  await click('.pane-btn', `${K}.bell.turn-off`);
  expect([...muted].sort()).toEqual(['context', 'failures', 'limit', 'silence', 'usage', 'waiting']);
  expect(head()).toBe(`${K}.bell.head-off`);
  await click('.pane-toast button');
  expect(muted).toEqual(['usage']);
});

it('알림 — 되돌리기가 실패하면 알린다', async () => {
  await open('/settings#bell');
  await click('.pane-btn', `${K}.bell.turn-off`);
  delete answers['/api/alerts/mute'];
  const list = answers['/api/alerts'];
  answers['/api/alerts'] = (body) => { if (body.kind) throw new Error('꺼짐'); return list(body); };
  await click('.pane-toast button');
  await settle();
  expect(q('.pane-toast')?.textContent).toBe(`${K}.bell.failed`);
  expect(head()).toBe(`${K}.bell.head-off`);
});

it('이름 없는 주소는 「언어와 테마」를 열고, 어느 말로 떠 있어도 언어의 이름은 제 말로 보인다', async () => {
  await open('/settings');
  expect(q('.pane-row[aria-current]')?.textContent).toContain(`${K}.look.name`);
  expect([...document.querySelectorAll('[data-pick-lang]')].map((e) => e.textContent)).toEqual(['한국어', 'English', '日本語', '中文']);
  expect(q('.pane-row[aria-current] svg')).not.toBeNull();
  expect(q('.pane-detail h1')).toBeNull();
  expect(q('.pane-detail')?.getAttribute('aria-label')).toBe(`${K}.look.name`);
});

it('밝기는 앱에서만 고른다. 지금 것이 눌려 있고, 누르면 앱에 전한다', async () => {
  await open('/settings');
  expect(q('[data-pick-mode]')).toBeNull();
  const set = vi.fn((mode: string) => Promise.resolve(mode));
  vi.stubGlobal('electronAPI', { brightness: { getState: () => Promise.resolve('system'), set } });
  await act(async () => root.render(null));
  await open('/settings');
  const on = (): string | undefined => q('[data-pick-mode][aria-pressed=true]')?.dataset.pickMode;
  expect(on()).toBe('system');
  await click('[data-pick-mode=dark]');
  expect([set.mock.calls, on()]).toEqual([[['dark']], 'dark']);
});

it('가리기와 언어가 그 자리에서 바뀐다', async () => {
  await open('/settings#mask');
  await click('.pane-btn', `${K}.mask.turn-on`);
  expect([readPrivacyMask(), q('.pane-btn')?.textContent]).toEqual([true, `${K}.mask.turn-off`]);
  const before = i18next.language;
  await click('.pane-row', `${K}.look.name`);
  await click('[data-pick-lang]', 'English');
  expect([i18next.language, q('[data-pick-lang][aria-pressed=true]')?.textContent]).toEqual(['en', 'English']);
  await act(async () => { await i18next.changeLanguage(before); });
});

it('개발자 패널이 한 번에 켜지고 꺼진다', async () => {
  await open('/settings#dev');
  await click('.pane-btn', `${K}.dev.turn-on`);
  expect(usePanelsStore.getState().on).toMatchObject({ talk: expect.arrayContaining([...DEV_PANELS.talk!]), docs: expect.arrayContaining([...DEV_PANELS.docs!]) });
  await click('.pane-btn', `${K}.dev.turn-off`);
  expect([usePanelsStore.getState().on, q('.pane-btn')?.textContent]).toEqual([{}, `${K}.dev.turn-on`]);
});

it('상태를 읽지 못하면 그렇다고 말하고 다시 읽는다', async () => {
  const good = answers['/api/status'];
  delete answers['/api/status'];
  await open('/settings#link');
  expect(head()).toBe(`${K}.down`);
  answers['/api/status'] = good;
  await click('.pane-btn');
  expect(head()).toBe(`${K}.link.not-registered`);
});

it('다시 확인한 뒤 달라진 것이 없으면 확인한 때가 그 단추 곁에 서고, 달라졌으면 서지 않는다', async () => {
  const recheck = (): Promise<void> => click('.pane-more .pane-quiet', `${S}.action.recheck`);
  const near = (): string | null | undefined => q('.pane-more .pane-acts .pane-near')?.textContent;
  await open('/settings#link');
  await click('.pane-acts .pane-quiet', 'ui:pane.more');
  expect(near()).toBeUndefined();
  await recheck();
  expect(near()).toBe(`${K}.link.checked`);
  answers['/api/status'] = () => withItem('hooks', { level: 'error', reason: 'script-missing' });
  await recheck();
  expect([head(), near()]).toEqual([`${K}.link.script-missing`, undefined]);
});
