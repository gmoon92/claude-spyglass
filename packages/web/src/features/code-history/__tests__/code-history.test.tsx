/** code-history.test.tsx — 찾기에 코드 한 줄을 넣었을 때와 파일의 이력. 값은 모두 지어냈고 문구는 열쇠로 온다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { CodeChange, CodeFileResponse, CodeHit, CodeLineResponse, FindRow } from '@spyglass/types';
import { REREAD_MS } from '../../../components/panels/hook-tools/Filling';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useFrameStore } from '../../../components/frame/frame-store';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { addPlainTheme } from '../../../test-support/plain-theme';
import { folders } from '../../../themes/folders';
import { useThemeStore } from '../../../themes/theme-store';
import { TalksScreen } from '../../talks/TalksScreen';
import { codePath } from '../code-words';

const NOW = Date.now();
const LINE = 'const total = sum(items);';
const FILE = '/made/up/cart.ts';
const hit = (id: string, over: Partial<CodeHit> = {}): CodeHit => ({
  id, kind: 'edit', at: NOW, sessionId: `s-${id}`, turnId: 't1', name: `이름 ${id}`, project: 'shop', projectAliasNo: 1, path: FILE, made: false, failed: false, did: null, ...over,
});
const command = (id: string, over: Partial<CodeHit> = {}): CodeHit => hit(id, { kind: 'command', path: null, did: '합계를 바꾼다', ...over });

let root: Root;
let host: HTMLElement;
let here = '';
let go: (path: string) => void;
let line: CodeLineResponse;
let change: CodeChange;
let file: CodeFileResponse | null;
/** 파일의 이력을 읽지 못하게 한다. */
let down: boolean;
let said: FindRow[];
let asked: string[];
let within: string | null;

const all = (s: string): string[] => [...host.querySelectorAll(s)].map((e) => e.textContent!);
const text = (s: string): string | undefined => host.querySelector(s)?.textContent ?? undefined;
const settle = (ms = 20): Promise<void> => act(async () => { await (vi.isFakeTimers() ? vi.advanceTimersByTimeAsync(ms) : new Promise((r) => setTimeout(r, ms))); });
/** 다시 읽을 때까지 기다리지 않고 시간을 보낸다. */
const skipTime = (): void => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }); };
const click = async (label: string): Promise<void> => {
  await act(async () => [...host.querySelectorAll<HTMLElement>('button')].find((e) => e.textContent?.includes(label))!.click());
  await settle();
};
const Where = (): null => { go = useNavigate(); const l = useLocation(); here = l.pathname + l.search; return null; };
const open = async (path: string): Promise<void> => {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Where /><TalksScreen /></MemoryRouter>));
  await settle();
};
const move = async (path: string): Promise<void> => { await act(async () => go(path)); await settle(); };
const find = (q: string, more: Record<string, string> = {}): string => `/find?${new URLSearchParams({ q, ...more })}`;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  asked = [];
  said = [];
  down = false;
  line = { from: NOW, filling: false, short: false, edits: [hit('1')], commands: [], total: { edits: 1, commands: 0 } };
  change = { ask: '합계를 고쳐', askBy: 'me', said: { before: '할인을 봅니다', after: null }, diff: [{ mark: '-', text: 'old', hit: false }, { mark: '+', text: LINE, hit: true }], cut: false, model: 'claude-opus-4-1', weight: 100, ms: 2000 };
  file = { path: FILE, state: 'here', lines: [{ text: LINE, hit: 0 }, { text: '}', hit: null }, { text: 'export const discount = 1;', hit: null }], hits: [hit('1')], edits: [hit('1'), hit('2')], from: NOW, filling: false };
  const ok = (data: unknown, status = 200): Response => new Response(JSON.stringify({ success: status === 200, data }), { status });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input, 'http://x');
    asked.push(url.pathname);
    if (url.pathname === '/api/code/line') within = url.searchParams.get('project');
    switch (url.pathname) {
      case '/api/talks': return ok({ asOf: NOW, filling: false, rows: [], next: null });
      case '/api/find': return ok({ from: NOW, filling: false, project: null, next: null, days: [], kinds: { mine: said.length, answer: 0, decision: 0, file: 0 }, rows: said });
      case '/api/code/line': return ok(line);
      case '/api/code/change': return ok(change);
      case '/api/code/file': return down ? ok(null, 500) : file ? ok(file) : ok(null, 404);
      case '/api/code/commit': return ok({ commit: null });
      default: return new Promise<Response>(() => {});
    }
  }));
  useViewStore.setState({ views: new Map() });
  useSSEStore.setState({ ...initialSSEState });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); act(() => setPrivacyMask(false)); });

