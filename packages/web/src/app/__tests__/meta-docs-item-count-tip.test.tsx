/**
 * meta-docs-item-count-tip.test.tsx — 왼쪽 프로젝트 표 '항목' 열이 무엇을 세는지 화면에서 알 수 있는지
 *
 * 배경: 왼쪽 '항목'(예: 70)은 그 프로젝트 경로에 정의된 문서만 센다(computeMetaCounts). 오른쪽 '전체'(예: 83)는
 *   그 프로젝트에서 호출한 전역 문서·미등록 호출까지 더한다(filterMetaDocsByProject). 숫자가 달라 보여도
 *   설명이 없어 버그처럼 보였다. 숫자 계산은 그대로 두고, 항목 열 머리 툴팁(data-tip)으로 기준을 밝힌다.
 *
 * 전략: MetaDocsLayout 을 마운트해(fetch 는 빈 봉투) 항목 열 머리의 data-tip 이 문구 키인지 확인하고
 *   (vitest.setup 의 t 는 키를 그대로 돌려준다), 문구 내용은 4개 언어 locales 를 직접 읽어 확인한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';
import koUi from '../../../locales/ko/ui.json';
import enUi from '../../../locales/en/ui.json';
import jaUi from '../../../locales/ja/ui.json';
import zhUi from '../../../locales/zh/ui.json';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  globalThis.fetch = vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
  ) as unknown as typeof fetch;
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

describe("프로젝트 표 '항목' 열 머리 툴팁", () => {
  it('"이 프로젝트에 정의된 문서 수" 와 오른쪽 전체와의 차이를 밝힌다', async () => {
    await act(async () => { root.render(<MetaDocsLayout />); });
    const th = container.querySelectorAll<HTMLElement>('tr.thead-metadocs th')[1];
    expect(th).toBeTruthy();
    expect(th.getAttribute('data-tip')).toBe('ui:html.left-panel.th-item-title');
    const ko = koUi.html['left-panel']['th-item-title'];
    expect(ko).toContain('이 프로젝트에 정의된 문서 수');
    expect(ko).toContain("'전체'");
  });

  it('4개 언어 모두 문구가 있다', () => {
    for (const ui of [koUi, enUi, jaUi, zhUi]) {
      const v = (ui.html['left-panel'] as Record<string, string>)['th-item-title'];
      expect(typeof v).toBe('string');
      expect(v.length).toBeGreaterThan(0);
    }
  });
});
