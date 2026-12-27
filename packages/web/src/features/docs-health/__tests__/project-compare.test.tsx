/**
 * 문서 건강 5.1 프로젝트 비교(HR5, 기획 4절·K5·K10) — ProjectCompare.
 *   - 같은 파일을 쓰는 프로젝트마다 불린 턴·놓침·비율·규칙 유무를 한 표로.
 *   - 행 분모 = called + rule_miss + recall_miss + judged_miss. 10 미만 '사례 n/10', 0 은 '사례 없음'. 문턱 색 없음.
 *   - 규칙이 있는 프로젝트와 없는 프로젝트가 섞이면 없는 쪽에 한 줄.
 *   - 프로젝트 이름은 가리기 별칭(project_alias_no). 404 는 칸을 숨긴다.
 *   - 서버가 계산 중(202)·지난 값(stale)이면 새 값까지 다시 읽는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { COMPUTING_GIVE_UP_MS } from '../../../lib/docs-health-api';
import { ProjectCompare, useDocProjects } from '../ProjectCompare';
import type { DocsHealthQuery } from '../../../lib/docs-health-api';
import { useViewStore } from '../../../stores/view-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (project: string, called: number, rule_miss: number, recall_miss: number, judged_miss: number, has_rule: boolean | null) =>
  ({ project, called, rule_miss, recall_miss, judged_miss, human_turns: 40, has_rule });
const ROWS = [
  row('hub', 39, 3, 1, 1, true), // 분모 44 → 89%
  row('toy', 4, 0, 2, 1, false), // 분모 7 → 사례 7/10
  row('blog', 0, 0, 0, 0, false), // 분모 0 → 사례 없음
];
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200 });
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** 화면과 같이 조회 훅과 표를 잇는다(DocsHealthDetail 이 하는 일). */
function Compare({ docId, query, revision, ...rest }: { docId: number; query: DocsHealthQuery; revision?: number; docName: string; aliasNos?: Record<string, number> }): ReactElement | null {
  return <ProjectCompare read={useDocProjects(docId, query, { revision })} {...rest} />;
}

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  useViewStore.setState({ views: new Map() });
  globalThis.__setTestT?.((key, vars) => (vars ? `${key}(${Object.entries(vars).map(([k, v]) => `${k}=${String(v)}`).join(',')})` : key));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  act(() => setPrivacyMask(false));
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function mount(node: ReactElement, rows: unknown = ROWS, status = 200): Promise<ReturnType<typeof vi.fn>> {
  const fetchMock = vi.fn(async () => (status === 200 ? ok({ rows }) : new Response('', { status })));
  vi.stubGlobal('fetch', fetchMock);
  act(() => root.render(node));
  await flush();
  return fetchMock;
}
const cells = () => [...container.querySelectorAll('tbody tr:not(.dhd-compare-note)')].map((tr) => [...tr.children].map((c) => c.textContent));