it('추가한 요청과 그 줄이 든 명령을 따로 묶고, 고른 것의 요청과 바뀐 줄을 보인다', async () => {
  line = { ...line, commands: [command('2', { failed: true })], total: { edits: 1, commands: 1 } };
  await open(find(LINE));
  expect(all('.code-group')).toEqual(['ui:code.wrote 1', 'ui:code.in-command 1']);
  expect(all('.code-found b')).toEqual(['cart.ts', '합계를 바꾼다']);
  expect(all('.code-found em')).toEqual(['ui:help.glossary.stuck.term · ']);
  expect([text('.code-ask'), all('.code-diff [data-mark]')]).toEqual(['합계를 고쳐', ['-old\n', `+${LINE}\n`]]);
  expect(host.querySelector('.code-change')!.textContent).toContain('ui:talks.found.kind.mine');
  await click('합계를 바꾼다');
  expect(new URLSearchParams(here.split('?')[1]).get('row')).toBe('2');
});

it('저절로 시작된 요청은 내 요청이라고 하지 않는다', async () => {
  change = { ...change, askBy: 'auto' };
  await open(find(LINE));
  const words = host.querySelector('.code-change')!.textContent!;
  expect(words).toContain('ui:code.auto');
  expect(words).toContain('ui:code.auto-before');
  expect(words).not.toContain('ui:talks.found.kind.mine');
});

it('다 모으기 전에는 없다고 하지 않는다', async () => {
  line = { ...line, filling: true, edits: [], total: { edits: 0, commands: 0 } };
  await open(find(LINE));
  expect([text('.code-note'), host.textContent!.includes('ui:code.none')]).toEqual(['ui:code.partial', false]);
});

it('다 찾고도 없으면 없다고 하고 까닭을 적는다', async () => {
  line = { ...line, edits: [], total: { edits: 0, commands: 0 } };
  await open(find(LINE));
  expect(text('.talks-none b')).toBe('ui:code.none');
  expect(text('.talks-none')).toContain('ui:code.none-why');
});

it('말로 찾은 것이 있으면 그것이 먼저고, 코드는 단추로 본다. 짧은 말은 코드로 찾지 않는다', async () => {
  const words = '장바구니 합계가 틀려서 고쳤다';
  said = [{ kind: 'mine', id: 'mine:1', at: NOW, sessionId: 's', turnId: 't', name: null, project: 'shop', projectAliasNo: 1, text: words, cut: false, mark: [0, 4], path: null }];
  await open(find(words));
  expect([all('.talks-found > span'), all('.code-found')]).toEqual([[words], []]);
  await click('ui:code.kind');
  expect(all('.code-found b')).toEqual(['cart.ts']);
  asked = [];
  await move(find('합계'));
  expect(asked).not.toContain('/api/code/line');
});

