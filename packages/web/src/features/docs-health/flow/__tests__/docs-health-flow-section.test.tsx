/**
 * 문서 건강 ③ 연계 흐름 — 관계 그래프를 문서 건강 화면 3차 자리(문서 표 아래)와 상세 [연계 흐름] 탭에 두는 부품.
 *
 * 배경: 예전에는 관계 그래프가 메타 문서 화면 위쪽 절반을 차지했다. 시안(docs-health.html 3차 절,
 *   docs-health-detail.html [연계 흐름] 탭)은 문서 표 아래 절과 상세 패널 탭으로 옮긴다(기획 D4).
 *   그래프 자체(강조·재중심·읽지 못함·이웃만 보기)는 MetaDocsFlow 그대로 쓴다.
 * 소유: 이 부품과 MetaDocsFlow·flow-* 는 메타 조수, 본 화면 레이아웃은 웹 조수, 상세는 ops(각자 이 부품을 한 줄로 둔다).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { DocsHealthFlowSection, flowRowOfDoc } from '../DocsHealthFlowSection';
import { LANGS, msg } from '../../../../test-support/locales';

const row = { type: 'skill', name: 'commit', id: 7 };

describe('DocsHealthFlowSection — 본 화면 3차 절', () => {
  it('절 머리(연계 흐름)와 설명을 그리고, 문서를 골랐으면 그래프(MetaDocsFlow)를 담는다', () => {
    const html = renderToStaticMarkup(createElement(DocsHealthFlowSection, { activeRow: row }));
    expect(html).toContain('<section');
    expect(html).toContain('ui:docs-health.flow.title');
    expect(html).toContain('ui:docs-health.flow.hint');
    expect(html).toContain('id="metaDocsFlowRegion"');
  });

  it('문서를 안 골랐으면 그래프 대신 "문서를 고르면" 빈 상태', () => {
    const html = renderToStaticMarkup(createElement(DocsHealthFlowSection, { activeRow: null }));
    expect(html).toContain('ui:docs-health.flow.empty');
    expect(html).not.toContain('id="metaDocsFlowRegion"');
  });
});

describe('DocsHealthFlowSection — 상세 패널 변형', () => {
  it('panel 은 절 머리 없이 그래프만, 높이가 낮은 변형 클래스', () => {
    const html = renderToStaticMarkup(createElement(DocsHealthFlowSection, { activeRow: row, variant: 'panel' }));
    expect(html).not.toContain('<section');
    expect(html).not.toContain('ui:docs-health.flow.title');
    expect(html).toContain('dh-flow--panel');
    expect(html).toContain('id="metaDocsFlowRegion"');
  });
});

describe('flowRowOfDoc — 문서 건강 문서 행 → 그래프 중심', () => {
  it('kind·name·id 를 그래프 중심 행으로 바꾼다(본 화면·상세 공용)', () => {
    expect(flowRowOfDoc({ id: 7, kind: 'skill', name: 'commit' })).toEqual(row);
  });
});

describe('연계 흐름 문구 — 4개 언어', () => {
  it('절 머리·설명·빈 상태가 모든 언어에 있다', () => {
    for (const lang of LANGS) {
      for (const key of ['docs-health.flow.title', 'docs-health.flow.hint', 'docs-health.flow.empty']) {
        expect(msg(lang, key, 'ui'), `${lang} ${key}`).toBeTruthy();
      }
    }
  });
});
