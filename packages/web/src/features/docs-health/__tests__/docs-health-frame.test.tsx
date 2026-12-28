/**
 * 문서 건강 — 틀은 그대로 두고 값만 채운다.
 *  - 한 번 본 문서·개요는 다시 열 때 첫 그림부터 지난 값이고, 스켈레톤으로 돌아가지 않는다.
 *  - 처음 여는 문서는 본문 스켈레톤에서 다 갖춘 본문으로 한 번만 바뀐다(5.0 칸을 거치거나 효과·비교가 나중에 끼어들지 않는다).
 *  - 요약 띠·손볼 문서는 읽는 동안에도 같은 상자를 쓴다.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { parseDocsHealth, useDocsHealth, type DocsHealth, type DocsHealthState } from '../../../lib/docs-health-api';
import { putView, useViewStore, viewKey } from '../../../stores/view-store';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { DocsHealthDetail, EXTRAS_WAIT_MS } from '../DocsHealthDetail';
import { DocsHealthCleanup } from '../DocsHealthCleanup';
import { DocsHealthOverview } from '../DocsHealthOverview';
import { DocsHealthFlowSection } from '../flow/DocsHealthFlowSection';
import { readFrameHeight, saveFrameHeight } from '../../../components/StableFrame';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const data = (): DocsHealth => parseDocsHealth(mergedData())!;
const ok = (d: unknown) => new Response(JSON.stringify({ success: true, status: 'ready', data: d }), { status: 200 });
const pendingCase = (id: string) => ({ turn_id: id, session_id: 's1', at: 1, excerpt: '푸시해 줘', excerpt_source: 'raw', score: 0.6, name_hit: true, overlap: ['푸시'], instead_tools: ['Bash'] });
const CASES = {
  doc_id: 11, auto_invocable: true, description_empty: false, human_turns: 46, human_turns_min: 20, direct_calls: 0,
  pending: [pendingCase('t1'), pendingCase('t2')],
  judged: [], rate: { called: 9, rule_miss: 2, recall_miss: 0, judged_miss: 0, misfire: 0, held: 0 },
  suggest: { add_words: ['푸시'], counter_words: [], missed_excerpts: [], counter_excerpts: [] }, description: '푸시할 때 쓴다',
};
const project = (name: string) => ({ project: name, called: 3, rule_miss: 1, recall_miss: 0, judged_miss: 0, human_turns: 40, has_rule: true });

/** 주소 조각마다 답을 손으로 푼다 — 답이 오는 순서를 정하려고. */
let answer: Record<'cases' | 'effect' | 'projects', (r: Response) => void>;
let container: HTMLElement;
let root: Root;
beforeEach(() => {
  useViewStore.setState({ views: new Map() });
  answer = {} as typeof answer;
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (init?.method) return Promise.resolve(ok({ ok: true }));
    return new Promise<Response>((resolve) => { answer[/(cases|effect|projects)/.exec(url)![1] as keyof typeof answer] = resolve; });
  }));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const q = (sel: string) => container.querySelector(sel);
const send = (k: keyof typeof answer, r: Response) => act(async () => { answer[k](r); await new Promise((f) => setTimeout(f, 0)); });
/** from·to 는 열 때마다 다르다(「최근 7일」의 끝은 늘 지금) — 지난 값은 기간의 이름으로 찾는다. */
const detail = (docId: number, to = 2): ReactElement => (
  <MemoryRouter><DocsHealthDetail data={data()} docId={docId} dateRange={{ from: 1, to }} rangeName="7d" onClose={() => {}} onOpenDoc={() => {}} /></MemoryRouter>
);
const open = (node: ReactElement) => act(() => root.render(node));
const reopen = (node: ReactElement) => { act(() => root.unmount()); root = createRoot(container); open(node); };

