/**
 * 카탈로그 행을 누르면 그 문서의 상세(/docs/:docId)가 열린다 — 검증 대장 DH-1(msg_676ee3b9ea38).
 * 시안 docs-health.js 문서 표 행 → 상세 서랍, ADR-001 상세 주소 = /docs/:docId. 카탈로그 id 와 문서 건강 id 는 같은 meta_docs id 다.
 * 손볼 줄만 상세로 가던 것을 모든 문서 행으로 넓힌다. 그래프 중심 옮기기는 그대로.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
let container: HTMLDivElement;
let root: Root;
let path = '';
function LocationProbe(): null { path = useLocation().pathname; return null; }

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
