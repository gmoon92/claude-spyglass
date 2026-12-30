/**
 * 문서 건강 가리기(5.0.1 E5 빈틈·기획 결정 C) — 가리는 중이면
 *   - 걸린 프로젝트·규칙 범위·저장소 루트는 '프로젝트 n' 고정 별칭(서버 project_alias_no)
 *   - 규칙 출처 문장은 숨기고 '가리는 중에는 규칙 문장을 숨깁니다' 한 줄, 출처 경로는 가림
 *   - 찾는 명령(규칙에서 뽑은 일반 명령)은 보이고, 근거 턴의 실제 명령 원문은 가림
 *   - 툴팁(data-tip·title)에 규칙 문장·원래 프로젝트 이름이 남지 않는다
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { parseDocsHealth, type DocsHealth } from '../../../lib/docs-health-api';
import { mergedData } from '../../../test-support/docs-health-fixture';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { DocsHealthDetail } from '../DocsHealthDetail';
import { DocsHealthOverview } from '../DocsHealthOverview';

// 판정 사례를 주지 않는 서버(404) — 5.0 판정 칸을 그린다. 응답 전에는 본문이 스켈레톤이다(docs-health-frame.test).
vi.mock('../judge/use-doc-cases', () => ({
  useDocCases: () => ({ status: 'unavailable', data: null, done: null, failed: false, busy: false, judge: () => {}, undo: () => {}, reload: () => {}, revision: 0 }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const data = (): DocsHealth => parseDocsHealth({ ...mergedData(), project_alias_no: { hub: 1, toy: 2 } })!;

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => (vars && 'n' in vars ? `${key}#${String(vars.n)}` : key));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => setPrivacyMask(true));
});
afterEach(() => {
  act(() => root.unmount());
  act(() => setPrivacyMask(false));
  document.body.innerHTML = '';
});

function mount(node: ReactElement): void {
  act(() => root.render(<MemoryRouter>{node}</MemoryRouter>));
}
const tips = () => [...container.querySelectorAll('[data-tip],[title],[aria-description]')].map((e) => `${e.getAttribute('data-tip') ?? ''} ${e.getAttribute('title') ?? ''} ${e.getAttribute('aria-description') ?? ''}`).join('\n');

describe('문서 건강 상세 — 가리는 중', () => {
  it('규칙 문장 대신 안내 한 줄, 찾는 명령은 보이고 근거 턴 명령은 가림, 걸린 프로젝트·저장소 루트는 별칭', () => {
    mount(<DocsHealthDetail dateRange={{}} data={data()} docId={11} onClose={() => {}} onOpenDoc={() => {}} />);
    const text = container.textContent ?? '';
    // 규칙 출처 문장 숨김 + 안내 한 줄(규칙 수만큼이 아니라 규칙 절에 한 번).
    expect(text).not.toContain('Skill("push")');
    expect(container.querySelectorAll('.dhd-rule-masked')).toHaveLength(1);
    expect(container.querySelector('.dhd-rule-masked')!.textContent).toBe('ui:docs-health.detail.rules.masked-note');
    // 출처 경로는 가림.
    expect(text).not.toContain('/repo/hub');
    // 찾는 명령은 보인다(일반 명령), 근거 턴의 실제 명령 원문은 가림.
    expect([...container.querySelectorAll('.dhd-scope code')].map((c) => c.textContent)).toContain('git push');
    expect(text).not.toContain('git push origin main');
    // 걸린 프로젝트 — 이름마다 별칭.
    expect(text).toContain('ui:privacy.project#1, ui:privacy.project#2');
    // 저장소 루트 — 프로젝트 별칭.
    expect(container.querySelector('.dhd-scope')!.textContent).toContain('ui:privacy.project#1');
    // 툴팁에도 원문 없음.
    expect(tips()).not.toMatch(/Skill\("push"\)|\/repo\/|\bhub\b|\btoy\b/);
    expect(text).not.toMatch(/\bhub\b|\btoy\b/);
  });

  it('근거 턴의 줄인 세션 번호는 전체 번호를 설명으로 읽고, 가리는 중에는 읽지 않는다', () => {
    mount(<DocsHealthDetail dateRange={{}} data={data()} docId={11} onClose={() => {}} onOpenDoc={() => {}} />);
    const described = () => container.querySelector('.dhd-turn-side')!.getAttribute('aria-description');
    expect(described()).toBeNull();
    act(() => setPrivacyMask(false));
    expect(described()).toBe('s-1');
  });
});

describe('문서 건강 본 화면 — 가리는 중', () => {
  it('규칙 범위는 프로젝트 별칭, 찾는 명령은 보이고 툴팁에도 그대로', () => {
    mount(<DocsHealthOverview health={{ status: 'ready', data: data(), refreshing: false, refresh: () => {} }} onOpenDoc={() => {}} />);
    expect(container.querySelector('[data-basis="scope"] dd')!.textContent).toBe('ui:privacy.project#1');
    const sig = container.querySelector('.dh-sig')!;
    expect(sig.textContent).toBe('git push');
    expect(sig.getAttribute('data-tip')).toBe('git push');
    expect(container.textContent ?? '').not.toMatch(/\bhub\b|\/repo\//);
  });
});
