/**
 * 카탈로그 행을 누르면 그 문서의 상세(/docs/:docId)가 열린다 — 검증 대장 DH-1(msg_676ee3b9ea38).
 * 시안 docs-health.js 문서 표 행 → 상세 서랍, ADR-001 상세 주소 = /docs/:docId. 카탈로그 id 와 문서 건강 id 는 같은 meta_docs id 다.
 * 손볼 줄만 상세로 가던 것을 모든 문서 행으로 넓힌다. 그래프 중심 옮기기는 그대로.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { useViewStore } from '../../stores/view-store';
import { docsHealthEnvelope, mergedData } from '../../test-support/docs-health-fixture';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
let container: HTMLDivElement;
let root: Root;
let path = '';
let go: NavigateFunction;
function LocationProbe(): null { path = useLocation().pathname; go = useNavigate(); return null; }

beforeEach(() => {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/meta-docs')) {
      return json({ data: [
        { id: 41, type: 'skill', name: 'commit', invocations: 3, file_path: '/x/commit/SKILL.md' },
        { id: 42, type: 'agent', name: 'Explore', invocations: 1, file_path: null },
        { id: null, type: 'agent', name: 'general-purpose', invocations: 5, file_path: null },
      ] });
    }
    return json({ data: [] });
  }) as unknown as typeof fetch;
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', metaSubTab: 'docs' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

describe('카탈로그 행 → 문서 상세', () => {
  it('행을 누르면 주소가 /docs/<그 문서 id> 가 된다', async () => {
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /><LocationProbe /></MemoryRouter>);
    });
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
    const row = [...container.querySelectorAll<HTMLTableRowElement>('tbody tr')].find((tr) => tr.textContent?.includes('Explore'));
    if (!row) throw new Error('catalog row not found');
    act(() => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(path).toBe('/docs/42');
  });
  it('문서 파일이 없는 행(빌트인·플러그인·미등록, id 없음)은 누를 수 없음을 보이고 이유를 툴팁으로(검증 관찰 1)', async () => {
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /><LocationProbe /></MemoryRouter>);
    });
    for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
    const row = [...container.querySelectorAll<HTMLTableRowElement>('tbody tr')].find((tr) => tr.textContent?.includes('general-purpose'));
    if (!row) throw new Error('catalog row not found');
    expect(row.classList.contains('is-static')).toBe(true);
    // 5.0.1 D1: 설명·이유 툴팁은 행이 아니라 이름 칸에.
    expect(row.querySelector('.meta-doc-name')?.getAttribute('data-tip')).toContain('ui:meta-docs-view.no-detail-tip');
    expect(row.hasAttribute('tabindex')).toBe(false);
    act(() => { row.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(path).toBe('/docs');
  });
});

describe('고른 줄 = 주소의 문서', () => {
  const src = (id: number, root: string) => ({ id, source: 'projectSettings', source_root: root, file_path: `${root}/SKILL.md`, deleted_at: null });
  const DOCS = [
    { id: 41, type: 'skill', name: 'commit', invocations: 9, source_root: '/w/hub', sources: [src(41, '/w/hub')] },
    { id: 42, type: 'skill', name: 'push', invocations: 3, source_root: '/w/hub', sources: [src(42, '/w/hub'), src(77, '/w/hub/.worktrees/a')] },
    { id: 43, type: 'agent', name: 'judge', invocations: 1, source_root: '/w/toy', sources: [src(43, '/w/toy')] },
  ];
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
  const open = async (at: string, catalog: Promise<unknown> = Promise.resolve(DOCS)) => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) =>
      json({ data: String(input).includes('/api/meta-docs') ? await catalog : [] })) as unknown as typeof fetch;
    await act(async () => { root.render(<MemoryRouter initialEntries={[at]}><MetaDocsLayout /><LocationProbe /></MemoryRouter>); });
    await settle();
  };
  const chosen = () => [...container.querySelectorAll('.meta-docs-table tr[aria-selected="true"]')].map((r) => r.getAttribute('data-name'));
  const click = (name: string) => act(() => {
    container.querySelector(`.meta-docs-table tr[data-name="${name}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

  it('주소로 바로 열면 그 문서가 고른 줄이다 — 사본 번호로 열어도 같고 주소는 그대로다', async () => {
    await open('/docs/42');
    expect(chosen()).toEqual(['push']);
    await act(async () => go('/docs/77'));
    expect(chosen()).toEqual(['push']);
    expect(path).toBe('/docs/77');
  });

  it('목록이 늦게 와도 첫 문서가 아니라 주소의 문서를 고른다', async () => {
    let arrive!: (rows: unknown) => void;
    await open('/docs/42', new Promise((ok) => { arrive = ok; }));
    expect(chosen()).toEqual([]);
    await act(async () => arrive(DOCS));
    await settle();
    expect(chosen()).toEqual(['push']);
  });

  it('다른 줄을 누른 뒤 뒤로 가면 고른 줄도 돌아온다', async () => {
    await open('/docs/42');
    click('judge');
    expect([path, chosen()]).toEqual(['/docs/43', ['judge']]);
    await act(async () => go(-1));
    expect([path, chosen()]).toEqual(['/docs/42', ['push']]);
  });

  it('그래프에서 가운데를 바꾸면 그 줄, 그 뒤 기간을 바꾸면 첫 문서가 아니라 주소의 문서로 돌아온다', async () => {
    useAppStore.setState({ activeRange: null });
    await open('/docs/42');
    const doc = (kind: string, name: string) => ({ kind, name });
    const edge = (key: string, from: unknown, to: unknown) => ({ key, from, to, rel: 'next', turns: 2, guided: 0, manual: 0, ruled: false });
    const flow = {
      groups: 9, nodes: [], top: ['e'],
      edges: [edge('e', doc('agent', 'judge'), doc('skill', 'commit')), edge('f', doc('skill', 'push'), doc('skill', 'commit'))],
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/docs-health/flow')) return json({ success: true, status: 'ready', data: flow });
      return json({ data: url.includes('/api/meta-docs') ? DOCS : [] });
    }) as unknown as typeof fetch;
    await act(async () => useAppStore.setState({ activeRange: { type: 'preset', value: '7d' } }));
    await settle();
    act(() => container.querySelector('section.dh-flow button.fl-top-row')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(chosen()).toEqual(['judge']);
    await act(async () => useAppStore.setState({ activeRange: { type: 'preset', value: '30d' } }));
    await settle();
    expect([path, chosen()]).toEqual(['/docs/42', ['push']]);
    useAppStore.setState({ activeRange: null });
  });

  it('없는 번호면 고른 줄이 없다', async () => {
    await open('/docs/999');
    expect(chosen()).toEqual([]);
  });

  it('프로젝트 거르기에 걸려 목록에 없으면 고른 줄이 없고 거르기는 그대로다', async () => {
    useAppStore.setState({ selectedProject: 'toy' });
    await open('/docs/42', Promise.resolve([{ ...DOCS[1], invocations: 0 }, DOCS[2]]));
    expect(chosen()).toEqual([]);
    expect(useAppStore.getState().selectedProject).toBe('toy');
    expect([...container.querySelectorAll('.meta-docs-table tr[data-name]')].map((r) => r.getAttribute('data-name'))).toEqual(['judge']);
  });
});

describe('개요 목록에 없는 번호로 연 상세', () => {
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
  const asked: string[] = [];
  const open = async (at: string, answer: Promise<Response>) => {
    useViewStore.setState({ views: new Map() });
    asked.length = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/docs-health?')) return json(docsHealthEnvelope(mergedData()));
      if (url.endsWith('/name')) { asked.push(url); return answer; }
      return json({ data: url.includes('/api/meta-docs') ? [{ id: 12, type: 'agent', name: 'pm', invocations: 9 }, { id: 11, type: 'skill', name: 'push', invocations: 4 }] : [] });
    }) as unknown as typeof fetch;
    await act(async () => { root.render(<MemoryRouter initialEntries={[at]}><MetaDocsLayout /><LocationProbe /></MemoryRouter>); });
    await settle();
  };
  const chosen = () => [...container.querySelectorAll('.meta-docs-table tr[aria-selected="true"]')].map((r) => r.getAttribute('data-name'));
  const dock = () => container.querySelector('.dh-detail-dock')!;

  it('지워진 사본의 번호면 서버에 이름을 물어 그 문서를 연다 — 답이 올 때까지 없는 문서로 보이지 않는다', async () => {
    let reply: (r: Response) => void = () => {};
    await open('/docs/903', new Promise((done) => { reply = done; }));
    expect(asked).toEqual(['/api/docs-health/docs/903/name']);
    expect(dock().querySelector('[aria-busy="true"]')).not.toBeNull();
    await act(async () => reply(json({ success: true, data: { kind: 'skill', name: 'push' } })));
    await settle();
    expect(chosen()).toEqual(['push']);
    expect(dock().querySelector('h2')!.textContent).toBe('push');
    expect(path).toBe('/docs/903');
  });

  it('서버도 모르는 번호면 찾을 수 없는 문서다', async () => {
    await open('/docs/904', Promise.resolve(new Response('{}', { status: 404 })));
    expect(chosen()).toEqual([]);
    expect(dock().querySelector('h2')!.textContent).toBe('#904');
  });

  it('목록에 있는 번호면 묻지 않는다', async () => {
    await open('/docs/11', Promise.resolve(new Response('{}', { status: 404 })));
    expect(chosen()).toEqual(['push']);
    expect(asked).toEqual([]);
  });
});

describe('작업 복사본에만 있는 문서', () => {
  const src = (id: number, root: string) => ({ id, source: 'projectSettings', source_root: root, file_path: `${root}/SKILL.md`, deleted_at: null });
  const DOCS = [
    { id: 41, type: 'skill', name: 'commit', invocations: 9, source_root: '/w/hub', sources: [src(41, '/w/hub')] },
    { id: 42, type: 'skill', name: 'draft', invocations: 2, source_root: '/w/hub/.worktrees/a', sources: [src(42, '/w/hub/.worktrees/a')] },
    { id: 43, type: 'skill', name: 'trial', invocations: 0, source_root: '/w/hub/.worktrees/a', sources: [src(43, '/w/hub/.worktrees/a')] },
    { id: 44, type: 'agent', name: 'draft', invocations: 0, source_root: '/w/hub', sources: [src(44, '/w/hub')] },
    { id: null, type: 'skill', name: 'gone', invocations: 1 },
  ];
  const COPY_ONLY = [{ kind: 'skill', name: 'draft' }, { kind: 'skill', name: 'trial' }];
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
  const open = async (at: string, health: Promise<unknown>) => {
    useViewStore.setState({ views: new Map() });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/docs-health?')) return json(docsHealthEnvelope(await health));
      return json({ data: url.includes('/api/meta-docs') ? DOCS : [] });
    }) as unknown as typeof fetch;
    await act(async () => { root.render(<MemoryRouter initialEntries={[at]}><MetaDocsLayout /><LocationProbe /></MemoryRouter>); });
    await settle();
  };
  const lines = () => [...container.querySelectorAll('.meta-docs-table tr[data-name]')].map((r) => `${r.getAttribute('data-type')} ${r.getAttribute('data-name')}`).sort();
  const card = (v: string) => Number(container.querySelector(`.meta-docs-summary-card[data-value="${v}"] .meta-docs-summary-card-value`)!.textContent);
  const total = () => Number(container.querySelector('tr[data-project="__global__"] .cell-proj-meta-count')!.textContent);
  /** 요약 카드의 합 = 왼쪽 전체 수 = 줄 수. */
  const expectCounts = (n: number) => expect([card('used') + card('unused') + card('orphan'), total(), lines().length]).toEqual([n, n, n]);

  it('서버가 알려 준 문서의 줄을 빼고 수도 줄과 맞는다 — 종류가 다른 같은 이름은 남는다', async () => {
    await open('/docs', Promise.resolve({ ...mergedData(), copy_only_docs: COPY_ONLY }));
    expect(lines()).toEqual(['agent draft', 'skill commit', 'skill gone']);
    expectCounts(3);
  });

  it('문서 건강이 아직 안 왔으면 모두 보이고, 오면 뺀다', async () => {
    let arrive!: (v: unknown) => void;
    await open('/docs', new Promise((ok) => { arrive = ok; }));
    expectCounts(5);
    await act(async () => arrive({ ...mergedData(), copy_only_docs: COPY_ONLY }));
    await settle();
    expectCounts(3);
  });

  it('옛 서버면 모두 보인다', async () => {
    await open('/docs', Promise.resolve(mergedData()));
    expectCounts(5);
  });

  it('옛 주소로 열면 찾을 수 없는 문서라고 알리고 고른 줄이 없다', async () => {
    await open('/docs/42', Promise.resolve({ ...mergedData(), copy_only_docs: COPY_ONLY }));
    expect(path).toBe('/docs/42');
    expect(container.querySelector('.dh-detail-dock')!.textContent).toContain('ui:docs-health.detail.not-found.title');
    expect(container.querySelector('.meta-docs-table tr[aria-selected="true"]')).toBeNull();
  });
});
