/**
 * docs-home.test.tsx — 「문서」의 한눈과 「또」 하나
 *
 * 수가 어긋나지 않는지, 줄 끝에 하나만 보이는지, 복사한 것만 적는지, 없는 문서를 누를 수 없는지 본다. 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { AgainOne, AgainResponse, AgainRow } from '@spyglass/types';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { watchSlides } from '../../../test-support/slid-rows';
import { DocsScreen } from '../DocsScreen';
import { AGAIN_ASK_OPENERS } from '../../../../../types/src/again';
import { docRequest } from '../doc-request';
import { docPlaces } from '../again/doc-places';
import { firstLook } from '../docs-sift';
import { sidesOf, weaveOf, type WeaveRow } from '../docs-weave';

const at = (day: string): number => new Date(`${day}T10:00:00`).getTime();
const row = (id: string, over: Partial<AgainRow> = {}): AgainRow => ({
  id, kind: 'stuck', hits: Array.from({ length: 30 }, (_, i) => (i % 7 === 3 ? 1 : 0)), door: null, goal: null, ahead: 0, top: 1, stopped: false,
  name: `no such file: ${id}`, tool: 'Bash', explain: null, times: 5, talks: 4, days: 4, first: at('2027-03-04'), last: at('2027-03-25'),
  clear: 5, can_stop: false, clear_talks: 3, back: 0, copied: null, maybe: null, door_at: null, ...over,
});
const said = (id: string, over: Partial<AgainRow> = {}): AgainRow => row(id, { kind: 'said', name: `${id} 줄로 줄여 줘`, tool: null, ...over });
const door = { how: 'copied', day: '2027-03-20', exact: true, doc: { name: 'CLAUDE.md', path: '/w/CLAUDE.md' }, line: '세 줄로' } as const;
const feed = (rows: AgainRow[], over: Partial<AgainResponse> = {}): AgainResponse => ({ asOf: 0, from: '2027-03-01', to: '2027-03-30', recorded_from: '2027-01-01', filling: false, rows, away: [], ...over });
const DAYS = { from: '2027-03-01', to: '2027-03-30', docs: [
  { name: 'report', kind: 'skill', days: [{ date: '2027-03-02', calls: 1 }, { date: '2027-03-05', calls: 12 }], edited: [] },
  { name: 'gone', kind: 'skill', days: [{ date: '2027-03-02', calls: 2 }, { date: '2027-03-06', calls: 2 }], edited: [] },
  { name: 'single', kind: 'agent', days: [{ date: '2027-03-09', calls: 1 }], edited: [] },
] };
const doc = (id: number, name: string, kind = 'skill', over = {}) => ({ id, name, kind, real_path: `/w/${name}.md`, locations: [], has_description: true, calls: 3, auto_invocable: true, ...over });
const use = (name: string, state: string, last_used: string | null, kind = 'skill', renamed_to: string | null = null) => ({ kind, name, state, last_used, renamed_to });
const HEALTH = { range: { from: 0, to: 1 }, rule_summary: {}, summary: {}, rules: [], rule_hits: [], copy_only_docs: [], uses: [
  use('report', 'used', '2027-03-05'), use('single', 'used', '2027-03-09', 'agent'), use('idle', 'unused', '2027-01-20', 'command'),
  use('unread', 'unused', null), use('hazy', 'unsure', null), use('gone', 'gone', '2027-03-06'), use('was-single', 'gone', '2027-03-02', 'agent', 'single'),
], docs: [
  doc(7, 'report', 'skill', { rule: { called_turns: 6, manual_turns: 4, held_turns: 0, hit_rate: 0.6, broad: false } }), doc(8, 'single', 'agent'), doc(9, 'idle', 'command', { calls: 0 }), doc(10, 'unread', 'skill', { calls: 0 }), doc(11, 'hazy', 'skill', { calls: 0 }),
] };

const ask = (turnId: string, day: string, said: string | null) => ({ sessionId: 's', turnId, at: at(day), project: null, text: said });
const ASKS = { description: '보고서를 쓴다', missed: [ask('m1', '2027-03-05', '분기 매출 정리해 줘'), ask('m2', '2027-03-06', null)], called: [{ ...ask('c1', '2027-03-05', '보고서 써 줘'), times: [at('2027-03-05'), at('2027-03-09')] }], words: ['매출'] };
const HIT = { doc: 'report', kind: 'skill', called_turns: 6, manual_turns: 4, missed_days: [{ date: '2027-03-05', n: 3 }, { date: '2027-03-06', n: 1 }] };

let container: HTMLDivElement;
let root: Root;
let here = '';
let sent: string[];
let answers: Record<string, unknown>;
const all = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)];
const text = (s: string): string => all(s).map((e) => e.textContent).join('|');
const names = (): Array<string | null> => all('.docs-row:not([data-fading])').map((e) => e.firstElementChild!.textContent);
const settle = (ms = 10): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const click = async (s: string, has?: string): Promise<void> => {
  await act(async () => { all(s).find((e) => !has || e.textContent!.includes(has))!.click(); });
  await settle();
};
function Spy(): null { const l = useLocation(); here = l.pathname + l.search; return null; }
const open = async (path: string): Promise<void> => {
  await act(async () => root.render(<MemoryRouter initialEntries={[path]}><Spy /><Routes><Route path="/docs/*" element={<DocsScreen />} /><Route path="*" element={null} /></Routes></MemoryRouter>));
  await settle();
};

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  sent = [];
  answers = { '/api/again/one': null, '/api/again?': null, '/api/picture/docs': DAYS, '/api/docs-health?': HEALTH, '/api/docs-health/docs/7/asks': ASKS };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    if (init?.method) { sent.push(`${init.method} ${input} ${String(init.body ?? '')}`.trim()); return new Response('{"success":true}'); }
    const key = Object.keys(answers).find((k) => `${input}?`.startsWith(k));
    const data = key === undefined ? null : answers[key];
    return data === null ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ success: true, data }));
  }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(() => Promise.resolve()) } });
  useViewStore.setState({ views: new Map() });
  localStorage.clear();
  useSSEStore.setState({ againMoves: 0 });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); act(() => setPrivacyMask(false)); });

it('다섯까지 보이고, 나머지와 멎은 것과 뺀 것을 더하면 찾은 수와 같다', async () => {
  answers['/api/again?'] = feed([...['a', 'b', 'c', 'd', 'e', 'f'].map((id) => row(id)), said('g'), said('z', { stopped: true, door_at: door })], { away: [row('x')] });
  await open('/docs');
  expect(all('.again-row').map((e) => e.dataset.again)).toEqual(['a', 'b', 'c', 'd', 'e']);
  for (const fold of ['again.rest', 'again.stopped-n', 'again.away-n']) await click('.docs-fold', fold);
  expect(all('.again-row').map((e) => e.dataset.again)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'z', 'x']);
  await click('.again-row[data-again=x] .again-end button');
  expect(sent.at(-1)).toContain('DELETE /api/now/away');
});

it('아직 모르는 것, 없는 것, 못 읽은 것을 가른다', async () => {
  answers['/api/again?'] = feed([], { recorded_from: '2027-03-28' });
  await open('/docs');
  expect(text('h1')).toBe('ui:first.again-soon');
  answers['/api/again?'] = feed([], { filling: true });
  await act(async () => useSSEStore.getState().markAgainMoved());
  await settle();
  expect(text('.docs-top h1')).toBe('ui:first.again-filling');
  expect(text('.docs-top p:not(.docs-count)')).toBe('');
  answers['/api/again?'] = feed([]);
  await act(async () => useSSEStore.getState().markAgainMoved());
  await settle();
  expect(text('h1')).toBe('ui:first.again-none');
});

it('못 읽으면 없다고 하지 않고 다시 읽게 한다', async () => {
  await open('/docs');
  expect(text('h1')).toBe('ui:unread.head');
  answers['/api/again?'] = feed([row('a')]);
  await click('.docs-top button');
  expect(all('.again-row')).toHaveLength(1);
});

it('둘 다 못 읽어도 그 말과 단추는 하나뿐이고, 누르면 둘 다 다시 읽는다', async () => {
  answers['/api/picture/docs'] = null;
  await open('/docs');
  expect(text('.docs-top')).toContain('ui:unread.head');
  expect(all('button').filter((b) => b.textContent === 'ui:now.down.button')).toHaveLength(1);
  expect(text('.docs-weave')).toBe('');
  answers['/api/again?'] = feed([row('a')]);
  answers['/api/picture/docs'] = DAYS;
  await click('.docs-top button');
  expect(all('.again-row')).toHaveLength(1);
  expect(text('.docs-weave h2')).toBe('ui:docs-home.title');
});

it('문서만 못 읽었으면 그 자리에서 말한다', async () => {
  answers['/api/again?'] = feed([row('a')]);
  answers['/api/picture/docs'] = null;
  await open('/docs');
  expect(text('.docs-top')).not.toContain('ui:unread.head');
  expect(text('.docs-weave')).toContain('ui:unread.head');
});

it('줄 끝에는 그 줄의 다음 일 하나만 보인다', async () => {
  answers['/api/again?'] = feed([
    said('copy'), row('ask'), said('wait', { copied: { at: 1, line: '세 줄로' } }),
    row('maybe', { maybe: { doc: door.doc, day: '2027-03-21' }, copied: { at: 1, line: null } }),
    said('few', { door_at: door, door: 19, hits: Array(30).fill(0), can_stop: false }),
    said('many', { door_at: door, door: 19, hits: Array(30).fill(0), can_stop: true }),
    said('back', { door_at: door, door: 19, hits: Array.from({ length: 30 }, (_, i) => (i === 19 || i === 25 ? 2 : 0)), can_stop: true, back: 2 }),
    row('today', { door_at: door, door: 29, clear: 0 }), row('again-today', { door_at: door, door: 29, clear: 0, back: 1 }),
  ]);
  await open('/docs');
  await click('.docs-fold', 'again.rest');
  const end = (id: string): string => text(`.again-row[data-again=${id}] .again-end`);
  expect(end('copy')).toBe('ui:again.word.copy-line');
  expect(end('ask')).toBe('ui:again.word.ask');
  expect(end('wait')).toBe('ui:again.word.copied-not-in');
  expect(end('maybe')).toContain('ui:again.word.is-this');
  // 며칠만 나온 것에는 멎는다고 적지 않는다.
  expect(end('few')).toContain('ui:again.talks-since');
  expect(end('many')).toContain('ui:again.word.fourteen');
  expect(end('back')).toContain('ui:again.word.back');
  // 오늘 넣은 것은 그 뒤에 나왔을 때만 다시 나왔다고 한다.
  expect(end('today')).toContain('ui:again.today-added');
  expect(end('again-today')).toContain('ui:again.today-again');
});

it('넣을 줄은 줄 끝에서 바로 복사하고, 복사하지 못했으면 적지 않는다', async () => {
  answers['/api/again?'] = feed([said('copy')]);
  await open('/docs');
  const write = vi.mocked(navigator.clipboard.writeText);
  write.mockRejectedValueOnce(new Error('no'));
  await click('.again-end button');
  expect(sent.filter((s) => s.includes('/copied'))).toEqual([]);
  await click('.again-end button');
  expect(write).toHaveBeenLastCalledWith('copy 줄로 줄여 줘');
  expect(sent.find((s) => s.includes('/copied'))).toBe('POST /api/again/copied {"id":"copy","line":"copy 줄로 줄여 줘"}');
  expect(here).toBe('/docs');
});

it('부탁할 글은 상세에서 다 보고 복사한다. 여는 것만으로는 적지 않는다', async () => {
  answers['/api/again?'] = feed([row('ask')]);
  const one: AgainOne = { row: row('ask'), kinds: [], hits: [{ at: at('2027-03-25'), cell: 24, sessionId: 's1', name: '첫 부탁', alias_no: 3, turnId: 't1', text: 'no such file', did: 'ls *.md', next: null }],
    ask: { cases: [{ day: '2027-03-25', line: 'no such file', did: 'ls *.md' }], worked: [], fence: '```' } };
  answers['/api/again/one'] = one;
  await open('/docs');
  await click('.again-end button');
  expect(here).toBe('/docs?again=ask');
  expect(sent.filter((s) => s.includes('/copied'))).toEqual([]);
  const shown = text('.again-paper pre');
  expect(shown).toContain('ls *.md');
  await click('.again-acts .main');
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith(shown);
  expect(sent.find((s) => s.includes('/copied'))).toBe('POST /api/again/copied {"id":"ask","line":null}');
  await click('.again-hit .kit-btn');
  expect(here).toBe('/sessions/s1/all/t1');
});

it('고른 날의 것이 밝혀진다. 이건 아님이면 빼고 돌아간다', async () => {
  const hit = (cell: number, day: string) => ({ at: at(day), cell, sessionId: `s${cell}`, name: null, alias_no: null, turnId: null, text: `말 ${cell}`, did: null, next: null });
  answers['/api/again?'] = feed([said('a')]);
  answers['/api/again/one'] = { row: said('a'), kinds: [], ask: null, hits: [hit(24, '2027-03-25'), hit(17, '2027-03-18')] };
  await open('/docs?again=a&day=2027-03-18');
  expect(text('.again-hit[data-on] .again-text')).toBe('말 17');
  await click('.again-not');
  expect(sent.at(-1)).toContain('/api/now/away');
  expect(here).toBe('/docs');
});

it('고른 날의 줄로 한 번만 옮긴다. 다시 읽을 때는 그대로 둔다', async () => {
  const moved: string[] = [];
  const proto = HTMLElement.prototype as { scrollIntoView?: unknown };
  const orig = proto.scrollIntoView;
  proto.scrollIntoView = function (this: HTMLElement) { moved.push(this.querySelector('.again-text')!.textContent!); };
  try {
    const hit = (cell: number, day: string) => ({ at: at(day), sessionId: 's', name: null, alias_no: null, turnId: 't', cell, did: null, next: null, text: day });
    answers['/api/again?'] = feed([said('a')]);
    answers['/api/again/one'] = { row: said('a'), kinds: [], ask: null, hits: [hit(24, '2027-03-25'), hit(17, '2027-03-18')] };
    await open('/docs?again=a');
    expect(moved).toEqual([]);
    await act(async () => root.unmount());
    root = createRoot(container);
    await open('/docs?again=a&day=2027-03-18');
    expect(moved).toEqual(['2027-03-18']);
    await act(async () => useSSEStore.getState().markAgainMoved());
    await settle();
    expect(moved).toHaveLength(1);
  } finally { proto.scrollIntoView = orig; }
});

it('넣을 줄의 코드 낱말은 한 덩이로 서고, 글은 그대로다', async () => {
  const line = '`--include` 처럼 감싸고 `find` 를 쓴다';
  answers['/api/again?'] = feed([said('a', { name: line })]);
  answers['/api/again/one'] = { row: said('a', { name: line }), kinds: [], ask: null, hits: [] };
  await open('/docs?again=a');
  expect(all('.again-code').map((e) => e.textContent)).toEqual(['`--include`', '`find`']);
  expect(text('.again-paper pre')).toBe(line);
});

it('결 — 지금 없는 문서는 이름만 보이고, 고칠 것이 먼저, 하루만 불린 것과 안 불린 것은 접힌다', async () => {
  answers['/api/again?'] = feed([]);
  await open('/docs');
  await settle();
  expect(names()).toEqual(['report']);
  expect(all('.docs-row')[0].dataset.fix).toBe('true');
  await click('.docs-fold', 'docs-home.once');
  expect(names()).toEqual(['report', 'single']);
  for (let n = 0; n < 3; n++) await click('.docs-fold[aria-expanded=false]');
  expect(names()).toEqual(['report', 'single', 'idle', 'unread', 'hazy', 'gone', 'was-single']);
  expect(text('.docs-gone')).toBe('gone|was-single');
  await click('.docs-open', 'report');
  expect(here).toBe('/docs/7');
});

it('부를 일이 있었는데 한 번도 안 불린 문서는 접지 않고 고칠 것에 선다. 접은 줄의 두 수를 더하면 거르기의 수다', async () => {
  const words = (key: string, vars: Record<string, unknown> = {}): string => (key.startsWith('ui:docs-home.fold') ? `${key} ${vars.name} ${vars.n}+${vars.up}` : key);
  (globalThis as unknown as { __setTestT: (t: typeof words) => void }).__setTestT(words);
  const rule = { called_turns: 0, manual_turns: 6, held_turns: 0, hit_rate: 0, broad: false };
  answers['/api/docs-health?'] = { ...HEALTH, docs: HEALTH.docs.map((d) => (['idle', 'gone'].includes(d.name) ? { ...d, rule } : d)) };
  answers['/api/again?'] = feed([]);
  await open('/docs');
  await settle();
  expect(names()).toEqual(['idle', 'report']);
  expect(all('.docs-row').map((e) => e.dataset.fix)).toEqual(['true', 'true']);
  expect(all('.docs-fold').map((e) => e.textContent)).toContain('ui:docs-home.fold-up ui:docs-home.show-unused 1+1');
  await click('.docs-find button', 'docs-home.sift');
  expect(all('[role=menuitemradio]').find((e) => e.textContent!.includes('show-unused'))!.textContent).toContain('2');
});

it('고칠 것은 안 불린 때가 많은 것부터이고, 같으면 한 번도 안 불린 것이 먼저다. 지운 문서는 들지 않는다', () => {
  const row = (name: string, state: WeaveRow['state'], days: number, n: number): WeaveRow => ({ key: `skill:${name}`, name, id: 1, path: null, cells: [], days, missed: { of: n + days, n }, missedCells: null, state, calls: days, last: null, renamed: null, edited: [] });
  const look = firstLook([row('used', 'used', 3, 4), row('never', 'unused', 0, 4), row('most', 'used', 1, 9), row('hazy', 'unsure', 0, 1), row('left', 'gone', 0, 8), row('fine', 'unused', 0, 0)]);
  expect(look.fix.map((r) => r.name)).toEqual(['most', 'never', 'used', 'hazy']);
  expect([look.rest, look.once, look.unused, look.unsure, look.gone].map((l) => l.map((r) => r.name))).toEqual([[], [], ['fine'], [], ['left']]);
});

it('창을 켜 둔 채 자정이 지나면 칸과 안 사용된 횟수와 그때의 요청을 함께 다시 읽는다', async () => {
  const asked = (key: string): number => vi.mocked(fetch).mock.calls.filter(([u]) => `${String(u)}?`.startsWith(key)).length;
  const keys = ['/api/picture/docs', '/api/docs-health?', '/api/docs-health/docs/7/asks'];
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-30T23:58:00') });
  try {
    await open('/docs/7');
    const before = keys.map(asked);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await settle();
    expect(keys.map(asked)).toEqual(before);
    vi.setSystemTime(new Date('2027-03-31T00:01:00'));
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await settle();
    expect(keys.map(asked)).toEqual(before.map((n) => n + 1));
  } finally {
    vi.useRealTimers();
  }
});

/** 미끄러진 줄의 번호로 지금 선 줄의 이름을 찾는다. */
const namesAt = (slid: readonly string[]): string[] => slid.map((n) => text(`[data-slides="${n}"] > :first-child`));
const pickSift = async (...keys: string[]): Promise<void> => {
  await click('.docs-sift [aria-haspopup]');
  for (const key of keys) await click('[role=menuitemradio]', `docs-home.${key}`);
  await click('.docs-sift [aria-haspopup]');
};

