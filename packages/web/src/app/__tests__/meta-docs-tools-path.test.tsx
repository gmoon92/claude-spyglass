/**
 * meta-docs-tools-path.test.tsx — 문서 화면 [도구] 탭과 주소 /docs/tools (5.1 C9, 검증 판정 501-a)
 *
 * 배경: 탭 상태가 app-store metaSubTab 에만 있어 /docs/tools 로 바로 열면 [문서] 탭이 열리고,
 *   [도구] 탭을 눌러도 주소가 /docs 그대로였다(새로고침·주소 공유로 같은 탭에 못 돌아옴).
 * 지키는 것: 주소가 출처 — /docs/tools 로 열면 [도구], [도구] 를 누르면 /docs/tools, [문서] 를 누르면 /docs.
 *   문서 상세(/docs/:id)는 [문서] 탭이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let where = '';
function Where(): null {
  where = useLocation().pathname;
  return null;
}

describe('문서 화면 [도구] 탭 주소', () => {
  let container: HTMLDivElement;
  let root: Root;
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })) as unknown as typeof fetch;
    useAppStore.getState().setMetaSubTab('docs');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
    globalThis.fetch = realFetch;
  });

  async function mount(path: string) {
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <MetaDocsLayout />
          <Where />
        </MemoryRouter>,
      );
    });
    for (let i = 0; i < 5; i++) await act(async () => { await Promise.resolve(); });
  }
  const tab = (v: string) => container.querySelector<HTMLButtonElement>(`[data-meta-subtab="${v}"][role="tab"]`)!;

  it('/docs/tools 로 바로 열면 [도구] 탭이 열린다', async () => {
    await mount('/docs/tools');
    expect(tab('tools').getAttribute('aria-selected')).toBe('true');
    expect(useAppStore.getState().metaSubTab).toBe('tools');
  });

  it('[도구] 를 누르면 주소가 /docs/tools, [문서] 를 누르면 /docs', async () => {
    await mount('/docs');
    await act(async () => { tab('tools').click(); });
    expect(where).toBe('/docs/tools');
    expect(tab('tools').getAttribute('aria-selected')).toBe('true');
    await act(async () => { tab('docs').click(); });
    expect(where).toBe('/docs');
    expect(tab('docs').getAttribute('aria-selected')).toBe('true');
  });

  it('도구 탭에 있다가 /docs 로 오면 [문서] 탭이다', async () => {
    useAppStore.getState().setMetaSubTab('tools');
    await mount('/docs');
    expect(tab('docs').getAttribute('aria-selected')).toBe('true');
  });
});