describe('문서 상세', () => {
  it('처음 열면 셋이 다 올 때까지 스켈레톤, 그다음 한 번에 — 5.0 칸을 거치지 않는다', async () => {
    open(detail(11));
    expect(q('.dhd-title h2')!.textContent).toBe('push'); // 이미 아는 머리는 바로
    expect(Object.keys(answer).sort()).toEqual(['cases', 'effect', 'projects']); // 나란히 읽는다
    await send('cases', ok(CASES));
    expect(q('.dhd-body-skel')).not.toBeNull();
    expect(container.textContent).not.toContain('ui:docs-health.detail.rate-label');
    await send('projects', ok({ rows: [project('hub'), project('toy')] }));
    expect(q('.dhd-body-skel')).not.toBeNull();
    await send('effect', new Response('', { status: 404 }));
    expect(q('.dhd-body-skel')).toBeNull();
    expect(q('[data-dh51="hit"]')).not.toBeNull();
    expect(container.querySelectorAll('.dhd-compare-table tbody tr')).toHaveLength(2);
  });

  it('효과 줄은 스켈레톤에도 본 화면에도 제때 불림 칸의 맨 아래에 있다', async () => {
    const last = (): Element | null => q('.dhd-body .dhd-sec')!.lastElementChild;
    open(detail(11));
    expect(q('.dhd-body-skel')).not.toBeNull();
    expect(last()!.matches('.dhd-fx-line[data-effect="loading"]')).toBe(true);
    await send('cases', ok(CASES));
    await send('projects', ok({ rows: [] }));
    await send('effect', new Response('', { status: 404 }));
    expect(q('.dhd-body-skel')).toBeNull();
    expect(last()!.matches('.dhd-fx-line')).toBe(true);
  });

  it('효과·비교가 늦으면 EXTRAS_WAIT_MS 까지만 기다린다', async () => {
    open(detail(11));
    vi.useFakeTimers();
    await act(async () => { answer.cases(ok(CASES)); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { await vi.advanceTimersByTimeAsync(EXTRAS_WAIT_MS - 1); });
    expect(q('.dhd-body-skel')).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(q('.dhd-body-skel')).toBeNull();
    expect(q('[data-dh51="judge"]')).not.toBeNull();
  });

  it('다시 열면 첫 그림부터 지난 값이고, 새 값이 와도 스켈레톤을 거치지 않는다', async () => {
    open(detail(11));
    await send('cases', ok(CASES));
    await send('projects', ok({ rows: [project('hub'), project('toy')] }));
    await send('effect', ok({ changed_at: null }));
    reopen(detail(11, 3));
    expect(q('.dhd-body-skel')).toBeNull();
    expect(q('.dhd-card')!.getAttribute('data-turn')).toBe('t1');
    expect(q('.dhd-compare-table')).not.toBeNull();
    await send('cases', ok({ ...CASES, pending: [pendingCase('t2')] }));
    expect(q('.dhd-body-skel')).toBeNull();
    expect(q('.dhd-card')!.getAttribute('data-turn')).toBe('t2');
  });

  it('판정한 사례는 다시 열어도 대기에 되살아나지 않는다', async () => {
    open(detail(11));
    await send('cases', ok(CASES));
    await send('projects', ok({ rows: [] }));
    await send('effect', new Response('', { status: 404 }));
    await act(async () => { (q('[data-action="judge"][data-value="yes"]') as HTMLElement).click(); });
    reopen(detail(11, 3));
    expect(q('.dhd-card')!.getAttribute('data-turn')).toBe('t2');
  });

  it('다시 열어 읽다 실패하면 카드를 둔 채 실패와 센 시각을 보인다 — 여는 것만으로 센 시각이 바뀌지 않는다', async () => {
    reopen(detail(11, 3));
    await send('cases', ok(CASES));
    await send('projects', ok({ rows: [] }));
    await send('effect', new Response('', { status: 404 }));
    expect(q('.dh-read-note .load-failed')).toBeNull();
    const old = Date.now() - 60_000;
    useViewStore.setState(({ views }) => ({ views: new Map([...views].map(([k, v]) => [k, { ...v, at: old }])) }));
    reopen(detail(11, 3));
    await send('cases', new Response('', { status: 500 }));
    expect(q('.dhd-card')).not.toBeNull();
    expect(q('.dh-read-note .load-failed')).not.toBeNull();
    expect(q('.dh-read-note .as-of')).not.toBeNull();
  });

  it('개요를 읽는 동안에도 머리·탭·본문 자리가 있다', () => {
    open(<MemoryRouter><DocsHealthDetail data={null} docId={11} dateRange={{}} onClose={() => {}} onOpenDoc={() => {}} renderFlow={() => null} /></MemoryRouter>);
    for (const sel of ['.dhd-title h2', '.dhd-path', '.dhd-tabs', '.dhd-body-skel .dhd-counts']) expect(q(sel), sel).not.toBeNull();
  });
});

describe('개요', () => {
  const state = (over: Partial<DocsHealthState>): DocsHealthState => ({ status: 'ready', data: data(), refreshing: false, refresh: () => {}, ...over });
  const show = (s: DocsHealthState, frameName?: string) => open(<MemoryRouter><DocsHealthOverview health={s} onOpenDoc={() => {}} frameName={frameName} /></MemoryRouter>);

  it('값이 와도 바깥 상자는 같은 요소이고, 요약 네 칸과 표 머리가 그대로다', () => {
    const frame = () => ({
      labels: [...container.querySelectorAll('.dh-cell-label')].map((e) => e.textContent),
      columns: container.querySelectorAll('.dh-row-head > *').length,
    });
    show(state({ status: 'loading', data: null }));
    const box = q('.dh-overview');
    const before = frame();
    expect(before.labels).toHaveLength(4);
    show(state({}));
    expect(q('.dh-overview')).toBe(box);
    expect(frame()).toEqual(before);
  });

  it('규칙 범위의 이름이 아무리 많아도 기준 줄은 한 줄이고, 전체는 툴팁에 있다', () => {
    const names = Array.from({ length: 35 }, (_, i) => `저장소-${i}`);
    const d = data();
    show(state({ data: { ...d, rules: names.map((n) => ({ ...d.rules[0]!, repo_root: `/repo/${n}` })) } }));
    expect(q('[data-basis="scope"] dd')!.getAttribute('data-tip')).toBe(names.join(', '));
    const css = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
    const rule = (sel: string): string => css.slice(css.indexOf(`\n${sel} {`)).split('}')[0]!;
    expect(rule('.dh-basis')).toMatch(/white-space: nowrap/);
    expect(rule('.dh-basis')).not.toMatch(/flex-wrap/);
    expect(rule('.dh-basis dd')).toMatch(/text-overflow: ellipsis/);
    expect(rule('.dh-fix > .dh-section-head')).toMatch(/flex-wrap: nowrap/);
  });

  it('정리 후보 머리는 읽는 동안과 값이 온 뒤에 같은 것들로 되어 있다', () => {
    const head = (): string[] => [...container.querySelectorAll('.dh-cleanup > summary > *')].map((e) => e.tagName);
    open(<DocsHealthCleanup data={null} />);
    const box = q('.dh-cleanup');
    const before = head();
    expect(before).toHaveLength(4);
    open(<DocsHealthCleanup data={data()} />);
    expect(q('.dh-cleanup')).toBe(box);
    expect(head()).toEqual(before);
  });

  it('다시 읽기 표시는 켜지고 꺼져도 자리를 차지한다', () => {
    show(state({ refreshing: true }));
    const line = q('.dh-refreshing')!;
    expect(line.getAttribute('data-on')).toBe('true');
    show(state({ refreshing: false }));
    expect(q('.dh-refreshing')).toBe(line);
    expect(line.getAttribute('data-on')).toBe('false');
  });

  const loading = (): DocsHealthState => state({ status: 'loading', data: null });
  const frame = () => q('[data-frame="docs-overview|hub"]') as HTMLElement;
  const base = data();
  const none = { ...base, rules: [], rule_hits: [], overview: { ...base.overview!, docs: [], ghost: [], cleanup: [] } };
  const again = (): void => { act(() => root.unmount()); root = createRoot(container); };

  it('높이를 모르는 첫 그림에서도 아래 목록을 막지 않는다', () => {
    show(loading(), 'hub');
    expect(frame().hasAttribute('data-hold')).toBe(false);
  });

  it('손볼 문서는 읽는 동안에도, 줄이 없거나 많아도 같은 칸 안에 있다', () => {
    const hit = base.rule_hits.find((h) => h.manual_turns > 0)!;
    const many = { ...base, rule_hits: Array.from({ length: 40 }, (_, i) => ({ ...hit, doc: `문서-${i}`, broad: false, auto_invocable: true })) };
    for (const s of [loading(), state({}), state({ data: many }), state({ data: { ...base, rule_hits: [] } })]) {
      show(s, 'hub');
      const box = q('.dh-fix-box')!;
      expect(container.querySelectorAll('.dh-fix-box')).toHaveLength(1);
      expect([...container.querySelectorAll('.dh-fix .dh-row, .dh-fix .dh-note')].every((e) => box.contains(e))).toBe(true);
    }
  });

  it('손볼 문서로 세지 않는 묶음은 머리에 이름과 수를 따로 적는다 — 요약 칸의 손볼 문서 수와 어긋나 보이지 않게', () => {
    const hit = base.rule_hits.find((h) => h.manual_turns > 0)!;
    const many = { ...base, rule_hits: Array.from({ length: 40 }, (_, i) => ({ ...hit, doc: `문서-${i}`, broad: i > 35, auto_invocable: true })) };
    show(state({ data: many }), 'hub');
    expect(q('.dh-section-head [data-broad-count]')!.getAttribute('data-broad-count')).toBe('4');
    expect(q('.dh-section-head [data-ghost-count]')!.getAttribute('data-ghost-count')).toBe(String(base.overview!.ghost.length));
    expect(container.querySelectorAll('[data-group="fix"] [data-doc]')).toHaveLength(36);
  });

  it('규칙 수는 내용으로 센다 — 저장소마다 되풀이된 줄은 하나, 다르게 적은 규칙은 따로', () => {
    const [push, gchat] = base.rules;
    const copies = ['/w/a', '/w/b'].map((root) => ({ ...push!, repo_root: root, source_file: `${root}/CLAUDE.md` }));
    const different = { ...push!, repo_root: '/w/c', signatures: ['git push', 'git send'] };
    show(state({ data: { ...base, rules: [push!, gchat!, ...copies] } }), 'hub');
    expect(q('[data-rule-count]')!.getAttribute('data-rule-count')).toBe('2');
    show(state({ data: { ...base, rules: [push!, gchat!, ...copies, different] } }), 'hub');
    expect(q('[data-rule-count]')!.getAttribute('data-rule-count')).toBe('3');
  });

  it('지난번 높이를 알면 읽는 동안 그 높이를 쓴다', () => {
    saveFrameHeight('docs-overview|hub', 612);
    show(loading(), 'hub');
    expect(frame().style.height).toBe('612px');
    show(state({}), 'hub');
    expect([frame().style.height, frame().style.minHeight]).toEqual(['', '612px']);
  });

  it('값이 있던 칸이 새 답에서 비거나 읽지 못해도 자리가 남는다', () => {
    for (const next of [state({ data: none }), state({ status: 'unreadable', data: null })]) {
      again();
      saveFrameHeight('docs-overview|hub', 612);
      show(loading(), 'hub');
      show(next, 'hub');
      expect(frame().style.minHeight).toBe('612px');
    }
  });

  it('읽지 못한 모습의 높이는 다음에 쓸 것으로 기억하지 않는다', () => {
    const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as never);
    saveFrameHeight('docs-overview|hub', 612);
    show(state({ status: 'unreadable', data: null }), 'hub');
    expect(readFrameHeight('docs-overview|hub')).toBe(612);
    show(state({}), 'hub');
    expect(readFrameHeight('docs-overview|hub')).toBe(0); // jsdom 의 높이 — 값을 그린 모습은 기억한다
    rects.mockRestore();
  });

  it('다시 읽다 실패해도 보던 값을 둔다', async () => {
    let latest: DocsHealthState;
    function Probe(): null { latest = useDocsHealth({ from: 1, to: 2 }, '7d'); return null; }
    vi.stubGlobal('fetch', vi.fn(async () => ok(mergedData())));
    await act(async () => { root.render(<Probe />); await new Promise((f) => setTimeout(f, 0)); });
    expect(latest!.status).toBe('ready');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await act(async () => { latest!.refresh(); await new Promise((f) => setTimeout(f, 0)); });
    expect({ status: latest!.status, refreshing: latest!.refreshing, kept: latest!.data !== null }).toEqual({ status: 'ready', refreshing: false, kept: true });
    expect(latest!.failed).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => ok(mergedData())));
    await act(async () => { latest!.refresh(); await new Promise((f) => setTimeout(f, 0)); });
    expect(latest!.failed).toBeFalsy();
  });

  it('지난 값을 두고 있으면 센 시각과 실패를 같은 줄에 보이고, 줄은 읽는 동안에도 정상일 때도 있다', () => {
    const refresh = vi.fn();
    putView('v', {}, Date.now() - 60_000);
    show(state({ status: 'loading', data: null }));
    expect(q('.dh-read-note')).not.toBeNull();
    show(state({ view: 'v' }));
    expect(q('.dh-read-note .as-of')).not.toBeNull();
    expect(q('.dh-read-note .load-failed')).toBeNull();
    show(state({ view: 'v', failed: true, refresh }));
    expect(q('.dh-fix')).not.toBeNull();
    act(() => (q('.dh-read-note .load-failed-retry') as HTMLElement).click());
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('연계 흐름은 다시 읽다 실패하면 그래프를 둔 채 실패를 보이고, 지난 값이 없으면 읽지 못함만 보인다', async () => {
    const fail = vi.fn(async () => new Response('', { status: 500 }));
    vi.stubGlobal('fetch', fail);
    const section = <MemoryRouter><DocsHealthFlowSection activeRow={null} rangeName="7d" /></MemoryRouter>;
    await act(async () => { root.render(section); await new Promise((f) => setTimeout(f, 0)); });
    expect(q('.fl-state[role="alert"]')).not.toBeNull();
    expect(q('.dh-read-note .load-failed')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    putView(viewKey('docs-flow', '7d', null), { range: { from: 0, to: 1 }, groups: 0, nodes: [], edges: [], top: [] }, Date.now() - 60_000);
    await act(async () => { root.render(section); await new Promise((f) => setTimeout(f, 0)); });
    expect(q('.fl-state[role="alert"]')).toBeNull();
    expect(q('.dh-read-note .load-failed')).not.toBeNull();
    expect(q('.dh-read-note .as-of')).not.toBeNull();
  });
});