it('거르기 — 판의 수를 더하면 모두와 같고, 고른 수와 나온 줄의 수가 같고, 고른 뒤에도 판이 남는다', async () => {
  answers['/api/again?'] = feed([]);
  await open('/docs');
  await click('.docs-sift [aria-haspopup]');
  expect(all('[role=group]').map((g) => g.getAttribute('aria-label'))).toEqual(['ui:docs-home.show', 'ui:docs-home.order']);
  const counts = all('[role=menuitemradio] small').map((e) => Number(e.textContent));
  expect(counts).toEqual([7, 2, 2, 1, 2]);
  for (const [i, show] of ['show-used', 'show-unused', 'show-unsure', 'show-gone', 'show-all'].entries()) {
    await click('[role=menuitemradio]', `docs-home.${show}`);
    if (show !== 'show-all') expect(names()).toHaveLength(counts[i + 1]);
  }
  expect(all('[role=menu]')).toHaveLength(1);
});

it('정렬 — 고른 차례를 그대로 따르고 줄 안의 칸은 같다. 많은 순이면 줄 끝이 그 수다', async () => {
  answers['/api/again?'] = feed([]);
  await open('/docs');
  const cells = (name: string): string => all('.docs-row').find((e) => e.firstElementChild!.textContent === name)!.querySelector('.docs-cells')!.outerHTML;
  const before = cells('report');
  await pickSift('order-name');
  expect(names()).toEqual(['gone', 'hazy', 'idle', 'report', 'single', 'unread', 'was-single']);
  expect(cells('report')).toBe(before);
  await pickSift('order-most');
  expect(names().slice(0, 3)).toEqual(['report', 'gone', 'single']);
  expect(all('.docs-tail').slice(0, 3).map((e) => e.textContent)).toEqual(['ui:docs-home.cellui:docs-home.cell-missed', 'ui:docs-home.tail-gone', 'ui:panels.times']);
  await pickSift('show-unused');
  expect(text('.docs-tail')).toBe('ui:docs-home.last|ui:docs-home.no-record');
  await pickSift('show-unsure');
  expect(text('.docs-tail')).toBe('ui:docs-home.tail-unsure');
  await pickSift('show-gone');
  expect(text('.docs-tail')).toBe('ui:docs-home.tail-gone|ui:docs-home.tail-renamed');
});

