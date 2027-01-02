/**
 * docs-panels.test.tsx — 「문서」의 패널. 값은 모두 지어냈고 번역을 읽지 않아 문구는 열쇠로 온다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { AgainRow, LoadedFile } from '@spyglass/types';
import { usePanelsStore } from '../../../components/panels/panels-store';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { initialSSEState, useSSEStore } from '../../../stores/sse-store';
import { useViewStore } from '../../../stores/view-store';
import { AgainPanel } from '../panels/AgainPanel';
import { groupTools, type SourcedTool } from '../panels/tool-groups';
import { LoadedPanel, LONG } from '../panels/LoadedPanel';
import { PairsPanel } from '../panels/PairsPanel';
import { ProjectsPanel } from '../panels/ProjectsPanel';
import { pairsOf, type Flow } from '../panels/pairs';

/** 주소의 앞머리마다 답. null 이면 실패다. */
let answers: Record<string, unknown>;
let urls: string[];
let copied: string | null;
let root: Root;
let host: HTMLElement;

const doc = (id: number, name: string) => ({ id, kind: 'skill', name, locations: [], calls: 0 });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  answers = { '/api/docs-health': { range: { from: 0, to: 1 }, rule_summary: {}, summary: {}, rules: [], rule_hits: [], copy_only_docs: [], docs: [doc(1, '보고서'), doc(2, '표')] } };
  urls = [];
  copied = null;
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    urls.push(decodeURIComponent(String(u)));
    const key = Object.keys(answers).filter((k) => String(u).startsWith(k)).sort((a, b) => b.length - a.length)[0];
    const data = key === undefined ? null : answers[key];
    return new Response(JSON.stringify({ success: data !== null, data }), { status: data === null ? 500 : 200 });
  }));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { copied = text; } } });
  useSSEStore.setState(initialSSEState);
  useViewStore.setState({ views: new Map() });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setPrivacyMask(false);
  vi.unstubAllGlobals();
});

const skill = (name: string) => ({ kind: 'skill' as const, name });
const edge = (a: string, b: string, turns: number, rel: Flow['edges'][number]['rel'] = 'same') => ({ key: `${rel}:${a}>${b}`, from: skill(a), to: skill(b), rel, turns });
const Where = (): ReactElement => <i id="where">{useLocation().pathname}</i>;
const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
const render = async (node: ReactElement, at = '/docs') => {
  await act(async () => { root.render(<MemoryRouter key={at + Math.random()} initialEntries={[at]}>{node}<Where /></MemoryRouter>); });
  await settle();
};
const click = async (el: Element | null | undefined) => {
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
};
const rows = () => [...host.querySelectorAll<HTMLElement>('.panel-fold > button')];
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.includes(text));
const where = () => host.querySelector('#where')!.textContent;

