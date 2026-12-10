/**
 * meta-docs-badges-deleted.test.tsx — 메타 문서 배지·'삭제된 정의도 표시' 회귀 테스트 (ux-clarity A9).
 *
 * 재현한 버그:
 *  - 좌측 배지(사용/미사용/orphan)는 프로젝트로 거르기 전 행을 세고, 카탈로그 표·랭킹은 거른 행을 써서
 *    같은 화면에서 숫자가 어긋났다(예: spyglass 선택 시 배지 14/131/3, 표는 1/0/3).
 *  - '삭제된 정의도 표시' 체크박스가 fetch 에 연결되지 않아 눌러도 아무 변화가 없었다.
 *
 * 전략: meta-docs-layout-scope.test.tsx 와 같은 방식 — 실제 fetchers + global.fetch 목, jsdom 마운트.
 */
import { describe, it, expect, beforeEach, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { i18next } from '../../lib/i18n';
import { MemoryRouter } from 'react-router-dom';
import { MetaDocsLayout } from '../MetaDocsLayout';
import { useAppStore } from '../../stores/app-store';
import { ensureDom } from '../../test-support/ensure-dom';

ensureDom();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const realFetch = globalThis.fetch;
const metaDocsUrls: string[] = [];

// alpha: 사용 1 · 미사용 1 / beta: 미사용 2 / orphan(id 없음, 전역) 1
const ROWS = [
  { id: 1, type: 'skill', name: 'a-used', source: 'projectSettings', source_root: '/w/alpha', invocations: 3 },
  { id: 2, type: 'skill', name: 'a-idle', source: 'projectSettings', source_root: '/w/alpha', invocations: 0 },
  { id: 3, type: 'skill', name: 'b-idle1', source: 'projectSettings', source_root: '/w/beta', invocations: 0 },
  { id: 4, type: 'skill', name: 'b-idle2', source: 'projectSettings', source_root: '/w/beta', invocations: 0 },
  { type: 'agent', name: 'ghost-agent', source_root: null, invocations: 2 },
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

let container: HTMLDivElement;
let root: Root;

beforeAll(async () => { await i18next.changeLanguage('en'); });
afterAll(async () => { await i18next.changeLanguage('ko'); });

beforeEach(() => {
  metaDocsUrls.length = 0;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/meta-docs')) {
      metaDocsUrls.push(url);
      return jsonResponse({ data: ROWS });
    }
    if (url.includes('/api/dashboard')) {
      return jsonResponse({
        data: {
          summary: {
            totalSessions: 0, totalRequests: 0, totalTokens: 0, activeSessions: 0,
            avgDurationMs: null, p95DurationMs: null, errorRate: null,
          },
          requests: null, projects: [], types: [], active: [],
        },
      });
    }
    return jsonResponse({ data: [] });
  }) as unknown as typeof fetch;
  useAppStore.setState({ selectedProject: 'alpha', selectedSession: null, rightView: 'default', metaSubTab: 'docs' });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.fetch = realFetch;
});

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); });
}

async function mountLayout(): Promise<void> {
  await act(async () => { root.render(<MemoryRouter initialEntries={['/docs']}><MetaDocsLayout /></MemoryRouter>); });
  await flush();
}

function badge(kind: 'used' | 'unused' | 'orphan'): string {
  const el = container.querySelector(`.meta-docs-summary-card--${kind} .meta-docs-summary-card-value`);
  return el?.textContent ?? '(없음)';
}

describe('메타 문서 배지 — 선택 프로젝트 기준', () => {
  it('alpha 선택 시 beta 의 미사용 문서를 세지 않는다', async () => {
    await mountLayout();
    // projectFiltered: alpha 2행 + 호출 있는 전역 orphan 1행. 사용은 등록 문서만(미등록은 orphan 배지에만).
    expect(badge('used')).toBe('1');
    expect(badge('unused')).toBe('1');
    expect(badge('orphan')).toBe('1');
  });

  it("'전체' 표는 세 배지의 합(사용+미사용+미등록 호출)을 보인다", async () => {
    await mountLayout();
    // 카탈로그 표 행만 센다(좌측 프로젝트 표 행 제외). 예전 '전체' 는 미등록 호출(ghost-agent)을 빼서 2행이었다.
    const rows = container.querySelectorAll('tr.meta-doc-row');
    expect(rows.length).toBe(3);
  });
});

describe("'삭제된 정의도 표시' 체크박스", () => {
  it('켜면 includeDeleted=1 로 카탈로그를 다시 받는다', async () => {
    await mountLayout();
    const first = metaDocsUrls.at(-1)!;
    expect(new URL(first, 'http://l').searchParams.get('includeDeleted')).toBeNull();

    const box = container.querySelector<HTMLInputElement>('input[data-meta-include-deleted]');
    if (!box) throw new Error('checkbox not found');
    await act(async () => { box.click(); });
    await flush();

    expect(new URL(metaDocsUrls.at(-1)!, 'http://l').searchParams.get('includeDeleted')).toBe('1');
  });
});