it('고른 것은 다시 열어도 그대로고 [초기화] 한 번에 처음으로 돌아간다. 모르는 값이면 처음 모습이다', async () => {
  answers['/api/again?'] = feed([]);
  const again = async (): Promise<void> => { await act(async () => root.unmount()); root = createRoot(container); await open('/docs'); };
  await open('/docs');
  await pickSift('show-unused', 'order-name');
  await again();
  expect(text('.docs-sift [aria-haspopup]')).toBe('ui:docs-home.show-unused · ui:docs-home.order-name');
  expect(names()).toEqual(['idle', 'unread']);
  await click('.docs-sift button', 'docs-home.reset');
  expect(names()).toEqual(['report']);
  await again();
  expect(names()).toEqual(['report']);
  localStorage.setItem('spyglass:docs-sift', 'never,loud');
  await again();
  expect(text('.docs-sift button')).toBe('ui:docs-home.sift');
});

it('종류로 거르면 남은 줄이 제자리를 찾아 미끄러지고, 차례를 바꾸거나 초기화로 차례까지 돌아가면 바로 바뀐다', async () => {
  // 하루만 불린 문서는 접은 줄에 들어간다. 모두 이틀 넘게 불린 것으로 둔다.
  const made = [['b1', 'skill', 2, 3], ['a1', 'agent', 1, 2], ['a2', 'agent', 2, 2], ['a3', 'agent', 5, 2], ['a4', 'agent', 9, 2]] as const;
  answers['/api/picture/docs'] = { ...DAYS, docs: made.map(([name, kind, calls, days]) => ({ name, kind, days: Array.from({ length: days }, (_, i) => ({ date: `2027-03-1${i}`, calls })), edited: [] })) };
  answers['/api/docs-health?'] = { ...HEALTH, uses: made.map(([name, kind]) => use(name, 'used', '2027-03-11', kind)), docs: [] };
  await open('/docs');
  expect(names()).toEqual(['b1', 'a1', 'a2', 'a3', 'a4']);
  const { slid, stop } = watchSlides();
  try {
    await pickSift('order-most');
    expect([names(), slid]).toEqual([['a4', 'a3', 'b1', 'a2', 'a1'], []]);
    await click('.docs-find [aria-haspopup]', 'kind-all');
    await click('[role=menuitemradio]', 'kind-agent');
    expect([names(), namesAt(slid)]).toEqual([['a4', 'a3', 'a2', 'a1'], ['a2', 'a1']]);
    await pickSift('show-used');
    slid.length = 0;
    await click('.docs-sift .kit-btn.text');
    expect([names(), slid]).toEqual([['a1', 'a2', 'a3', 'a4'], []]);
  } finally { stop(); }
});

