/**
 * meta-docs-layout-scope.test.tsx — metadocs 좌측 프로젝트 클릭이 "카탈로그 스코프 필터"로
 *   작동함을 입증(요구 2). browse 의 onSelectSession→detail 과 분리됨을 함께 검증.
 *
 * 원본 정답(spyglass-legacy-ref):
 *   - main.js selectProject(:256) — metadocs 모드에서 프로젝트 행 클릭 시 setSelectedProject +
 *     setMetaScopeMode('selected') 후 카탈로그만 재로드(세션/detail 이동 없음). __global__ 행은
 *     scopeMode='all' 로 전체 카탈로그.
 *   - meta-docs-view.js loadMetaDocsLibrary(:448) — project = scopeMode==='selected'? selectedProject : null.
 *
 * React 정합:
 *   - MetaDocsLayout 의 onSelectProject={(p)=>setSelectedProject(p)} → 카탈로그 useEffect 가
 *     fetchMetaDocs({ project: selectedProject }) 재실행. 실제 fetchMetaDocs 가 __global__ →
 *     project 쿼리 생략(scope='all' 동치)을 책임진다.
 *
 * 전략: 실제 fetchers(목 아님) + global.fetch 만 목 처리 → 요청 URL 의 ?project= 유무로
 *   스코프 전환을 입증한다. react-dom client createRoot + act 로 jsdom 에 마운트해 useEffect 실행.
 *   클릭은 실제 DOM 행(data-project)에 dispatch — 라이브 DOM 배선 검증.
 */
import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { i18next } from '../../lib/i18n';
import { MemoryRouter } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { initialSSEState, useSSEStore } from '../../stores/sse-store';
import { ensureDom } from '../../test-support/ensure-dom';

// 루트 bun test 에는 jsdom 전역이 없으므로 라이브 DOM 을 보장한다(vitest 에서는 no-op).
ensureDom();

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// fetch 목 원복용 핸들(bun test 에 vi.stubGlobal/vi.unstubAllGlobals 부재 → 직접 교체·복원).
const realFetch = globalThis.fetch;

// 요청 URL 캡처 — fetch 목. /api/meta-docs 호출만 추적(그 밖은 빈 봉투).
const metaDocsUrls: string[] = [];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

let container: HTMLDivElement;
let root: Root;

// getCollator(getLocale)가 i18next.language 를 읽는다 — 정렬 결정론을 위해 'en' 로케일 고정.
beforeAll(async () => { await i18next.changeLanguage('en'); });
afterAll(async () => { await i18next.changeLanguage('ko'); });

beforeEach(() => {
  metaDocsUrls.length = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/meta-docs')) {
      metaDocsUrls.push(url);
      return jsonResponse({ data: [] });
    }
    if (url.includes('/api/projects')) {
      return jsonResponse({ data: [
        { project_name: 'alpha', total_tokens: 100, active_count: 0 },
        { project_name: 'beta', total_tokens: 50, active_count: 0 },
      ] });
    }
    return jsonResponse({ data: [] });
  }) as unknown as typeof fetch;
  useSSEStore.setState({ ...initialSSEState });
  useAppStore.setState({
    selectedProject: null,
    selectedSession: null,
    rightView: 'default',
    metaSubTab: 'docs',
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

async function mountLayout(): Promise<void> {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /></MemoryRouter>);
  });
  // 카탈로그/대시보드 fetch 의 async 체인(Promise.all → setState) flush — 여러 microtask 라운드.
  for (let i = 0; i < 5; i++) {
    await act(async () => { await Promise.resolve(); });
  }
}

