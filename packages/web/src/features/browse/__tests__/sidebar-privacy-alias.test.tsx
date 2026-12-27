/**
 * 왼쪽 프로젝트 목록 가리기(5.0.1, E5 빈틈) — 가리는 중이면 이름·툴팁이 '프로젝트 n' 고정 별칭.
 * 선택 키(data-project·onSelect)는 원래 이름 그대로, '전체' 행은 그대로.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ProjectList, MetaProjectList } from '../Sidebar';
import { setPrivacyMask } from '../../../lib/privacy-mask';

const PROJECTS = [
  { project_name: 'alpha-secret', total_tokens: 1000, active_count: 1, project_alias_no: 3 },
  { project_name: 'beta-secret', total_tokens: 500, active_count: 0, project_alias_no: null },
];

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  globalThis.__setTestT?.((key, vars) => (vars && 'n' in vars ? `${key}#${String(vars.n)}` : key));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  act(() => setPrivacyMask(false));
  document.body.innerHTML = '';
});

function names(): { text: string; tip: string | null; project: string | null }[] {
  return [...container.querySelectorAll('tr[data-project]')]
    .filter((tr) => tr.getAttribute('data-project') !== '__global__')
    .map((tr) => {
      const cell = tr.querySelector('.cell-proj-name')!;
      return { text: cell.textContent ?? '', tip: cell.getAttribute('data-tip'), project: tr.getAttribute('data-project') };
    });
}

describe('왼쪽 프로젝트 목록 — 가리기 별칭', () => {
  it('가리면 이름·툴팁이 프로젝트 n(번호 없으면 번호 없는 가림), 선택 키는 원래 이름', () => {
    act(() => setPrivacyMask(true));
    act(() => root.render(<table><tbody><ProjectList projects={PROJECTS} selectedProject={null} isMetaMode={false} metaCounts={null} /></tbody></table>));
    expect(names()).toEqual([
      { text: 'ui:privacy.project#3', tip: 'ui:privacy.project#3', project: 'alpha-secret' },
      { text: 'ui:privacy.content', tip: 'ui:privacy.content', project: 'beta-secret' },
    ]);
    expect(container.textContent).not.toContain('secret');
  });

  it('문서 건강 쪽 목록(MetaProjectList)도 같다', () => {
    act(() => setPrivacyMask(true));
    act(() => root.render(<table><tbody><MetaProjectList projects={PROJECTS} selectedProject={null} metaCounts={{ total: 2, global: 0, projects: {} }} /></tbody></table>));
    expect(names().map((n) => [n.text, n.tip, n.project])).toEqual([
      ['ui:privacy.project#3', 'ui:privacy.project#3', 'alpha-secret'],
      ['ui:privacy.content', 'ui:privacy.content', 'beta-secret'],
    ]);
    expect(container.querySelector('tr[data-project="__global__"]')).not.toBeNull();
  });

  it('가리지 않으면 원래 이름', () => {
    act(() => root.render(<table><tbody><ProjectList projects={PROJECTS} selectedProject={null} isMetaMode={false} metaCounts={null} /></tbody></table>));
    expect(names().map((n) => n.text)).toEqual(['alpha-secret', 'beta-secret']);
  });
});