it('맞는 것이 없으면 무엇으로 걸렀는지 적고, [모두 보기]는 찾는 말과 종류까지 처음으로 돌린다', async () => {
  answers['/api/again?'] = feed([]);
  localStorage.setItem('spyglass:docs-kind', 'agent');
  await open('/docs');
  await pickSift('show-used');
  await act(async () => {
    const input = all('.docs-find input')[0] as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'zzz');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(text('.docs-empty')).toContain('ui:docs-home.why-word · ui:docs-home.kind-agent · ui:docs-home.show-used');
  await click('.docs-empty button');
  expect(names()).toEqual(['report']);
  expect((all('.docs-find input')[0] as HTMLInputElement).value).toBe('');
});

it('어느 쪽인지 세는 동안에는 줄도 수도 내지 않고, 다 세면 채운다. 못 읽으면 사용된 문서만 보이고 거르지 않는다', async () => {
  answers['/api/again?'] = feed([]);
  const plain = vi.mocked(fetch).getMockImplementation()!;
  let counting = true;
  vi.mocked(fetch).mockImplementation(async (u, init) => (counting && String(u).startsWith('/api/docs-health?')
    ? new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 500 }), { status: 202 }) : plain(u, init)));
  await open('/docs');
  await settle(320);
  expect(text('.docs-weave [role=status]')).toBe('ui:docs-home.filling');
  expect(names()).toEqual([]);
  expect(text('.docs-count')).toBe('');
  counting = false;
  await settle(600);
  expect(names()).toEqual(['report']);
  expect(text('.docs-count')).toBe('ui:docs-home.called · ui:docs-home.never');

  await act(async () => root.unmount());
  useViewStore.setState({ views: new Map() });
  answers['/api/docs-health?'] = null;
  root = createRoot(container);
  await open('/docs');
  expect(names()).toEqual(['gone', 'report']);
  expect(all('.docs-sift')).toHaveLength(0);
});

/** 세는 중이라고 답하다가, done() 뒤에는 다 센 값을 준다. */
const countLong = (list: unknown): { done: () => void } => {
  const words = (key: string, vars: Record<string, unknown> = {}): string => (/fold|once/.test(key) ? [key.replace('ui:docs-home.', ''), vars.name, vars.up ? `${vars.n}+${vars.up}` : vars.n].filter(Boolean).join(' ') : key);
  (globalThis as unknown as { __setTestT: (t: typeof words) => void }).__setTestT(words);
  answers['/api/again?'] = feed([]);
  const plain = vi.mocked(fetch).getMockImplementation()!;
  let counting = true;
  vi.mocked(fetch).mockImplementation(async (u, init) => (counting && String(u).startsWith('/api/docs-health?')
    ? new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 500, list }), { status: 202 }) : plain(u, init)));
  return { done: () => { counting = false; } };
};
/** 선 줄과 접은 줄, 위에서부터. 고칠 것으로 높게 선 줄은 * 이 붙는다. */
const lines = (): string[] => all('.docs-weave .docs-row, .docs-weave .docs-fold').map((e) => (e.classList.contains('docs-fold') ? `+${e.textContent}` : `${e.firstElementChild!.textContent}${e.dataset.fix ? '*' : ''}`));
const again = async (): Promise<void> => { await act(async () => root.unmount()); root = createRoot(container); await open('/docs'); };

