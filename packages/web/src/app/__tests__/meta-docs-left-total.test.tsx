/**
 * 5.0.1 대조 #7(디자이너 3) — 왼쪽 프로젝트 표의 '전체' 행 수가 처음 84 였다가, 프로젝트(evidence)를 골랐다
 *   '전체'로 돌아오면 75(evidence 값)로 남았다. 왼쪽 수는 프로젝트로 좁혀 받은 카탈로그가 아니라
 *   프로젝트 없이 받은 전체 카탈로그로 센다(comment: '전체 카탈로그(프로젝트/type 필터 전) 기준').
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;
const row = (id: number, name: string) => ({ id, type: 'skill', name, invocations: 1, file_path: `/p/${name}/SKILL.md`, source_root: '/p' });
const ALL = [row(1, 'a'), row(2, 'b'), row(3, 'c')];
const EVIDENCE = [row(1, 'a'), row(2, 'b')];

beforeEach(() => {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const u = new URL(typeof input === 'string' ? input : input.toString(), 'http://x');
    const body = u.pathname === '/api/meta-docs'
      ? { success: true, data: u.searchParams.get('project') ? EVIDENCE : ALL }
      : { success: true, data: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  useAppStore.setState({ selectedProject: null, selectedSession: null, rightView: 'default', metaSubTab: 'docs', activeRange: null });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const globalTotal = (): string => container.querySelector('tr.cell-proj-global .cell-proj-meta-count')?.textContent ?? '';

describe("왼쪽 '전체' 행 수", () => {
  it('프로젝트를 골랐다가 돌아와도 전체 카탈로그 수를 유지한다', async () => {
    await act(async () => { root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /></MemoryRouter>); });
    await flush();
    expect(globalTotal()).toBe('3');
    await act(async () => { useAppStore.setState({ selectedProject: 'evidence' }); });
    await flush();
    expect(globalTotal()).toBe('3');
    await act(async () => { useAppStore.setState({ selectedProject: '__global__' }); });
    await flush();
    expect(globalTotal()).toBe('3');
  });
});

describe('왼쪽 목록과 문서 표 받기', () => {
  const reply = (data: unknown): Response => new Response(JSON.stringify({ success: true, data }), { status: 200 });

  it('프로젝트 목록은 /api/projects 로 받고 무거운 /api/dashboard 는 부르지 않는다', async () => {
    const paths: string[] = [];
    useAppStore.setState({ activeRange: { type: 'preset', value: '7d' } });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = new URL(String(input), 'http://x');
      paths.push(u.pathname + u.search);
      return reply(u.pathname === '/api/projects' ? [{ project_name: 'evidence', total_tokens: 1, active_count: 0 }] : []);
    }) as unknown as typeof fetch;
    await act(async () => { root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /></MemoryRouter>); });
    await flush();
    expect(container.querySelector('tr[data-project="evidence"]')).not.toBeNull();
    expect(paths.filter((p) => p.startsWith('/api/projects'))).toEqual(['/api/projects']); // 고른 기간과 무관한 전체 목록
    expect(paths.some((p) => p.startsWith('/api/dashboard'))).toBe(false);
  });

  it('왼쪽 수에 쓰는 전체 카탈로그가 늦어도 고른 프로젝트의 문서 표를 먼저 그린다', async () => {
    let releaseAll: (r: Response) => void = () => {};
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = new URL(String(input), 'http://x');
      if (u.pathname !== '/api/meta-docs') return reply([]);
      return u.searchParams.get('project') ? reply(EVIDENCE) : new Promise<Response>((r) => { releaseAll = r; });
    }) as unknown as typeof fetch;
    useAppStore.setState({ selectedProject: 'p' });
    await act(async () => { root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /></MemoryRouter>); });
    await flush();
    expect(container.querySelectorAll('.meta-docs-catalog-area tbody tr')).toHaveLength(2);
    await act(async () => { releaseAll(reply(ALL)); });
    await flush();
    expect(globalTotal()).toBe('3');
  });
});
