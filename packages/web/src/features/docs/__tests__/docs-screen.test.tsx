/**
 * docs-screen.test.tsx — 「문서」 화면
 *
 * 주소가 여는 줄, 다 읽기 전에 「없음」이라고 하지 않는지, 뺀 부탁이 숨고 되돌아오는지 본다. 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { useViewStore } from '../../../stores/view-store';
import { DocsScreen } from '../DocsScreen';

const NOW = Date.now();
const DAY = 24 * 60 * 60_000;
type Obj = Record<string, unknown>;
const doc = (id: number, name: string, over: Obj = {}): Obj => ({
  id, name, kind: 'skill', real_path: `/w/${name}.md`, has_description: true, calls: 0, content_variants: 1, last_called_at: null,
  locations: [{ id, file_path: `/w/${name}.md` }], first_seen_at: NOW - 90 * DAY, ...over,
});
const HEALTH = {
  range: { from: 0, to: NOW }, rule_summary: {}, summary: {}, copy_only_docs: [{ kind: 'skill', name: 'copied' }],
  rules: [{ doc: 'push', kind: 'skill', signatures: ['git push'], source_file: '/w/CLAUDE.md', sentence: 'push 는 스킬로만', repo_root: null }],
  rule_hits: [{ doc: 'push', kind: 'skill', signatures: ['git push'], called_turns: 15, manual_turns: 9, evidence: [{ session_id: 's1', turn_id: 't1', at: 1 }] }],
  docs: [doc(1, 'push', { calls: 15 }), doc(2, 'old'), doc(3, 'used', { calls: 41 }), doc(4, 'some', { calls: 2 }), doc(5, 'new', { first_seen_at: NOW - DAY })],
};
const ask = (text: string, at: number): Obj => ({ at, sessionId: 's1', turnId: 't1', text, called: false });
const REPEATS = { asOf: NOW, filling: false, rows: [{ key: 'k1', count: 2, days: 2, missed: 0, doc: null, asks: [ask('줄여 줘', 20), ask('요약해 줘', 10)] }, { key: 'k2', count: 1, days: 2, missed: 0, doc: null, asks: [ask('고쳐 줘', 5)] }] };

let container: HTMLDivElement;
let root: Root;
let here = '';
let go: (path: string) => void;
let sent: string[];
/** 주소의 앞부분 → 답. 없으면 끝나지 않는다. */
let answers: Record<string, () => unknown>;
const q = <E extends HTMLElement>(s: string): E | null => document.querySelector<E>(s);
const names = (): string[] => [...document.querySelectorAll('.pane-row b')].map((e) => e.textContent!);
const head = (): string | undefined => q('.pane-detail h1')?.textContent ?? undefined;
const settle = (ms = 10): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const click = (s: string, text?: string): Promise<void> => act(async () => {
  const all = [...document.querySelectorAll<HTMLElement>(s)];
  (text ? all.find((e) => e.textContent === text) : all[0])!.click();
});
function Spy(): null { const l = useLocation(); here = l.pathname + l.search; go = useNavigate(); return null; }
const open = async (path: string): Promise<void> => {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Spy /><DocsScreen /></MemoryRouter>));
  await settle();
};
const visit = async (path: string): Promise<void> => { await act(async () => go(path)); await settle(); };

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  sent = [];
  answers = { '/api/docs-health?': () => HEALTH, '/api/repeats': () => REPEATS, '/api/now/away': () => ({}), '/api/docs-health/docs/999/name': () => null };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${input} ${String(init?.body ?? '')}`.trim());
    const key = Object.keys(answers).find((k) => input.startsWith(k));
    if (!key) return new Promise<Response>(() => {});
    const data = await answers[key]();
    return data === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ success: true, data }));
  }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(() => Promise.resolve()) } });
  useViewStore.setState({ views: new Map() });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it('고칠 것 — 규칙이 먼저, 되풀이한 부탁이 그 아래다. 지나친 자리의 기록으로 간다', async () => {
  await open('/docs');
  expect(names()).toEqual(['ui:docs-view.rule.name', '줄여 줘', '고쳐 줘']);
  expect(head()).toBe('ui:docs-view.rule.often.head');
  await click('.pane-acts .pane-quiet', 'ui:pane.more');
  await click('.pane-more .pane-quiet');
  expect(here).toContain('/sessions/s1');
});

it('부탁이 먼저 와도 규칙을 기다린다', async () => {
  let give = (): void => undefined;
  answers['/api/docs-health?'] = () => new Promise((r) => { give = () => r(HEALTH); });
  await open('/docs');
  expect(sent.some((x) => x.includes('/api/repeats'))).toBe(true);
  expect([names(), head()]).toEqual([[], undefined]);
  await act(async () => give());
  await settle();
  expect(names()[0]).toBe('ui:docs-view.rule.name');
});

it('지난 기록을 담는 동안에는 「없음」이라고 하지 않는다', async () => {
  answers['/api/docs-health?'] = () => ({ ...HEALTH, rule_hits: [] });
  answers['/api/repeats'] = () => ({ ...REPEATS, filling: true, rows: [] });
  await open('/docs');
  expect([names(), head()]).toEqual([[], undefined]);
});

it('정말 없으면 없다고, 못 읽었으면 다시 시도하라고 한다', async () => {
  answers['/api/docs-health?'] = () => ({ ...HEALTH, rule_hits: [] });
  answers['/api/repeats'] = () => ({ ...REPEATS, rows: [] });
  await open('/docs');
  expect(head()).toBe('ui:docs-view.empty.fix');
  answers['/api/tool-stats'] = () => null;
  await visit('/docs/tools');
  expect(head()).toBe('ui:docs-view.down.head');
  answers['/api/tool-stats'] = () => [{ tool_name: 'Bash', call_count: 10, error_count: 5 }];
  await click('.pane-btn');
  await settle();
  expect(names()).toEqual(['Bash']);
  await click('.pane-btn');
  expect(here).toBe('/usage/requests?failed=1');
});

it.each([
  ['/docs/1', 'ui:docs-view.rule.often.head', 'fix'], ['/docs/2', 'ui:docs-view.never.head', 'never'], ['/docs/4', 'ui:docs-view.good.head-some', 'good'],
  ['/docs/5', 'ui:docs-view.fresh.head', 'never'], ['/docs/999', 'ui:docs-view.rule.often.head', 'fix'], ['/docs/never/skill%3Acopied', 'ui:docs-view.fold-head', 'never'],
])('%s 로 열면 그 문서의 묶음과 상세가 열린다', async (path, text, group) => {
  await open(path);
  expect(head()).toBe(text);
  expect(q<HTMLSelectElement>('.pane-pick select')!.value).toBe(group);
});

it('지워진 사본의 번호면 서버에 이름을 물어 그 문서를 연다. 답이 올 때까지 다른 줄을 보이지 않는다', async () => {
  let give = (): void => undefined;
  answers['/api/docs-health/docs/70/name'] = () => new Promise((r) => { give = () => r({ kind: 'skill', name: 'old' }); });
  await open('/docs/70');
  expect([names(), head()]).toEqual([[], undefined]);
  await act(async () => give());
  await settle();
  expect([head(), q<HTMLSelectElement>('.pane-pick select')!.value, here]).toEqual(['ui:docs-view.never.head', 'never', '/docs/70']);
});

it('목록에 있는 번호면 이름을 묻지 않는다', async () => {
  await open('/docs/2');
  expect(sent.filter((s) => s.includes('/name'))).toEqual([]);
});

it('잘 불린 문서는 고른 것의 프로젝트만 읽는다', async () => {
  answers['/api/docs-health/docs/'] = () => [];
  await open('/docs/good');
  expect(names()).toEqual(['used', 'some']);
  expect(q('.pane-row')!.dataset.copyPath).toBe('/w/used.md');
  await click('.pane-row:not([aria-current])');
  await settle();
  expect(here).toBe('/docs/4');
  expect(sent.filter((s) => s.includes('/projects')).map((s) => s.split('/')[4])).toEqual(['3', '4']);
});

it('부탁을 빼면 바로 숨고 다음 줄로 간다. 되돌리면 있던 자리로 온다. 저장하지 못하면 다시 보인다', async () => {
  await open('/docs/fix/k1');
  expect(head()).toBe('ui:docs-view.repeat.head');
  await click('.pane-acts .pane-quiet', 'ui:pane.more');
  await click('.pane-more .pane-quiet', 'ui:docs-view.drop');
  await settle();
  expect(names()).toEqual(['ui:docs-view.rule.name', '고쳐 줘']);
  expect(here).toBe('/docs/fix/k2');
  expect(sent).toContain('POST /api/now/away {"kind":"repeat","key":"k1","at":20}');
  await click('.pane-toast button');
  await settle();
  expect(names()).toEqual(['ui:docs-view.rule.name', '줄여 줘', '고쳐 줘']);
  expect(here).toBe('/docs/fix/k1');
  expect(sent).toContain('DELETE /api/now/away?kind=repeat&key=k1');

  answers['/api/now/away'] = () => null;
  await click('.pane-more .pane-quiet', 'ui:docs-view.drop');
  await settle();
  expect(names()).toHaveLength(3);
  expect(q('.pane-toast')!.textContent).toBe('ui:docs-view.drop-failed');
});

it('작업 복사본에만 있는 문서는 접힌 줄에 있다', async () => {
  await open('/docs/never');
  expect(names()).toEqual(['old']);
  await click('.pane-fold');
  expect(names()).toEqual(['old', 'copied']);
});

it('고친 결과는 규칙이 있는 문서에만 묻는다', async () => {
  const side = (miss: number): Obj => ({ human_turns: 30, miss });
  answers['/api/docs-health/docs/1/effect'] = () => ({ status: 'ready', changed_at: NOW - 20 * DAY, window_days: 14, min_turns: 20, before: side(4), after: side(0) });
  await open('/docs/after');
  expect(names()).toEqual(['push']);
  expect(head()).toBe('ui:docs-view.after.kept.head');
  expect(sent.filter((s) => s.includes('/effect'))).toHaveLength(1);
});

it('되돌리기를 저장하지 못하면 그렇다고 알리고 다시 숨긴다', async () => {
  await open('/docs/fix/k1');
  const all = names();
  await click('.pane-acts .pane-quiet', 'ui:pane.more');
  await click('.pane-more .pane-quiet', 'ui:docs-view.drop');
  await settle();
  const left = names();
  expect(left).toHaveLength(all.length - 1);
  answers['/api/now/away'] = () => null;
  await click('.pane-toast button');
  await settle();
  expect(q('.pane-toast')!.textContent).toBe('ui:now.back-failed');
  expect(names()).toEqual(left);
});

describe('고친 결과를 못 읽은 문서', () => {
  const none = { status: 'none', changed_at: null };
  beforeEach(() => {
    answers['/api/docs-health?'] = () => ({ ...HEALTH, rules: [...HEALTH.rules, { ...HEALTH.rules[0], doc: 'used', signatures: ['x y'] }] });
    answers['/api/docs-health/docs/1/effect'] = () => null;
    answers['/api/docs-health/docs/3/effect'] = () => none;
  });
  it('「없음」이라고 하지 않고, 단추를 누르면 다시 읽는다', async () => {
    await open('/docs/after');
    expect([names(), head()]).toEqual([['push'], 'ui:docs-view.down.head']);
    answers['/api/docs-health/docs/1/effect'] = () => none;
    await click('.pane-btn');
    await settle();
    expect([names(), head()]).toEqual([[], 'ui:docs-view.empty.after']);
  });
  it('지난번에 읽은 결과가 있으면 그것을 둔다', async () => {
    const side = (miss: number): Obj => ({ human_turns: 30, miss });
    answers['/api/docs-health/docs/1/effect'] = () => ({ status: 'ready', changed_at: NOW - 20 * DAY, window_days: 14, min_turns: 20, before: side(4), after: side(0) });
    await open('/docs/after');
    answers['/api/docs-health/docs/1/effect'] = () => null;
    act(() => root.unmount());
    root = createRoot(container);
    await open('/docs/after');
    expect(sent.filter((s) => s.includes('/docs/1/effect'))).toHaveLength(2);
    expect(head()).toBe('ui:docs-view.after.kept.head');
  });
});