it('너무 짧은 코드는 말로 찾은 것 위에 더 긴 줄을 달라고 한다. 짧은 말에는 하지 않는다', async () => {
  said = [{ kind: 'mine', id: 'mine:1', at: NOW, sessionId: 's', turnId: 't', name: null, project: 'shop', projectAliasNo: 1, text: '괄호 } 를 지워', cut: false, mark: [3, 4], path: null }];
  line = { ...line, short: true, edits: [], total: { edits: 0, commands: 0 } };
  await open(find('}'));
  expect([text('.code-note'), all('.talks-found').length]).toEqual(['ui:code.short', 1]);
  expect(host.querySelector('.code-note')!.compareDocumentPosition(host.querySelector('.talks-found')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await move(find('합계'));
  expect(text('.code-note')).toBeUndefined();
});

it('파일의 이력은 말한 줄을 고르고, 기록이 없는 줄은 없다고 한다', async () => {
  await open(codePath(FILE, { line: `  ${LINE}` }));
  expect([text('h1'), text('.code-lines [aria-current] code'), text('.code-ask')]).toEqual(['cart.ts', LINE, '합계를 고쳐']);
  expect(text('.code-key')).toContain('ui:code.no-request');
  await click('export const discount');
  expect(text('.code-change h2')).toBe('ui:code.none');
  await click('}');
  expect(text('.code-change h2')).toBe('ui:code.short');
});

it('볼 수 없는 파일은 고친 기록만, 기록이 없는 파일은 없다고 보인다', async () => {
  file = { ...file!, state: 'gone', lines: [], hits: [] };
  await open(codePath(FILE));
  expect(all('.code-edits button span')).toEqual(['이름 1', '이름 2']);
  file = null;
  await move(codePath('/made/up/other.ts'));
  expect(text('.talks-none b')).toBe('ui:code.no-lines');
});

it('이름을 가리는 동안에는 파일의 이력을 읽지 않는다', async () => {
  act(() => setPrivacyMask(true));
  await open(codePath(FILE));
  expect([text('.talks-masked'), asked.includes('/api/code/file')]).toEqual(['ui:talks.masked', false]);
});

it('창 머리에서 고른 프로젝트에서만 찾는다', async () => {
  useFrameStore.setState({ project: 'shop' });
  await open(find(LINE));
  useFrameStore.setState({ project: null });
  expect(within).toBe('shop');
});

it('다 보이지 못하면 몇이 더 있는지 적는다', async () => {
  line = { ...line, total: { edits: 71, commands: 0 } };
  await open(find(LINE));
  expect(text('.code-note')).toBe('ui:docs-detail.near-more');
});

it('아직 모으는 중인 파일은 기록이 없다고 하지 않는다', async () => {
  file = { ...file!, lines: [], hits: [], edits: [], filling: true };
  await open(codePath(FILE));
  expect([text('.talks-none b'), text('.code-edits')]).toEqual(['ui:talks.filling', undefined]);
});

it('모으는 동안에는 수 대신 모으는 중이라고 하고 내보낼 수 없다. 다 모이면 누르지 않아도 바뀐다', async () => {
  skipTime();
  file = { ...file!, filling: true };
  await open(codePath(FILE));
  const seen = (): unknown[] => [text('.code-board header p'), all('.code-key > span').at(-1), [...host.querySelectorAll<HTMLButtonElement>('.code-acts button')].find((b) => b.textContent === 'ui:dev.export')?.disabled];
  expect(seen()).toEqual(['ui:code.filling', 'ui:talks.filling', true]);
  expect(text('.code-lines [aria-current] code')).toBe(LINE);
  // 다시 읽다 한 번 실패해도 멈추지 않는다.
  down = true;
  await settle(REREAD_MS);
  expect(seen()).toEqual(['ui:code.filling', 'ui:talks.filling', true]);
  down = false;
  file = { ...file, filling: false };
  await settle(REREAD_MS);
  expect(seen()).toEqual(['ui:code.title · ui:code.span', 'ui:code.no-request', false]);
});

it('모으는 동안에는 10초에 한 번만 묻고, 다 모이면 묻지 않는다', async () => {
  skipTime();
  const times = (): number => asked.filter((path) => path === '/api/code/file').length;
  file = { ...file!, filling: true };
  await open(codePath(FILE));
  expect(times()).toBe(1);
  for (const n of [2, 3, 4]) {
    await settle(REREAD_MS);
    expect(times()).toBe(n);
  }
  file = { ...file, filling: false };
  await settle(REREAD_MS);
  expect(times()).toBe(5);
  for (let i = 0; i < 3; i++) await settle(REREAD_MS);
  expect(times()).toBe(5);
});

it.each([
  [true, ['ui:talks.filling', 'ui:talks.filling', 'ui:talks.filling']],
  [false, ['ui:again.cell-said', 'ui:again.cell-said', 'ui:again.cell-unknown']],
])('날마다의 그림에 올리면 모으는 동안에는 수를 말하지 않고, 기록이 없던 날을 0 이라고 하지 않는다: 모으는 중 %s', async (filling, words) => {
  // 처음 읽는 데 걸리는 시간을 기다리지 않게 미리 읽어 둔다.
  await Promise.all([import('../../../test-support/plain-theme/pictures.js'), import('../../../test-support/plain-theme/tokens.css')]);
  const product = { ...folders };
  for (const key of ['pictures', 'tokens'] as const) folders[key] = {};
  addPlainTheme('plain');
  useThemeStore.setState({ chosen: null, shown: null }); // 앞의 시험이 세운 테마가 남아 있다
  localStorage.setItem('spyglass:theme', 'plain');
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(440);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
  try {
    file = { ...file!, filling, from: NOW - 2 * 86_400_000 };
    await open(codePath(FILE));
    expect(host.querySelector('.code-days .picture-stage > div')).not.toBeNull();
    // 요청이 있는 오늘, 기록은 있지만 요청이 없는 어제, 기록을 시작하기 전의 날
    for (const [i, key] of ['End', 'ArrowLeft', 'Home'].entries()) {
      await act(async () => { host.querySelector('.code-days .picture')!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
      expect(host.querySelector('.code-days .picture-note')!.lastChild!.textContent).toBe(words[i]);
    }
  } finally {
    Object.assign(folders, product);
    useThemeStore.setState({ chosen: null, shown: null });
    localStorage.clear();
  }
});

it.each([['gone', 'ui:made.gone'], ['unseen', 'ui:code.unseen'], ['large', 'ui:code.large']] as const)('파일을 보일 수 없으면 까닭을 적는다: %s', async (state, why) => {
  file = { ...file!, state, lines: [], hits: [] };
  await open(codePath(FILE));
  expect(text('.code-edits > p')).toBe(why);
});