describe('함께 사용된 문서', () => {
  it('차례만 다른 이음은 한 짝으로 더하고, 다음 요청에서 이어진 것은 뺀다', () => {
    const flow = { edges: [edge('가', '나', 3), edge('나', '가', 2), edge('가', '다', 4, 'child'), edge('가', '라', 9, 'next'), edge('나', '라', 0)] };
    expect(pairsOf(flow).map((p) => [p.docs.map((d) => d.name).join('+'), p.turns, p.keys.length])).toEqual([['가+나', 5, 2], ['가+다', 4, 1]]);
    expect(pairsOf(flow, 'skill:나').map((p) => p.docs.map((d) => d.name))).toEqual([['나', '가']]);
  });

  it('여섯까지 보이고, 짝을 누르면 그 요청들이 펴지며 거기서 대화로 간다', async () => {
    answers['/api/docs-health/flow'] = { edges: [edge('보고서', '표', 8), ...Array.from({ length: 7 }, (_, i) => edge(`문서${i}`, '표', 7 - i))] };
    answers['/api/docs-health/flow/evidence'] = { total: 8, turns: Array.from({ length: 8 }, (_, i) => ({ session_id: 's1', turn_id: `t${i}`, at: 1000 + i, excerpt: `분기 보고서 ${i}` })) };
    await render(<PairsPanel />);
    expect(rows()).toHaveLength(6);
    expect(urls.some((u) => u.includes('evidence'))).toBe(false);
    await click(rows()[0]);
    expect(urls.at(-1)).toContain('key=same:보고서>표');
    expect(host.querySelectorAll('.panel-turns li')).toHaveLength(5);
    await click(host.querySelector('.panel-more'));
    expect(host.querySelectorAll('.panel-turns li')).toHaveLength(8);
    await click(host.querySelector('.panel-turns a'));
    expect(where()).toBe('/sessions/s1/all/t0');
  });

  it('문서 하나를 열어 두면 그 문서의 짝만, 없으면 없다고 한다', async () => {
    answers['/api/docs-health/flow'] = { edges: [edge('가', '나', 8), edge('표', '보고서', 2)] };
    await render(<PairsPanel />, '/docs/1');
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('보고서표')]);
    answers['/api/docs-health/flow'] = { edges: [edge('가', '나', 8)] };
    await render(<PairsPanel />, '/docs/1');
    expect(host.textContent).toContain('ui:docs-panels.pairs-none-doc');
  });

  it('이름을 가리면 요청의 글을 보이지 않는다', async () => {
    answers['/api/docs-health/flow'] = { edges: [edge('보고서', '표', 1)] };
    answers['/api/docs-health/flow/evidence'] = { total: 1, turns: [{ session_id: 's1', turn_id: 't1', at: 1000, excerpt: '비밀 계획' }] };
    setPrivacyMask(true);
    await render(<PairsPanel />);
    await click(rows()[0]);
    expect(host.querySelectorAll('.panel-turns li')).toHaveLength(1);
    expect(host.textContent).not.toContain('비밀 계획');
  });
});

const tool = (tool_name: string, call_count: number, error_count = 0, more: Partial<SourcedTool> = {}): SourcedTool => ({ tool_name, call_count, error_count, source: { kind: 'builtin', name: null }, ...more });

describe('반복되는 문제 모두와 도구', () => {
  const again = (id: string, over: Partial<AgainRow> = {}) => ({ id, kind: 'said', name: `말 ${id}`, tool: null, explain: null, times: 4, talks: 3, days: 3, stopped: false, door_at: null, hits: [], ...over });
  const feed = (rows: unknown[], away: unknown[] = []) => ({ asOf: 0, from: '2027-03-01', to: '2027-03-30', recorded_from: '2027-01-01', filling: false, rows, away });

  it('해결된 것과 제외한 것은 접어 두고, 줄을 누르면 그 상세로 간다', async () => {
    answers['/api/again'] = feed([again('a'), again('b', { stopped: true })], [again('c')]);
    answers['/api/tool-stats'] = [];
    await render(<AgainPanel />);
    expect([...host.querySelectorAll('.panel-turns li')].map((li) => li.textContent)).toEqual([expect.stringContaining('말 a')]);
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('ui:again.stopped-n'), expect.stringContaining('ui:again.away-n')]);
    await click(rows()[0]);
    expect(host.textContent).toContain('말 b');
    await click(host.querySelector('.panel-turns a'));
    expect(where()).toBe('/docs');
  });

  it('도구는 기본, 스킬과 에이전트, 서비스로 묶는다. 몇 번 안 쓴 도구는 실패율이 커도 뒤다', () => {
    const list = [tool('Read', 100, 1), tool('Edit', 100, 20), tool('NotebookEdit', 1, 1), tool('Skill(commit)', 5), tool('mcp__calendar__list', 9, 0, { source: { kind: 'mcp', name: 'calendar' } }), tool('Glob', 0)];
    expect(groupTools(list, 'fails').map((g) => [g.key, g.tools.map((r) => r.tool_name), g.failures])).toEqual([
      ['builtin', ['Edit', 'Read', 'NotebookEdit'], 22], ['docs', ['Skill(commit)'], 0], ['service:calendar', ['mcp__calendar__list'], 0],
    ]);
    expect(groupTools([tool('Read', 9, 0, { p50_duration_ms: 10 }), tool('Bash', 2, 0, { p50_duration_ms: 900 })], 'time')[0]!.tools[0]!.tool_name).toBe('Bash');
  });

  it('도구를 펴고 실패한 요청을 펴야 그 요청을 읽는다', async () => {
    answers['/api/again'] = feed([]);
    answers['/api/tool-stats'] = [tool('Edit', 100, 20)];
    answers['/api/tool-stats/turns'] = [{ sessionId: 's1', turnId: 't1', at: 1000, text: '장바구니 고쳐 줘', project: null }];
    await render(<AgainPanel />);
    const open = (text: string) => click(rows().find((r) => r.textContent!.includes(text)));
    await open('ui:docs-panels.tools-builtin');
    await open('Edit');
    expect(urls.some((u) => u.includes('/turns'))).toBe(false);
    await open('ui:docs-panels.turns-failed');
    expect(urls.filter((u) => u.includes('/turns'))).toEqual(['/api/tool-stats/turns?tool=Edit&failed=1']);
    await click(host.querySelector('.panel-turns a'));
    expect(where()).toBe('/sessions/s1/all/t1');
  });

  it.each([[0, false], [1200, true]])('토큰이 기록에 없으면 토큰의 줄도 차례도 없다: %i', async (total_tokens, shown) => {
    answers['/api/again'] = feed([]);
    answers['/api/tool-stats'] = [tool('Edit', 100, 20, { total_tokens }), tool('Read', 50, 0, { total_tokens: 0 })];
    await render(<AgainPanel />);
    await click(button('ui:docs-panels.order-fails'));
    const orders = [...document.querySelectorAll('[role=menuitemradio]')].map((e) => e.textContent);
    expect(orders.includes('ui:docs-panels.order-tokens')).toBe(shown);
    expect(orders).toHaveLength(shown ? 3 : 2);
    const open = (text: string) => click(rows().find((r) => r.textContent!.includes(text)));
    await open('ui:docs-panels.tools-builtin');
    await open('Edit');
    expect(host.textContent!.includes('ui:docs-panels.tool-tokens')).toBe(shown);
  });

  it('도구를 못 읽어도 위의 목록은 보인다', async () => {
    answers['/api/again'] = feed([again('a')]);
    answers['/api/tool-stats'] = null;
    await render(<AgainPanel />);
    expect(host.textContent).toContain('말 a');
    expect(host.textContent).toContain('ui:unread.head');
  });
});