it('세는 데 오래 걸리면 지난 목록을 곧바로 세운다. 새 값이 와도 줄의 차례와 높이는 그대로고 글만 바뀌며, 다시 열면 새 차례다', async () => {
  const ruled = (id: number, name: string, n: number) => doc(id, name, 'skill', { rule: { called_turns: 2, manual_turns: n, broad: false } });
  const list = { uses: [use('report', 'used', '2027-03-05'), use('gone', 'used', '2027-03-06'), use('idle', 'unused', null, 'command')], docs: [ruled(7, 'report', 0), ruled(12, 'gone', 3), doc(9, 'idle', 'command')], rule_hits: [] };
  answers['/api/docs-health?'] = { ...HEALTH, uses: [...HEALTH.uses, use('followed', 'used', '2027-03-20')] };
  const { done } = countLong(list);
  await open('/docs');
  const stood = ['gone*', 'report', '+once 1', '+fold ui:docs-home.show-unused 1'];
  expect(lines()).toEqual(stood);
  done();
  await settle(600);
  expect(lines()).toEqual([...stood.slice(0, 3), '+fold ui:docs-home.show-unused 2', '+fold ui:docs-home.show-unsure 1', '+fold-up ui:docs-home.show-gone 1+1', '+ui:docs-home.more']);
  expect(all('.docs-row').map((e) => e.lastElementChild!.textContent)).toEqual(['ui:docs-home.tail-gone', 'ui:docs-home.missed']);
  await again();
  expect(lines().slice(0, 3)).toEqual(['report*', 'followed', '+once 1']);
});

it('걸러 두었으면 새 값에서 그 쪽이 아닌 줄은 빠지고, 새로 그 쪽이 된 줄은 [더 보기] 뒤에 든다', async () => {
  localStorage.setItem('spyglass:docs-sift', 'unused,name');
  const rest = ['alpha', 'zeta'].map((name) => use(name, 'unused', null, 'command'));
  const docs = ['alpha', 'idle', 'aged', 'zeta'].map((name, i) => doc(20 + i, name, 'command'));
  const turned = (idle: string, aged: string) => ({ uses: [...rest, use('idle', idle, null, 'command'), use('aged', aged, null, 'command')], docs, rule_hits: [] });
  answers['/api/docs-health?'] = { ...HEALTH, ...turned('used', 'unused') };
  const { done } = countLong(turned('unused', 'used'));
  await open('/docs');
  expect(names()).toEqual(['alpha', 'idle', 'zeta']);
  done();
  await settle(600);
  expect(lines()).toEqual(['alpha', 'zeta', '+ui:docs-home.more']);
  await click('.docs-weave > .docs-fold');
  expect(names()).toEqual(['alpha', 'zeta', 'aged']);
});

it('늦게 온 값에서 문서의 차례가 바뀐 뒤 걸러도 남은 줄은 모두 제 옛 자리에서 미끄러진다', async () => {
  localStorage.setItem('spyglass:docs-sift', 'unused,recent');
  const stood = [use('a1', 'unused', null), use('b1', 'unused', null, 'agent'), use('b2', 'unused', null, 'agent')];
  answers['/api/picture/docs'] = { ...DAYS, docs: [] };
  answers['/api/docs-health?'] = { ...HEALTH, uses: [use('late', 'unused', null), ...stood], docs: [] };
  const { done } = countLong({ uses: stood, docs: [], rule_hits: [] });
  await open('/docs');
  done();
  await settle(600);
  expect(lines()).toEqual(['a1', 'b1', 'b2', '+ui:docs-home.more']);
  const { slid, stop } = watchSlides();
  try {
    await click('.docs-find [aria-haspopup]', 'kind-all');
    await click('[role=menuitemradio]', 'kind-agent');
    expect([names(), namesAt(slid)]).toEqual([['b1', 'b2'], ['b1', 'b2']]);
  } finally { stop(); }
});

it('접은 줄도 새 값에서 쪽이 바뀌면 그쪽 접은 줄로 옮긴다. 접은 것과 위에 선 것을 더하면 그 쪽의 수다', async () => {
  const docs = [doc(7, 'report'), doc(21, 'idle', 'command'), doc(22, 'aged', 'command')];
  const turned = (idle: string, aged: string) => ({ uses: [use('report', 'used', '2027-03-05'), use('idle', idle, null, 'command'), use('aged', aged, null, 'command')], docs, rule_hits: [] });
  answers['/api/docs-health?'] = { ...HEALTH, ...turned('unsure', 'unused') };
  const { done } = countLong(turned('unused', 'unused'));
  await open('/docs');
  expect(lines()).toContain('+fold ui:docs-home.show-unused 2');
  done();
  await settle(600);
  expect(lines()).toContain('+fold ui:docs-home.show-unused 1');
  expect(lines()).toContain('+fold ui:docs-home.show-unsure 1');
});

it('지난 목록도 없으면 불린 문서의 줄을 1초 안에 세우고, 늦게 안 것은 줄 끝과 접은 줄에만 든다', async () => {
  const { done } = countLong(null);
  await open('/docs');
  expect(names()).toEqual([]);
  await settle(650);
  const stood = ['gone', 'report', '+once 1'];
  expect(lines()).toEqual(stood);
  expect(text('.docs-find [role=status]')).toBe('ui:docs-home.filling');
  expect(text('.docs-count')).toBe('');
  expect(all('.docs-open')).toHaveLength(0);
  await click('.docs-sift [aria-haspopup]');
  expect(all('[role=menuitemradio][aria-disabled=true]')).toHaveLength(3);
  await click('.docs-sift [aria-haspopup]');
  done();
  await settle(600);
  expect(lines().slice(0, 3)).toEqual(stood);
  expect(lines().slice(3).every((l) => l.startsWith('+'))).toBe(true);
  expect(all('.docs-open').map((e) => e.textContent)).toEqual(['report']);
  expect(text('.docs-find [role=status]')).toBe('');
  await pickSift('order-name', 'order-recent');
  expect(lines()[0]).toBe('report*');
});

it('어느 쪽인지로 걸러 두었는데 지난 목록도 없으면, 맞지 않는 줄을 세우지 않고 기다린다', async () => {
  localStorage.setItem('spyglass:docs-sift', 'unused,name');
  const { done } = countLong(null);
  await open('/docs');
  await settle(650);
  expect(names()).toEqual([]);
  expect(text('.docs-weave [role=status]')).toBe('ui:docs-home.filling');
  done();
  await settle(600);
  expect(names()).toEqual(['idle', 'unread']);
});

