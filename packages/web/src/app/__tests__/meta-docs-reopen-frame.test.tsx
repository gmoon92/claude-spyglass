/**
 * 문서 건강과 다른 화면을 번갈아 열 때 — 다시 붙은 첫 그림이 떠나기 전 마지막 그림과 같다.
 * 서버가 멈춘 상태(영영 답하지 않는 fetch)로 다시 열어, 첫 commit(그리기 전)의 DOM 을 떠나기 전과 견준다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useLayoutEffect, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { useViewStore } from '../../stores/view-store';
import { ensureDom } from '../../test-support/ensure-dom';
import { mergedData } from '../../test-support/docs-health-fixture';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CASES = {
  doc_id: 11, auto_invocable: true, description_empty: false, human_turns: 46, human_turns_min: 20, direct_calls: 3,
  pending: [{ turn_id: 't1', session_id: 's1', at: 1, excerpt: '원격에 반영해 줘', excerpt_source: 'raw', score: 0.6, name_hit: false, overlap: ['원격'], instead_tools: [] }],
  judged: [], rate: { called: 9, rule_miss: 2, recall_miss: 1, judged_miss: 1, misfire: 0, held: 1 },
  suggest: { add_words: [], counter_words: [], missed_excerpts: [], counter_excerpts: [] }, description: 'push 할 때 쓴다',
};
const docs = [
  { id: 11, type: 'skill', name: 'push', source: 'user', invocations: 9, total_tokens: 100 },
  { id: 12, type: 'agent', name: 'reviewer', source: 'user', invocations: 4, total_tokens: 50 },
];
const node = (name: string) => ({ kind: 'skill', name });
const FLOW = {
  range: { from: 1, to: 2 }, groups: 4, dropped: [], unknown_turns: 0, top: ['same:skill:commit>skill:push'],
  nodes: [{ ...node('commit'), calls: 4, self: 0, ruled: true }, { ...node('push'), calls: 9, self: 0, ruled: true }],
  edges: [{ key: 'same:skill:commit>skill:push', from: node('commit'), to: node('push'), rel: 'same', turns: 4, guided: 0, manual: 1, ruled: true }],
};
function answer(url: string): unknown {
  if (url.includes('/cases')) return CASES;
  if (/\/docs\/\d+\/projects/.test(url)) return { rows: ['hub', 'toy'].map((project) => ({ project, called: 3, rule_miss: 1, recall_miss: 0, judged_miss: 0, human_turns: 40, has_rule: true })) };
  if (/\/effect/.test(url)) return { changed_at: null };
  if (/\/api\/docs-health(\?|$)/.test(url)) return mergedData();
  if (url.includes('/api/meta-docs')) return docs;
  if (/\/flow/.test(url)) return FLOW;
  if (url.includes('/api/projects')) return [{ project_name: 'hub', session_count: 2 }, { project_name: 'toy', session_count: 1 }];
  return [];
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  useViewStore.setState({ views: new Map() });
  localStorage.setItem('spyglass:col-width:metadocs', JSON.stringify({ 1: 77 }));
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', metaSubTab: 'docs', activeRange: null });
  vi.stubGlobal('fetch', vi.fn(async (u: RequestInfo | URL) => new Response(JSON.stringify({ success: true, status: 'ready', data: answer(String(u)) }), { status: 200, headers: { 'content-type': 'application/json' } })));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

let first = '';
/** 첫 commit 의 DOM — 레이아웃 effect 는 그리기 전, 데이터 effect 보다 먼저 돈다. */
function Snap(): null {
  useLayoutEffect(() => { first = container.innerHTML; }, []);
  return null;
}
const page = (path: string): ReactElement => <MemoryRouter initialEntries={[path]}><MetaDocsLayout /><Snap /></MemoryRouter>;
/** 자리를 정하는 것만 차례로 — 태그·클래스·style·글자. 겹쳐 놓는 열 폭 손잡이, jsdom 이 0 으로 잰 높이, 자리를 차지한 채 켜지고 꺼지는 표시는 뺀다. */
function frame(html: string): string[] {
  const box = document.createElement('div');
  box.innerHTML = html;
  box.querySelectorAll('.col-resize-handle').forEach((e) => e.remove());
  return [...box.querySelectorAll('*')].map((e) => {
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
    return `${e.tagName.toLowerCase()}.${e.getAttribute('class') ?? ''} [${(e.getAttribute('style') ?? '').replace('min-height: 0;', '')}] ${own}`;
  });
}

describe('번갈아 열기', () => {
  for (const path of ['/docs', '/docs/11', '/docs/tools']) {
    it(`${path} — 첫 그림이 떠나기 전과 같다`, async () => {
      await act(async () => { root.render(page(path)); });
      for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      const left = frame(container.innerHTML);
      expect(container.textContent).toContain('push');
      expect(container.querySelector('.fl-host [aria-busy]')).toBeNull();
      act(() => root.render(<p>세션</p>));
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
      await act(async () => { root.render(page(path)); });
      expect(frame(first)).toEqual(left);
      expect(frame(container.innerHTML)).toEqual(left);
    });
  }
});