describe('ProjectCompare', () => {
  it('프로젝트마다 불린 턴·놓침·비율·규칙, 분모 10 미만은 사례 n/10, 0 은 사례 없음', async () => {
    const fetchMock = await mount(<Compare docId={11} docName="commit" query={{ from: 1, to: 2, project: null }} />);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/docs-health/docs/11/projects?from=1&to=2');
    expect(cells()).toEqual([
      ['hub', '39', '5', '89%', 'ui:docs-health.projects.rule-yes'],
      ['toy', '4', '3', 'ui:docs-health.ratio.cases(count=7,needed=10)', 'ui:docs-health.projects.rule-no'],
      ['blog', '0', '0', 'ui:docs-health.projects.no-cases', 'ui:docs-health.projects.rule-no'],
    ]);
    // 사례 없음은 이유를 툴팁으로.
    expect(container.querySelector('[data-ratio="empty"]')!.getAttribute('data-tip')).toBe('ui:docs-health.projects.no-cases-tip');
  });

  it('비율에 문턱 색을 칠하지 않는다(K10)', async () => {
    await mount(<Compare docId={11} docName="commit" query={{ project: null }} />);
    const html = container.innerHTML;
    expect(html).not.toMatch(/danger|warning|good|data-tone/);
  });

  it('규칙이 있는 프로젝트와 없는 프로젝트가 섞이면 없는 쪽마다 한 줄', async () => {
    await mount(<Compare docId={11} docName="commit" query={{ project: null }} />);
    const notes = [...container.querySelectorAll('.dhd-compare-note')].map((e) => e.textContent);
    expect(notes).toEqual([
      'ui:docs-health.projects.no-rule-note(project=toy,name=commit)',
      'ui:docs-health.projects.no-rule-note(project=blog,name=commit)',
    ]);
  });

  it('규칙 파일을 읽지 못한 프로젝트는 「없음」이 아니라 「읽지 못함」이고, 없다는 줄을 붙이지 않는다', async () => {
    await mount(<Compare docId={11} docName="commit" query={{ project: null }} />, [row('hub', 3, 0, 0, 0, true), row('toy', 1, 0, 0, 0, null), row('blog', 1, 0, 0, 0, false)]);
    expect(cells().map((c) => c[4])).toEqual(['ui:docs-health.projects.rule-yes', 'ui:docs-health.projects.rule-unread', 'ui:docs-health.projects.rule-no']);
    expect(container.querySelector('[data-tip="ui:docs-health.projects.rule-unread-tip"]')).not.toBeNull();
    expect([...container.querySelectorAll('.dhd-compare-note')].map((e) => e.textContent)).toEqual(['ui:docs-health.projects.no-rule-note(project=blog,name=commit)']);
  });

  it('모두 규칙이 없으면 한 줄을 붙이지 않는다', async () => {
    await mount(<Compare docId={11} docName="commit" query={{ project: null }} />, [row('hub', 3, 0, 0, 1, false), row('toy', 1, 0, 0, 0, false)]);
    expect(container.querySelectorAll('.dhd-compare-note')).toHaveLength(0);
  });

  it('가리는 중이면 프로젝트 이름은 별칭이고 툴팁·문장에도 원래 이름이 없다', async () => {
    act(() => setPrivacyMask(true));
    await mount(<Compare docId={11} docName="commit" query={{ project: null }} aliasNos={{ hub: 1, toy: 2 }} />);
    const names = cells().map((c) => c[0]);
    expect(names).toEqual(['ui:privacy.project(n=1)', 'ui:privacy.project(n=2)', 'ui:privacy.content']);
    const all = `${container.textContent}\n${[...container.querySelectorAll('[data-tip],[title]')].map((e) => `${e.getAttribute('data-tip')} ${e.getAttribute('title')}`).join('\n')}`;
    expect(all).not.toMatch(/\bhub\b|\btoy\b|\bblog\b/);
    expect(container.querySelector('tbody td')!.classList.contains('dh-masked')).toBe(true);
  });

  it('프로젝트가 하나뿐이면 표 대신 한 줄', async () => {
    await mount(<Compare docId={11} docName="commit" query={{ project: null }} />, [row('hub', 3, 0, 0, 1, true)]);
    expect(container.querySelector('table')).toBeNull();
    expect(container.textContent).toContain('ui:docs-health.projects.single');
  });

  it('이 기능이 없는 옛 서버(404)면 아무것도 그리지 않고, 읽지 못하면 한 줄', async () => {
    await mount(<Compare docId={11} docName="commit" query={{ project: null }} />, null, 404);
    expect(container.innerHTML).toBe('');
    await mount(<Compare docId={12} docName="commit" query={{ project: null }} />, null, 500);
    expect(container.textContent).toContain('ui:docs-health.projects.unreadable');
  });

  describe('서버가 Worker 에서 계산하는 동안', () => {
    const TWO = (called: number) => [row('hub', called, 0, 0, 0, true), row('toy', 1, 0, 0, 0, true)];
    const computing = { status: 202, body: { success: true, status: 'computing', retry_after_ms: 1000 } };
    const stale = { status: 200, body: { success: true, status: 'stale', data: { rows: TWO(20) }, retry_after_ms: 1000 } };
    const ready = { status: 200, body: { success: true, status: 'ready', data: { rows: TWO(30) } } };
    const failed = { status: 500, body: { success: false, error: 'docs-health worker is not running' } };
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    /** 응답을 차례로 준다(마지막 것은 되풀이). */
    async function show(...steps: Array<{ status: number; body: unknown }>) {
      const f = vi.fn(async () => { const s = steps[Math.min(f.mock.calls.length, steps.length) - 1]!; return new Response(JSON.stringify(s.body), { status: s.status }); });
      vi.stubGlobal('fetch', f);
      act(() => root.render(<Compare docId={11} docName="commit" query={{ project: null }} />));
      await advance(0);
      return f;
    }
    const hubCalled = () => cells()[0]?.[1];
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('계산 중(202)이면 비워 두고 기다렸다가 값이 오면 그린다', async () => {
      const f = await show(computing, computing, ready);
      expect(container.innerHTML).toBe('');
      await advance(2_000);
      expect(hubCalled()).toBe('30');
      await advance(60_000);
      expect(f).toHaveBeenCalledTimes(3);
    });

    it('지난 값(stale)을 먼저 보이고 새 값이 오면 바꾼다', async () => {
      await show(stale, ready);
      expect(hubCalled()).toBe('20');
      await advance(1_000);
      expect(hubCalled()).toBe('30');
    });

    it('지난 값을 보이던 중 실패하면 보던 값을 두고, 처음부터 실패하면 읽지 못함 한 줄', async () => {
      await show(stale, failed);
      await advance(5_000);
      expect(hubCalled()).toBe('20');
      act(() => root.render(<div />));
      act(() => useViewStore.setState({ views: new Map() })); // 받은 적이 없는 때
      await show(failed);
      expect(container.textContent).toContain('ui:docs-health.projects.unreadable');
    });

    it('새 값이 끝내 오지 않으면 다시 읽기를 멈추고 보던 값을 둔다', async () => {
      const f = await show(stale);
      await advance(COMPUTING_GIVE_UP_MS + 5_000);
      const n = f.mock.calls.length;
      await advance(30_000);
      expect(f).toHaveBeenCalledTimes(n);
      expect(hubCalled()).toBe('20');
    });
  });
});