it('서버가 센 뒤에 막 부른 문서는 사용된 것이다. 글이 실려 있어 따른 것만 있으면 칸 없이 사용된 것이고 마지막 날을 적는다', () => {
  const health = { rule_hits: [], overview: { docs: [], uses: [use('fresh', 'unused', null), use('followed', 'used', '2027-03-20'), use('left', 'gone', '2027-03-01')] } } as never;
  const days = { from: '2027-03-01', to: '2027-03-30', docs: [{ name: 'fresh', kind: 'skill', days: [{ date: '2027-03-30', calls: 1 }], edited: [] }] } as never;
  const rows = weaveOf(days, health, 0);
  expect(rows.map((r) => [r.name, r.state, r.calls, r.last])).toEqual([['fresh', 'used', 1, '2027-03-30'], ['followed', 'used', 0, '2027-03-20'], ['left', 'gone', 0, '2027-03-01']]);
  const look = firstLook(rows);
  expect([look.once, look.rest, look.gone].map((l) => l.map((r) => r.name))).toEqual([['fresh'], ['followed'], ['left']]);
});

it('처음 목록의 차례는 메뉴의 「최근에 사용된 순」과 같다. 마지막 날이 같으면 사용된 날이 많은 것, 그다음 이름이다', async () => {
  const called = (name: string, ...days: string[]) => ({ name, kind: 'skill', days: days.map((date) => ({ date, calls: 1 })), edited: [] });
  answers['/api/again?'] = feed([]);
  answers['/api/picture/docs'] = { ...DAYS, docs: [called('often', '2027-03-02', '2027-03-03', '2027-03-04'), called('b-two', '2027-03-20', '2027-03-25'), called('a-two', '2027-03-20', '2027-03-25'), called('c-three', '2027-03-20', '2027-03-21', '2027-03-25')] };
  answers['/api/docs-health?'] = { ...HEALTH, docs: [], uses: [use('often', 'used', '2027-03-04'), use('followed', 'used', '2027-03-10'), ...['a-two', 'b-two', 'c-three'].map((name) => use(name, 'used', '2027-03-25'))] };
  await open('/docs');
  await settle();
  const first = names();
  await pickSift('show-used', 'order-recent');
  const wanted = ['c-three', 'a-two', 'b-two', 'followed', 'often'];
  expect([first, names()]).toEqual([wanted, wanted]);
});

it('고른 종류는 화면을 새로 열어도 그대로다. 모르는 값이면 모든 종류다', async () => {
  answers['/api/again?'] = feed([]);
  const again = async (): Promise<void> => {
    await act(async () => root.unmount());
    useViewStore.setState({ views: new Map() });
    root = createRoot(container);
    await open('/docs');
    await settle();
  };
  await open('/docs');
  await settle();
  await click('.docs-find button', 'docs-home.kind-all');
  await click('[role=menuitemradio]', 'docs-home.kind-agent');
  await again();
  expect(text('.docs-find button')).toBe('ui:docs-home.kind-agent|ui:docs-home.sift');
  expect(text('.docs-row')).toBe('');
  expect(text('.docs-fold')).toBe('ui:docs-home.once|ui:docs-home.fold');
  localStorage.setItem('spyglass:docs-kind', 'rule');
  await again();
  expect(text('.docs-find button')).toBe('ui:docs-home.kind-all|ui:docs-home.sift');
});

it('결의 칸 — 기록이 시작되기 전은 모르는 날이다', () => {
  expect(weaveOf(DAYS as never, null, 1).find((r) => r.name === 'gone')!.cells.slice(0, 5)).toEqual([null, 2, 0, 0, 0]);
});

// ── 문서 하나 ──
const openDoc = async (path = '/docs/7'): Promise<void> => {
  answers['/api/docs-health?'] = { ...HEALTH, rule_hits: [HIT] };
  answers['/api/again?'] = feed([]);
  await open(path);
};

it('안 불린 때의 내 말이 나오고, 날을 고르면 그날의 불린 말도 함께 나온다', async () => {
  await openDoc();
  expect(text('h1')).toBe('report');
  expect(text('.again-hit .again-text')).toBe('분기 매출 정리해 줘|ui:docs-detail.ask-gone');
  await click('.docs-band [data-cell="4"]');
  expect(here).toBe('/docs/7?day=2027-03-05');
  expect(text('.again-hit .again-text')).toBe('분기 매출 정리해 줘|보고서 써 줘');
  await click('.docs-day button');
  expect(here).toBe('/docs/7');
});

it('한 요청이 날을 넘겨 다시 불렀으면 그 날을 골라도 나온다', async () => {
  await openDoc('/docs/7?day=2027-03-09');
  expect(text('.again-hit .again-text')).toBe('보고서 써 줘');
});

it.each([
  [{ human_turns: 40, instructed_turns: 6, unknown_turns: 2, auto_only_turns: 9 }, ['counted-mine', 'counted-sent', 'counted-unknown']],
  [{ human_turns: 0, instructed_turns: 0, unknown_turns: 0, auto_only_turns: 9 }, ['counted-mine']],
])('물음표를 누르면 무엇으로 셌는지 펴진다. 0회인 것은 빼되 내 요청은 늘 적는다 %#', async (rule_summary, lines) => {
  answers['/api/again?'] = feed([]);
  answers['/api/docs-health?'] = { ...HEALTH, rule_hits: [HIT], rule_summary };
  await open('/docs/7');
  expect(all('.docs-sum li')).toHaveLength(0);
  await click('.docs-sum button');
  expect(all('.docs-sum button')[0]!.getAttribute('aria-expanded')).toBe('true');
  expect(text('.docs-sum li')).toBe(lines.map((k) => `ui:docs-detail.${k}`).join('|'));
  await click('.docs-sum button');
  expect(all('.docs-sum li')).toHaveLength(0);
});

it.each([
  ['사용되지 않은 때가 없고 세지 않은 때도 없음', { manual_turns: 0 }, 'all-called', null],
  ['사용되지 않은 때가 없지만 압축되어 세지 않은 때가 있음', { manual_turns: 0, compacted_turns: 3 }, 'none-found', 3],
  ['둘 다 있음', { compacted_turns: 2 }, null, 2],
])('세지 않은 때가 있으면 늘 사용됐다고 하지 않는다 — %s', async (_, rule, words, unsure) => {
  const [report, ...rest] = HEALTH.docs;
  answers['/api/again?'] = feed([]);
  answers['/api/docs-health?'] = { ...HEALTH, rule_summary: { human_turns: 9 }, docs: [{ ...report, rule: { called_turns: 6, manual_turns: 4, held_turns: 5, hit_rate: 1, broad: false, ...rule } }, ...rest] };
  await open('/docs/7');
  expect(text('.docs-sum')).toContain(words ? `ui:docs-detail.${words}` : 'ui:docs-home.missed');
  await click('.docs-sum button');
  expect(text('.docs-sum li').split('|')).toEqual(['ui:docs-detail.counted-mine', ...(unsure ? ['ui:docs-detail.counted-compacted'] : [])]);
});