describe('프로젝트별 비교', () => {
  const row = (project: string, called: number, rule_miss: number, has_rule = true) => ({ project, called, rule_miss, recall_miss: 0, judged_miss: 0, human_turns: 10, has_rule });
  const ask = (turnId: string, project: string | null) => ({ sessionId: 's1', turnId, at: 1000, text: `글 ${turnId}`, project });

  it('안 사용된 때가 많은 프로젝트부터. 펴면 그 프로젝트의 것만 나오고, 규칙이 없으면 알린다', async () => {
    answers['/api/docs-health/docs/1/projects'] = { rows: [row('블로그', 5, 0), row('쇼핑몰', 2, 3, false), row('안 씀', 0, 0)] };
    answers['/api/docs-health/docs/1/asks'] = { description: null, missed: [ask('t1', '쇼핑몰'), ask('t2', '블로그')], called: [], words: [] };
    await render(<ProjectsPanel />, '/docs/1');
    expect([...host.querySelectorAll('.panel-fold')].map((r) => r.textContent)).toEqual([expect.stringContaining('쇼핑몰'), expect.stringContaining('블로그')]);
    await click(rows()[0]);
    expect(host.textContent).toContain('ui:docs-panels.projects-no-rule');
    expect([...host.querySelectorAll('.panel-turns li')].map((li) => li.textContent)).toEqual([expect.stringContaining('글 t1')]);
  });

  it('모든 프로젝트에 규칙이 없으면 맨 아래에 한 번만 알린다', async () => {
    answers['/api/docs-health/docs/1/projects'] = { rows: [row('블로그', 5, 0, false), row('쇼핑몰', 2, 0, false), row('메모', 1, 0, false)] };
    await render(<ProjectsPanel />, '/docs/1');
    expect(host.textContent!.split('ui:docs-panels.projects-no-rule')).toHaveLength(2);
    expect(host.querySelector('.panel-fold:last-of-type ~ .panel-say')?.textContent).toBe('ui:docs-panels.projects-no-rules');
  });

  it('프로젝트를 모르는 대화의 것도 한 줄로 내고, 펴면 그 요청이 나온다. 규칙이 없다고는 하지 않는다', async () => {
    answers['/api/docs-health/docs/1/projects'] = { rows: [row('블로그', 5, 1), row('', 2, 3, false)] };
    answers['/api/docs-health/docs/1/asks'] = { description: null, missed: [ask('t1', '블로그'), ask('t2', null), ask('t3', '')], called: [], words: [] };
    await render(<ProjectsPanel />, '/docs/1');
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('ui:docs-panels.projects-unknown'), expect.stringContaining('블로그')]);
    await click(rows()[0]);
    expect([...host.querySelectorAll('.panel-turns li')].map((li) => li.textContent)).toEqual([expect.stringContaining('글 t2'), expect.stringContaining('글 t3')]);
    expect(host.textContent).not.toContain('ui:docs-panels.projects-no-rule');
  });

  it('문서를 안 열었으면 읽지 않고, 프로젝트가 하나면 비교할 것이 없다고 한다', async () => {
    await render(<ProjectsPanel />);
    expect(host.textContent).toContain('ui:docs-panels.projects-pick');
    expect(urls.some((u) => u.includes('/projects'))).toBe(false);
    answers['/api/docs-health/docs/1/projects'] = { rows: [row('쇼핑몰', 2, 3)] };
    await render(<ProjectsPanel />, '/docs/1');
    expect(host.textContent).toContain('ui:docs-panels.projects-one');
  });
});