function clickProjectRow(project: string): void {
  const row = container.querySelector<HTMLElement>(`tr[data-project="${project}"]`);
  if (!row) throw new Error(`row not found: ${project}`);
  act(() => {
    row.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/** /api/meta-docs URL 의 project 쿼리값(없으면 null). */
function projectQuery(url: string): string | null {
  return new URL(url, 'http://localhost').searchParams.get('project');
}

describe('MetaDocsLayout — metadocs 프로젝트 클릭 = 카탈로그 스코프 필터', () => {
  it('마운트 시 카탈로그를 project 쿼리 없이(전체) fetch(초기 미선택)', async () => {
    await mountLayout();
    expect(metaDocsUrls.length).toBeGreaterThanOrEqual(1);
    expect(projectQuery(metaDocsUrls[0])).toBeNull();
  });

  it('찾기 신호가 오면 문서 표의 검색 칸으로 초점이 간다(⌘F)', async () => {
    await mountLayout();
    const input = container.querySelector('.meta-docs-search-wrap input');
    expect(document.activeElement).not.toBe(input);
    act(() => useAppStore.getState().requestSearchFocus());
    expect(document.activeElement).toBe(input);
  });

  it('좌측이 metadocs 분기 — 가상 __global__ 행 + meta 카운트 셀(세션/토큰 셀 아님)', async () => {
    await mountLayout();
    expect(container.querySelector('tr[data-project="__global__"]')).not.toBeNull();
    expect(container.querySelector('.cell-proj-global')).not.toBeNull();
    expect(container.querySelector('.cell-proj-meta-count')).not.toBeNull();
    // browse 전용 셀(활성 세션 / 토큰 바)은 부재 — 분기 정합 입증.
    expect(container.querySelector('.cell-proj-sess')).toBeNull();
    expect(container.querySelector('.bar-fill')).toBeNull();
  });

  it('좌측 패널에 수평 너비 resize 핸들(.panel-resize-handle)을 렌더한다(metadocs 좌우 resize 회귀 방지)', async () => {
    await mountLayout();
    const sidebar = container.querySelector('[data-testid="meta-docs-sidebar"]')!;
    expect(sidebar).not.toBeNull();
    // browse 사이드바와 동일하게 좌측 패널 너비 드래그 핸들이 좌측 패널 직계로 존재해야 한다.
    const handle = sidebar.querySelector('.panel-resize-handle');
    expect(handle).not.toBeNull();
  });

  it('프로젝트 행 클릭 → selectedProject 갱신 + 카탈로그를 ?project=alpha 로 재fetch(세션/detail 이동 없음)', async () => {
    await mountLayout();
    const before = metaDocsUrls.length;

    clickProjectRow('alpha');
    expect(useAppStore.getState().selectedProject).toBe('alpha');
    for (let i = 0; i < 5; i++) { await act(async () => { await Promise.resolve(); }); }

    const newUrls = metaDocsUrls.slice(before);
    expect(newUrls.length).toBeGreaterThanOrEqual(1);
    expect(projectQuery(newUrls.at(-1)!)).toBe('alpha'); // 카탈로그가 해당 프로젝트로 좁혀짐

    // browse 의 세션/detail 흐름으로 새지 않음(요구 2).
    expect(useAppStore.getState().selectedSession).toBeNull();
    expect(useAppStore.getState().rightView).toBe('default');
  });

  it('전체 카탈로그가 오기 전에는 왼쪽 문서 수를 비워 둔다 — 틀린 0 을 보이지 않는다', async () => {
    const base = globalThis.fetch;
    let reply: () => void = () => {};
    globalThis.fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.includes('/api/meta-docs') || projectQuery(url) !== null) return base(input);
      return new Promise<Response>((r) => { reply = () => r(jsonResponse({ data: [] })); });
    }) as unknown as typeof fetch;
    useAppStore.setState({ selectedProject: 'alpha' });
    await mountLayout();
    const counts = (): string[] => [...container.querySelectorAll('.cell-proj-meta-count')].map((c) => c.textContent ?? '');
    expect(counts()).toEqual(['', '', '']);
    await act(async () => { reply(); });
    for (let i = 0; i < 5; i++) { await act(async () => { await Promise.resolve(); }); }
    expect(counts()).toEqual(['0', '0', '0']);
  });

  it('SSE 가 다시 붙으면 새 이벤트가 없어도 카탈로그를 다시 읽는다', async () => {
    await mountLayout();
    const before = metaDocsUrls.length;
    act(() => useSSEStore.getState().markResync());
    await act(async () => { await new Promise((ok) => setTimeout(ok, 1700)); }); // 라이브 갱신 디바운스 1.5초
    expect(metaDocsUrls.length).toBe(before + 1);
  });

  it('다시 읽기가 실패하면 보던 카탈로그를 지우지 않는다', async () => {
    const base = globalThis.fetch;
    let down = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (!String(input).includes('/api/meta-docs')) return base(input);
      return down ? new Response('', { status: 500 }) : jsonResponse({ data: [{ id: 1, type: 'skill', name: 'push-doc', source: 'project', source_root: '/x/alpha', invocations: 3 }] });
    }) as unknown as typeof fetch;
    await mountLayout();
    expect(container.textContent).toContain('push-doc');
    down = true;
    act(() => useSSEStore.getState().markResync());
    for (let i = 0; i < 5; i++) { await act(async () => { await Promise.resolve(); }); }
    expect(container.textContent).toContain('push-doc');
  });

  it('__global__ 행 클릭 → 카탈로그를 project 쿼리 없이 재fetch(scope=all 동치)', async () => {
    useAppStore.setState({ selectedProject: 'alpha' });
    await mountLayout();
    const before = metaDocsUrls.length;

    clickProjectRow('__global__');
    expect(useAppStore.getState().selectedProject).toBe('__global__');
    for (let i = 0; i < 5; i++) { await act(async () => { await Promise.resolve(); }); }

    const newUrls = metaDocsUrls.slice(before);
    expect(newUrls.length).toBeGreaterThanOrEqual(1);
    // fetchMetaDocs 가 __global__ → project 쿼리 생략(전체 카탈로그).
    expect(projectQuery(newUrls.at(-1)!)).toBeNull();
  });
});