it('명령 이름만 적힌 규칙이면 세지 않는다고 적고, 고쳐 달라는 글도 물음표도 없다', async () => {
  const [report, ...rest] = HEALTH.docs;
  answers['/api/again?'] = feed([]);
  answers['/api/docs-health/docs/7/asks'] = { ...ASKS, missed: [], words: [] };
  answers['/api/docs-health?'] = { ...HEALTH, docs: [{ ...report, rule: { called_turns: 6, manual_turns: 0, held_turns: 0, hit_rate: null, broad: true } }, ...rest] };
  await open('/docs/7');
  expect(text('.docs-sum')).toContain('ui:docs-detail.broad-rule');
  expect(all('.docs-sum button, .again-paper')).toHaveLength(0);
});

it('사용되지 않은 때를 셀 수 없는 문서에는 물음표가 없다', async () => {
  answers['/api/again?'] = feed([]);
  await open('/docs/8');
  expect(text('.docs-sum')).toContain('ui:docs-detail.no-rule');
  expect(all('.docs-sum button')).toHaveLength(0);
});

it('한눈에서 칸을 누르면 그날로 열린다', async () => {
  await openDoc('/docs');
  await click('.docs-row[data-fix] [data-cell="5"]');
  expect(here).toBe('/docs/7?day=2027-03-06');
});

it('넣을 만한 말을 누르면 그 낱말이 든 지난 말이 나오고, 안 불린 때면 그렇다고 적는다', async () => {
  const found = (id: string, turnId: string, day: string) => ({ id, turnId, sessionId: 's', at: at(day), kind: 'mine', name: null, project: null, projectAliasNo: null, text: '분기 매출 정리해 줘', cut: false, mark: [3, 2], path: null });
  answers['/api/find'] = { from: 0, filling: false, project: null, next: null, rows: [found('a', 'm1', '2027-03-05'), found('b', 'x', '2027-03-04'), found('old', 'y', '2027-02-04')], days: [{ day: '2027-03-05', n: 1 }, { day: '2027-03-04', n: 1 }, { day: '2027-02-04', n: 1 }] };
  await openDoc();
  await click('.docs-words button', '매출');
  await settle(300);
  expect(all('.again-hit')).toHaveLength(2);
  expect(text('.again-hit mark')).toBe('매출|매출');
  expect(text('.again-hit').split('ui:docs-detail.was-missed')).toHaveLength(2);
  await click('section > button', 'ui:docs-detail.copy-desc');
  expect(navigator.clipboard.writeText).toHaveBeenCalledWith('보고서를 쓴다 매출');
  await click('.docs-words button', '매출');
  expect(text('.again-hit .again-text')).toContain('ui:docs-detail.ask-gone');
});

it('고쳐 달라는 글에 경로와 지금 설명과 안 불린 부탁이 있고, 첫 줄은 또 한 말로 세지 않는 줄이다', async () => {
  for (const lang of ['ko', 'en', 'ja', 'zh']) {
    const words = (await import(`../../../../locales/${lang}/ui.json`)).default as Record<string, string>;
    const t = (key: string, vars: Record<string, unknown> = {}): string => words[key.slice(3)]!.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k]));
    const plain = { input: (s: string | null | undefined) => s ?? '', path: (s: string | null | undefined) => s ?? '' };
    const out = docRequest(t, plain, { path: '/w/report.md', asks: ASKS });
    expect(AGAIN_ASK_OPENERS).toContain(out.split('\n')[0]);
    for (const part of ['/w/report.md', '보고서를 쓴다', '- 분기 매출 정리해 줘']) expect(out).toContain(part);
  }
});

it('앞뒤 7일은 뒤가 다 찬 마지막 고친 날로 견주고, 앞에 쓴 일이 적으면 견주지 않는다', () => {
  const weave = (edited: number[], cells: Array<number | null> = Array(30).fill(1)): WeaveRow => ({ key: 'skill:a', name: 'a', id: 1, path: null, cells, days: 30, missed: null, missedCells: null, state: 'used', calls: 0, last: null, renamed: null, edited });
  expect(sidesOf(weave([]))).toBeNull();
  expect(sidesOf(weave([10, 27]))).toMatchObject({ cell: 10, state: 'ready', of: 'calls', before: 7, after: 7 });
  expect(sidesOf(weave([27]))).toMatchObject({ cell: 27, state: 'soon' });
  expect(sidesOf(weave([10], Array.from({ length: 30 }, (_, i) => (i > 10 ? 1 : 0))))).toMatchObject({ state: 'few' });
  expect(sidesOf(weave([10], Array.from({ length: 30 }, (_, i) => (i < 5 ? null : 3))))).toMatchObject({ state: 'few' });
});

it.each([['/docs/7', 'ui:docs-detail.edited-missed'], ['/docs/8', 'ui:docs-detail.edited']])('고치기 앞뒤의 제목은 세는 것을 따른다 %s', async (path, title) => {
  answers['/api/picture/docs'] = { ...DAYS, docs: DAYS.docs.map((d) => ({ ...d, edited: ['2027-03-12'] })) };
  answers['/api/docs-health/docs/8/asks'] = ASKS;
  answers['/api/docs-health/docs/8/runs'] = { runs: 0, guessed: 0, weight: 0, models: [] };
  await openDoc(path);
  expect(all('.docs-cols h2').map((e) => e.firstChild!.textContent)).toContain(title);
});

it('지워진 사본의 번호면 지금 번호로 옮기고, 모르는 번호면 지금 없는 문서라고 적는다', async () => {
  answers['/api/docs-health/docs/70/name'] = { kind: 'skill', name: 'report' };
  await openDoc('/docs/70');
  expect([here, text('h1')]).toEqual(['/docs/7', 'report']);
  await act(async () => root.unmount());
  root = createRoot(container);
  await open('/docs/71');
  expect(text('h1')).toBe('ui:docs-home.gone');
});

it('막힌 것은 어느 대화였는지와 그다음에 됐는지가 먼저고, 원문과 명령은 펼치면 나온다', async () => {
  const hit = { at: at('2027-03-25'), sessionId: 's', name: '보고서 고쳐 줘', alias_no: 1, turnId: 't', cell: 24, did: 'cat a.md', next: null, text: 'Exit code 2\nno such file' };
  answers['/api/again?'] = feed([row('a')]);
  answers['/api/again/one'] = { row: row('a'), hits: [hit, { ...hit, at: hit.at + 1, name: null, next: { at: hit.at + 9, did: 'cat b.md', failed: false } }], kinds: [], ask: null } satisfies Partial<Record<keyof AgainOne, unknown>>;
  await open('/docs?again=a');
  expect(text('.again-talk')).toBe('보고서 고쳐 줘|ui:talks.file.no-ask');
  expect(text('.again-hit summary')).toBe('ui:again.next-none|ui:again.next-ok');
  expect(text('.again-hit details pre')).toBe('Exit code 2\nno such file|cat a.md|Exit code 2\nno such file|cat a.md|cat b.md');
  expect(text('.again-band + .again-axis .now')).toBe('ui:again.today');
});