describe('항상 포함되는 문서', () => {
  const file = (path: string, bytes: number | null, sessions = 1): LoadedFile => ({ path, bytes, sessions, since: 1000, recent: [{ sessionId: 's9', at: 2000 }] });

  it('큰 것부터 세우고, 너무 큰 것만 표시하고, 크기를 모르는 파일은 세우지 않는다', async () => {
    answers['/api/instructions/at-start'] = [file('/w/shop/gone.md', null, 9), file('/w/shop/CLAUDE.md', 100), file('/w/blog/CLAUDE.md', LONG + 1)];
    await render(<LoadedPanel />);
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('blog/CLAUDE.md'), expect.stringContaining('shop/CLAUDE.md')]);
    expect(rows().map((r) => r.querySelector('.meter')?.hasAttribute('data-long') ?? null)).toEqual([true, false]);
  });

  it('남은 것이 하나면 접지 않고, 둘부터 접는다', async () => {
    const files = (n: number): LoadedFile[] => Array.from({ length: n }, (_, i) => file(`/w/p${i}/CLAUDE.md`, 100 + i));
    answers['/api/instructions/at-start'] = files(7);
    await render(<LoadedPanel />);
    expect(rows()).toHaveLength(7);
    expect(button('ui:again.hits-more')).toBeUndefined();
    answers['/api/instructions/at-start'] = files(8);
    await render(<LoadedPanel />);
    expect(rows()).toHaveLength(6);
    await click(button('ui:again.hits-more'));
    expect(rows()).toHaveLength(8);
  });

  it('펴면 파일의 자리를 복사하고 그 파일을 읽은 대화로 간다. 가리면 복사하지 못한다', async () => {
    answers['/api/instructions/at-start'] = [file('/w/shop/CLAUDE.md', 100)];
    await render(<LoadedPanel />);
    await click(rows()[0]);
    await click(button('ui:docs-panels.copy-path'));
    expect(copied).toBe('/w/shop/CLAUDE.md');
    await act(async () => { setPrivacyMask(true); });
    expect(button('ui:docs-panels.copy-path')).toBeUndefined();
    expect(host.textContent).not.toContain('shop');
    await click(host.querySelector('.panel-turns a'));
    expect(where()).toBe('/sessions/s9');
  });

  it('크기가 하나도 없으면 세우지 않고, 직접 고른 사람에게는 그렇다고 적는다. 못 읽은 것과는 가른다', async () => {
    answers['/api/instructions/at-start'] = [file('/w/shop/CLAUDE.md', null)];
    usePanelsStore.setState({ on: {} });
    await render(<LoadedPanel />);
    expect(host.querySelector('[data-nothing]')).not.toBeNull();
    expect(host.textContent).not.toContain('ui:');
    usePanelsStore.setState({ on: { docs: ['load'] } });
    await render(<LoadedPanel />);
    expect(host.textContent).toContain('ui:panels.load-none');
    answers['/api/instructions/at-start'] = null;
    await render(<LoadedPanel />);
    expect(host.textContent).toContain('ui:unread.head');
  });
});
