/**
 * doc-flow.test.tsx — 문서 상세의 「앞뒤로 사용된 문서」
 *
 * 서버가 준 수를 그대로 그리는지, 그림 없이도 읽히고 눌리는지, 늦어도 먼저 선 것이 밀리지 않는지 본다. 값은 모두 지어낸 것이다.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import type { DocAround, DocNear } from '@spyglass/types';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { DocsScreen } from '../DocsScreen';
import { flowShape, ROW } from '../doc-flow-shape';

vi.mock('react-i18next', async (real) => ({
  ...(await real<object>()),
  useTranslation: () => ({ t: (k: string, v?: Record<string, unknown>) => `${k.replace('ui:', '')}${v?.of === undefined ? '' : ` of=${v.of}`}${v?.n === undefined ? '' : ` n=${v.n}`}${v?.names === undefined ? '' : ` ${v.names}`}`, i18n: { language: 'ko' } }),
}));

const near = (name: string, turns: number, key = `then:skill:report>skill:${name}`): DocNear => ({ kind: 'skill', name, key, turns });
const around = (over: Partial<DocAround> = {}): DocAround => ({ turns: 20, before: { docs: [], rest: null }, after: { docs: [], rest: null }, once: [], unordered: [], ...over });
const doc = (id: number, name: string) => ({ id, name, kind: 'skill', real_path: `/w/${name}.md`, locations: [], has_description: true, calls: 3, auto_invocable: true, rule: null });
const HEALTH = { range: { from: 0, to: 1 }, rule_summary: {}, summary: {}, rules: [], rule_hits: [], copy_only_docs: [], uses: [], docs: [doc(7, 'report'), doc(8, 'chart'), doc(9, 'notes')] };
const DAYS = { from: '2027-03-01', to: '2027-03-30', docs: [{ name: 'report', kind: 'skill', days: [{ date: '2027-03-02', calls: 3 }], edited: [] }] };
const turn = (i: number) => ({ session_id: 's', turn_id: `t${i}`, at: new Date('2027-03-02T10:00:00').getTime() + i, project: null, excerpt: `매출 정리 ${i}` });

let container: HTMLDivElement;
let root: Root;
let here = '';
let back: () => void = () => undefined;
let asked: string[];
let answers: Record<string, unknown>;
const all = (s: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(s)];
const text = (s: string): string => all(s).map((e) => e.textContent).join('|');
const settle = (ms = 10): Promise<void> => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (el: Element | undefined): Promise<void> => { await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await settle(); };
const button = (has: string): HTMLElement | undefined => all('.docs-flow button').find((b) => `${b.textContent} ${b.getAttribute('aria-label')}`.includes(has));
function Spy(): null { const l = useLocation(); const go = useNavigate(); here = l.pathname; back = () => go(-1); return null; }
const open = async (pairs: unknown): Promise<void> => {
  answers['/api/docs-health/pairs'] = pairs;
  await act(async () => root.render(<MemoryRouter initialEntries={['/docs/7']}><Spy /><Routes><Route path="/docs/*" element={<DocsScreen />} /><Route path="*" element={null} /></Routes></MemoryRouter>));
  await settle();
};
const COMPUTING = Symbol('computing');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  asked = [];
  answers = { '/api/picture/docs': DAYS, '/api/docs-health?': HEALTH, '/api/docs-health/docs/7/name': { kind: 'skill', name: 'report' } };
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    asked.push(input);
    const data = answers[Object.keys(answers).find((k) => `${input}?`.startsWith(k)) ?? ''];
    if (data === COMPUTING) return new Response(JSON.stringify({ success: true, status: 'computing', retry_after_ms: 50 }), { status: 202 });
    return data === undefined ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ success: true, data }));
  }));
  useViewStore.setState({ views: new Map() });
  localStorage.clear();
  useSSEStore.setState({ againMoves: 0 });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); act(() => setPrivacyMask(false)); });

const FULL = around({
  before: { docs: [near('chart', 9, 'then:skill:chart>skill:report')], rest: null },
  after: { docs: [near('notes', 6), near('gone', 3)], rest: { docs: [near('memo', 2), near('slide', 2)], turns: 3 } },
  once: [near('plan', 1), near('mail', 1)], unordered: [near('tone', 4, 'with:skill:report~skill:tone')],
});

describe('그림', () => {
  it('서버가 준 수를 그대로 적고, 물길마다 낭독되는 단추가 하나 있다', async () => {
    await open(FULL);
    expect(asked).toContain('/api/docs-health/pairs?doc=skill%3Areport');
    expect(text('.docs-flow-side h3, .docs-flow-mid b')).toBe('docs-flow.before|docs-flow.this|docs-flow.after');
    expect(text('.docs-flow-name')).toBe('chart|notes|gone|docs-flow.rest n=2');
    // 나머지는 겹친 요청을 한 번만 센 3 이다. 더한 4 가 아니다.
    expect(text('.docs-flow-n')).toBe('docs-flow.n n=9|docs-flow.n n=6|docs-flow.n n=3|docs-flow.n n=3');
    expect(all('.docs-flow-n').map((b) => b.getAttribute('aria-label'))).toEqual(['chart, docs-flow.before-tip of=20 n=9', 'notes, docs-flow.after-tip of=20 n=6', 'gone, docs-flow.after-tip of=20 n=3', 'docs-flow.rest n=2, docs-flow.after-tip of=20 n=3']);
    expect(all('.docs-flow svg').every((s) => s.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(text('.docs-flow-line')).toBe('docs-flow.once n=2 plan, mail|docs-flow.unordered n=1');
  });

  it('한쪽이 비면 그쪽 이름을 적지 않고, 한 번씩만 이어졌으면 그리지 않는다', async () => {
    await open(around({ after: FULL.after }));
    expect(text('.docs-flow-side h3')).toBe('docs-flow.after');
    await act(async () => root.unmount());
    root = createRoot(container);
    await open(around({ once: FULL.once }));
    expect(all('.docs-flow-map')).toHaveLength(0);
    expect(text('.docs-flow-line')).toBe('docs-flow.once n=2 plan, mail');
  });

  it('이어진 것이 없으면 한 줄이다', async () => {
    await open(around());
    expect(text('.docs-flow')).toBe('docs-panels.pairs-none-doc');
  });
});

describe('누르기', () => {
  it('수나 물길을 누르면 그 요청들이 나오고, 다시 누르면 닫힌다', async () => {
    answers['/api/docs-health/flow/evidence'] = { total: 2, turns: [turn(1), turn(2)] };
    await open(FULL);
    await press(button('notes, '));
    expect(asked.at(-1)).toBe('/api/docs-health/flow/evidence?key=then%3Askill%3Areport%3Eskill%3Anotes&limit=100');
    expect(button('notes, ')!.getAttribute('aria-expanded')).toBe('true');
    expect(all('.docs-flow-open .again-hit')).toHaveLength(2);
    expect(text('.docs-flow-open')).not.toContain('recent-only');
    await press(all('.docs-flow-wide path')[1]);
    expect(all('.docs-flow-open')).toHaveLength(0);
  });

  it('100개를 넘으면 최근 것만이라고 적는다', async () => {
    answers['/api/docs-health/flow/evidence'] = { total: 140, turns: Array.from({ length: 100 }, (_, i) => turn(i)) };
    await open(FULL);
    await press(button('chart, '));
    expect(text('.docs-flow-open')).toContain('docs-panels.recent-only n=100');
  });

  it('이름을 누르면 그 문서가 가운데로 오고, 뒤로 가면 앞의 문서다. 지금 없는 문서는 눌리지 않는다', async () => {
    await open(FULL);
    expect(all('.docs-flow-side .docs-flow-name').map((e) => e.tagName)).toEqual(['BUTTON', 'BUTTON', 'SPAN', 'SPAN']);
    await press(all('.docs-flow-side button.docs-flow-name')[1]);
    expect(here).toBe('/docs/9');
    expect(text('h1')).toBe('notes');
    expect(asked).toContain('/api/docs-health/pairs?doc=skill%3Anotes');
    await act(async () => back());
    await settle();
    expect(text('h1')).toBe('report');
  });

  it.each([['docs-flow.rest', ['memo', 'slide']], ['docs-flow.once', ['plan', 'mail']], ['docs-flow.unordered', ['tone']]])('%s 를 누르면 문서와 수가 펴지고, 수를 누르면 요청이 나온다', async (line, names) => {
    answers['/api/docs-health/flow/evidence'] = { total: 1, turns: [turn(1)] };
    await open(FULL);
    await press(button(line));
    expect(text('.docs-flow-names .docs-flow-name')).toBe(names.join('|'));
    await press(all('.docs-flow-names .docs-flow-n')[0]);
    expect(all('.docs-flow-names .again-hit')).toHaveLength(1);
  });
});

describe('늦거나 못 읽을 때', () => {
  it('세는 중이면 이름과 그 글을 먼저 보이고, 그림의 아래는 그림이 선 뒤에 세운다', async () => {
    answers['/api/docs-health?'] = COMPUTING;
    await open(COMPUTING);
    expect(text('h1')).toBe('report');
    await settle(350);
    expect(text('.docs-around [role=status]')).toBe('docs-flow.waiting');
    answers['/api/docs-health?'] = HEALTH;
    await settle(1800);
    // 그림의 높이를 아직 모르니 그 아래를 세우지 않는다. 세우면 그림이 올 때 밀린다.
    expect(all('.docs-sum')).toHaveLength(1);
    expect(all('.docs-cols')).toHaveLength(0);
    answers['/api/docs-health/pairs'] = FULL;
    await settle(2000);
    expect(all('.docs-flow-map, .docs-cols')).toHaveLength(2);
  });

  it('요청의 목록이 늦으면 그 답까지 온 뒤에 아래를 세운다. 먼저 선 파일의 자리가 밀리지 않는다', async () => {
    answers['/api/docs-health/docs/7/asks'] = COMPUTING;
    await open(FULL);
    await settle(350);
    expect(all('.docs-flow-map')).toHaveLength(1);
    expect(all('.docs-cols')).toHaveLength(0);
    answers['/api/docs-health/docs/7/asks'] = { description: '보고서를 쓴다', missed: [], called: [], words: [] };
    await settle(1800);
    expect(all('.docs-cols')).toHaveLength(1);
  });

  it('요청의 목록을 다시 읽는 동안에도 먼저 선 것은 그대로다', async () => {
    await open(FULL);
    const file = all('.docs-cols section').at(-2)!;
    answers['/api/docs-health/docs/7/asks'] = COMPUTING;
    await press(all('.docs-cols button').find((b) => b.textContent === 'now.down.button'));
    expect(file.isConnected).toBe(true);
  });

  it('날짜 줄의 자리는 늦게 오든 곧 오든 같다. 그래서 그림의 제목이 늘 같은 곳에 선다', () => {
    const css = readFileSync('src/features/docs/docs-flow.css', 'utf8');
    expect(css.match(/^.*\.docs-when\b.*$/gm)).toEqual(['.docs-when { display: flow-root; min-height: 108px; }']);
    // 빨간 줄이 있을 때 목록의 줄 높이(60)가 걸리면 그 자리를 넘는다.
    expect(readFileSync('src/features/docs/docs.css', 'utf8')).toMatch(/^\.docs \.docs-band, .*\{ min-height: 0;/m);
  });

  it('못 읽으면 없다고 하지 않고 다시 읽게 한다', async () => {
    await open(undefined);
    expect(text('.docs-flow')).toContain('unread.head');
    answers['/api/docs-health/pairs'] = FULL;
    await press(button('now.down.button'));
    expect(all('.docs-flow-map')).toHaveLength(1);
  });
});

it('이름을 가리면 글, 낭독 글, 올림 글 어디에도 이름이 없다', async () => {
  act(() => setPrivacyMask(true));
  answers['/api/docs-health/flow/evidence'] = { total: 1, turns: [turn(1)] };
  await open(FULL);
  await press(all('.docs-flow-n')[0]);
  await press(button('docs-flow.once'));
  expect(all('.docs-flow-names li')).toHaveLength(2);
  for (const name of ['chart', 'notes', 'memo', 'plan', 'tone', '매출']) expect(all('.docs-flow')[0]!.outerHTML.replace(/(then|with):[^"]*/g, '')).not.toContain(name);
});