it('오른쪽 클릭으로 문서의 줄은 경로를, 요청의 줄은 번호를 복사한다. 가리는 중에는 없다', async () => {
  const copies = (s: string): Array<string | undefined> => all(s).map((e) => e.dataset.copyPath ?? e.dataset.copyId);
  await openDoc('/docs');
  await click('.docs-fold', 'docs-home.fold');
  expect(copies('.docs-row')).toEqual(['/w/report.md', '/w/idle.md', '/w/unread.md']);
  await click('.docs-open', 'report');
  expect(copies('.again-hit')).toEqual(['m1', 'm2']);
  await act(async () => setPrivacyMask(true));
  expect(all('.again-hit')).toHaveLength(2);
  expect(all('[data-copy-path], [data-copy-id]')).toHaveLength(0);
});

it('이름을 가리면 줄의 코드에도 원래 이름이 남지 않는다', async () => {
  await open('/docs');
  const code = (): string => all('.docs-row').map((e) => e.outerHTML).join('');
  expect(code()).toContain('report');
  await act(async () => setPrivacyMask(true));
  expect(code()).not.toContain('report');
});

it.each(['/docs/fix', '/docs/tools', '/docs/tools/Bash', '/docs/never/skill%3Acopied'])('옛 묶음의 주소 %s 는 한눈으로 간다', async (old) => {
  await open(old);
  expect(here).toBe('/docs');
  expect(text('.docs-row')).toContain('report');
});

it('이름이 같은 문서만 곁에 프로젝트를 적고, 프로젝트도 같으면 경로를 적는다', () => {
  const docs = (...paths: string[]) => paths.map((path) => ({ name: path.split('/').at(-1)!, path }));
  expect(docPlaces(docs('/Users/me/shop/CLAUDE.md', '/Users/me/.claude/CLAUDE.md', '/Users/me/shop/.claude/rules/shell.md'))).toEqual(['shop', '~/.claude', null]);
  expect(docPlaces(docs('/Users/me/shop/.claude/rules/shell.md', '/Users/me/blog/.claude/rules/a/shell.md'))).toEqual(['shop', 'blog']);
  expect(docPlaces(docs('/Users/me/shop/CLAUDE.md', '/Users/me/shop/.claude/CLAUDE.md', '/Users/me/blog/CLAUDE.md'))).toEqual(['~/shop/CLAUDE.md', '~/shop/.claude/CLAUDE.md', 'blog']);
  expect(docPlaces(docs('/Users/me/CLAUDE.md', '/Users/me/.claude/CLAUDE.md', '/Users/me/shop/CLAUDE.md'))).toEqual(['~', '~/.claude', 'shop']);
});

it('문서를 고르는 목록에서 「CLAUDE.md」 둘이 다르게 읽힌다. 이름을 가리면 곁의 말도 없다', async () => {
  answers['/api/again?'] = feed([row('a')]);
  answers['/api/again/one'] = { row: row('a'), kinds: [], ask: null, hits: [] };
  answers['/api/again/docs'] = [{ name: 'CLAUDE.md', path: '/Users/me/shop/CLAUDE.md', changed: at('2027-03-25') }, { name: 'CLAUDE.md', path: '/Users/me/blog/CLAUDE.md', changed: at('2027-03-24') }];
  await open('/docs?again=a');
  await click('.again-acts button', 'ui:again.word.added');
  const names = (): string[] => all('.again-pick button > :first-child').map((e) => e.textContent!);
  expect(names()).toEqual(['CLAUDE.mdshop', 'CLAUDE.mdblog']);
  act(() => setPrivacyMask(true));
  expect(names()).toEqual(['ui:privacy.path', 'ui:privacy.path']);
});

it('에이전트 문서에는 최근 30일의 실행이 나온다. 답이 올 때까지 아래도 함께 기다린다', async () => {
  const runs = { runs: 5, guessed: 2, weight: 400, models: [{ model: 'claude-haiku-5-5', runs: 4, weight: 300 }, { model: null, runs: 1, weight: 100 }] };
  answers['/api/docs-health/docs/8/asks'] = ASKS;
  answers['/api/docs-health/docs/8/runs'] = runs;
  let come = (): void => {};
  const held = new Promise<void>((done) => { come = done; });
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => { if (input.endsWith('/runs')) await held; return real(input, init); }));
  await openDoc('/docs/8');
  expect(all('.docs-runs, .docs-cols')).toHaveLength(0);
  come();
  await settle();
  expect(all('.docs-runs ~ .docs-cols')).toHaveLength(1);
  expect(all('.docs-runs li > span > b').map((b) => b.textContent).filter(Boolean)).toEqual(['Haiku 5.5', 'ui:today.unknown']);
  expect(all('.docs-runs .meter b').map((b) => b.style.width)).toEqual(['75%', '25%']);
  expect(all('.docs-runs li > span > b + span').map((b) => b.textContent)).toEqual(['ui:panels.times · 300', 'ui:panels.times · 100']);
  expect(text('.docs-runs')).toContain('ui:docs-detail.runs-guessed');
});

it('사용된 적 없는 문서도 오른쪽 칸에 제목이 먼저 선다', async () => {
  answers['/api/docs-health/docs/8/asks'] = { ...ASKS, missed: [], called: [] };
  answers['/api/docs-health/docs/8/runs'] = { runs: 0, guessed: 0, weight: 0, models: [] };
  await openDoc('/docs/8');
  const right = all('.docs-cols').at(-1)!.lastElementChild!.querySelector('section')!;
  expect([...right.children].map((e) => e.textContent)).toEqual(['ui:docs-detail.asks-called', 'ui:docs-detail.asks-none']);
});

it('스킬 문서에는 실행이 나오지 않는다', async () => {
  await openDoc();
  expect([all('.docs-cols').length, all('.docs-runs').length]).toEqual([1, 0]);
});

it.each([[{ runs: 0, guessed: 0, weight: 0, models: [] }, 'ui:docs-detail.runs-none'], [null, 'ui:panels.broken']])('실행이 없거나 못 읽었으면 그렇게 적고 아래는 보인다 %#', async (runs, say) => {
  answers['/api/docs-health/docs/8/asks'] = ASKS;
  answers['/api/docs-health/docs/8/runs'] = runs;
  await openDoc('/docs/8');
  expect(text('.docs-runs p')).toContain(say);
  expect(all('.docs-runs ~ .docs-cols')).toHaveLength(1);
});