it('「바로 다음」 「불렀다」 「때문에」와 「빠진 문서」는 네 언어 어디에도 없다', async () => {
  const never = { ko: /바로 다음|바로 앞|불렀|부른|때문|빠진/, en: /right (after|before)|\bnext\b|called|because|missing/i, ja: /直後|直前|呼び出|ため|欠け|不足/, zh: /紧接|下一|调用|因为|缺/ };
  for (const [lang, words] of Object.entries(never)) {
    const ui = (await import(`../../../../locales/${lang}/ui.json`)).default as Record<string, string>;
    const said = Object.entries(ui).filter(([k]) => k.startsWith('docs-flow.'));
    expect(said.length).toBeGreaterThanOrEqual(12);
    expect(said.filter(([, v]) => words.test(v))).toEqual([]);
  }
});

describe('물길의 모양', () => {
  const thick = (d: string): number => { const [, a] = /^M0 ([\d.-]+)/.exec(d)!; const [, b] = / 0 ([\d.-]+)Z$/.exec(d)!; return Number(b) - Number(a); };
  it('굵기는 수에 비례하고 양쪽의 눈금이 같으며, 가장 적은 것도 보인다', () => {
    const { before, after, height } = flowShape([20, 10], [5, 1]);
    expect([...before.wide, ...after.wide].map((d) => Math.round(thick(d) * 10) / 10)).toEqual([28, 14, 7, 2]);
    expect(height).toBe(2 * ROW);
  });
  it('모두 많아도 가운데 높이를 넘지 않는다', () => {
    const { after, height } = flowShape([], Array(6).fill(30));
    expect(after.wide.reduce((a, d) => a + thick(d), 0)).toBeLessThanOrEqual(height);
    expect(after.slim.reduce((a, s) => a + s.width, 0)).toBeLessThanOrEqual(24);
  });
});
