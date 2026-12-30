/**
 * 문서 건강 ③ 연계 흐름(5.1 HR4) — 기간 전체 흐름 부품(시안 docs-flow.js).
 *
 * 고정하는 것:
 *  - 절(본 화면)·패널 변형 자리와 읽는 중 상태, 문서 0개면 그리지 않음(DE2).
 *  - DocsFlowView: 1차 상위 흐름 문장(원인처럼 쓰지 않음 — child 만 "불림"), 손 칸은 규칙 있는 흐름만 숫자·없으면 빈칸,
 *    지침 적용 중은 턴 칸 보조 줄. 2차 그래프 앞·가운데·뒤와 선 네 종류, 범례(없는 종류 표시). 3차 고른 선의 근거 턴
 *    (발췌는 가리기 대상, 세션 턴 링크, 손으로·지침 적용 중 꼬리표). 패널은 세로·머리 줄 없음. 가운데 흐름이 없으면 빈 상태.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement, type ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { DocsHealthFlowSection, flowRowOfDoc } from '../DocsHealthFlowSection';
import { DocsFlowView, type DocsFlowViewProps } from '../DocsFlowView';
import type { DocsFlow, FlowEdge } from '../../../../lib/docs-health-flow-api';
import { LANGS, msg } from '../../../../test-support/locales';

const wrap = (el: ReactElement): string => renderToStaticMarkup(createElement(MemoryRouter, null, el));
const ref = (name: string, kind: 'skill' | 'agent' = 'skill') => ({ kind, name });
const edge = (rel: FlowEdge['rel'], a: [string, 'skill' | 'agent'], b: [string, 'skill' | 'agent'], turns: number, extra: Partial<FlowEdge> = {}): FlowEdge => ({
  key: `${rel}:${a[1]}:${a[0]}>${b[1]}:${b[0]}`, from: ref(...a), to: ref(...b), rel, turns, guided: 0, manual: 0, ruled: false, ...extra,
});
const PUSH = edge('same', ['commit', 'skill'], ['push', 'skill'], 4, { guided: 15, manual: 8, ruled: true });
const flow: DocsFlow = {
  range: { from: 0, to: 1 }, groups: 40,
  nodes: [{ ...ref('commit'), calls: 43, self: 14, ruled: true }, { ...ref('push'), calls: 4, self: 0, ruled: true }],
  edges: [
    PUSH,
    edge('next', ['Explore', 'agent'], ['commit', 'skill'], 2),
    edge('child', ['commit', 'skill'], ['text-review', 'skill'], 1),
    edge('same', ['Explore', 'agent'], ['claude-code-guide', 'agent'], 5),
  ],
  top: [PUSH.key, 'same:agent:Explore>agent:claude-code-guide'],
};
const view = (p: Partial<DocsFlowViewProps> = {}): string => wrap(createElement(DocsFlowView, {
  flow, center: ref('commit'), selectedKey: null, onSelect: () => {}, onRecenter: () => {}, onMoreEvidence: () => {},
  evidence: { status: 'idle', data: null }, ...p,
}));

describe('DocsHealthFlowSection — 자리와 읽는 중', () => {
  it('본 화면은 절 머리와 설명, 처음에는 읽는 중 뼈대', () => {
    const html = wrap(createElement(DocsHealthFlowSection, { activeRow: null }));
    expect(html).toContain('<section');
    expect(html).toContain('ui:docs-health.flow.title');
    expect(html).toContain('ui:docs-health.flow.hint');
    expect(html).toContain('aria-busy="true"');
  });

  it('패널은 절 머리 없이 세로 변형', () => {
    const html = wrap(createElement(DocsHealthFlowSection, { activeRow: flowRowOfDoc({ id: 7, kind: 'skill', name: 'commit' }), variant: 'panel' }));
    expect(html).not.toContain('<section');
    expect(html).toContain('dh-flow--panel');
    expect(html).toContain('fl-host compact');
  });

  it('문서가 0개면 그리지 않는다', () => {
    expect(wrap(createElement(DocsHealthFlowSection, { activeRow: null, docCount: 0 }))).toBe('');
  });
});

describe('DocsFlowView — 1차 상위 흐름', () => {
  it('본 화면은 기간 전체 상위 흐름을 문장과 턴·손 칸으로', () => {
    const html = view();
    expect(html).toContain('fl-top-head');
    expect(html).toContain('ui:docs-health.flow.sent.same');
    // 규칙 있는 흐름은 손 칸 숫자, 지침 적용 중은 보조 줄, 손볼 표식
    expect(html).toContain('ui:docs-health.flow.guided-sub');
    expect(html).toMatch(/class="data-num">8</);
    expect(html).toContain('class="dh-fix-mark"');
    // 규칙 없는 흐름은 손 칸 빈칸(툴팁)
    expect(html).toContain('data-tip="ui:docs-health.flow.no-rule"');
  });
});

describe('DocsFlowView — 2차 그래프', () => {
  it('앞·가운데·뒤 칸과 선 종류, 고른 문서가 가운데', () => {
    const html = view();
    expect(html).toContain('ui:docs-health.flow.col-prev');
    expect(html).toContain('ui:docs-health.flow.col-next');
    expect(html).toContain('fl-edge same');
    expect(html).toContain('fl-edge next');
    expect(html).toContain('fl-edge child');
    expect(html).toContain('fl-node center');
    expect(html).toContain('>Explore<');
    expect(html).toContain('ui:docs-health.flow.manual-mark');
    // 이름(aria-label)에 없는 「두 번 누르면 가운데로」를 화면 읽기 도구도 읽는다.
    expect(html).toMatch(/<g class="fl-node [^>]*aria-description="ui:docs-health\.flow\.node-tip/);
  });

  it('범례는 네 종류, 가운데 문서에 없는 종류는 없음 표시', () => {
    const html = view();
    expect(html).toContain('ui:docs-health.flow.rel.co');
    expect(html).toMatch(/class="is-none"[^]*ui:docs-health.flow.rel.co[^]*ui:docs-health.flow.legend-none/);
  });

  it('호출 수와 이어서 다시 부른 수를 그래프 머리에', () => {
    const html = view();
    expect(html).toContain('ui:docs-health.flow.calls');
    expect(html).toContain('ui:docs-health.flow.self');
  });

  it('패널은 세로(340) 그래프, 머리 줄 없음', () => {
    const html = view({ compact: true });
    expect(html).toContain('viewBox="0 0 340');
    expect(html).not.toContain('fl-top-head');
  });

  it('가운데 문서의 흐름이 없으면 빈 상태', () => {
    expect(view({ center: ref('lonely') })).toContain('ui:docs-health.flow.state.empty-title');
  });
});

describe('DocsFlowView — 3차 근거 턴', () => {
  const evidence = {
    status: 'ready' as const,
    data: {
      key: PUSH.key, total: 27,
      turns: [
        { session_id: 'a1c3e9ff-0000', turn_id: 'a1c3e9ff-0000-T41', at: 1, project: 'hub', kind: 'manual' as const, excerpt: '커밋하고 올려 줘' },
        { session_id: 'a1c3e9ff-0000', turn_id: 'a1c3e9ff-0000-T7', at: 0, project: 'hub', kind: 'guided' as const, excerpt: null },
      ],
    },
  };

  it('선을 고르면 근거 턴 목록 — 발췌는 가리기 대상, 세션 턴 링크, 꼬리표', () => {
    const html = view({ selectedKey: PUSH.key, evidence });
    expect(html).toContain('fl-evidence');
    expect(html).toContain('dh-masked');
    expect(html).toContain('커밋하고 올려 줘');
    expect(html).toContain('href="/sessions/a1c3e9ff-0000?turn=a1c3e9ff-0000-T41"');
    expect(html).toContain('ui:docs-health.flow.tag-manual');
    expect(html).toContain('ui:docs-health.flow.tag-guided');
    expect(html).toContain('ui:docs-health.flow.excerpt-none');
    expect(html).toContain('ui:docs-health.flow.ev-count');
    expect(html).toContain('ui:docs-health.flow.ev-more');
    expect(html).toMatch(/class="fl-turn-go data-num"[^>]*aria-description="a1c3e9ff-0000"/);
  });

  it('선을 안 골랐으면 안내 한 줄', () => {
    expect(view()).toContain('ui:docs-health.flow.pick-hint');
  });

  it('근거를 읽지 못하면 안내', () => {
    expect(view({ selectedKey: PUSH.key, evidence: { status: 'unreadable', data: null } })).toContain('ui:docs-health.flow.ev-fail');
  });
});

describe('flowRowOfDoc', () => {
  it('kind·name·id 를 가운데 행으로', () => {
    expect(flowRowOfDoc({ id: 7, kind: 'skill', name: 'commit' })).toEqual({ type: 'skill', name: 'commit', id: 7 });
  });
});

describe('연계 흐름 문구 — 4개 언어', () => {
  it('부품이 쓰는 문구가 모든 언어에 있다', () => {
    const keys = ['title', 'hint', 'sent.child', 'sent.same', 'sent.next', 'sent.co', 'rel.child', 'rel.same', 'rel.next', 'rel.co',
      'col-manual', 'no-rule', 'guided-sub', 'pick-hint', 'state.empty-title', 'state.fail-title', 'state.none-title', 'what.skill', 'what.guided', 'what.manual'];
    for (const lang of LANGS) for (const k of keys) expect(msg(lang, `docs-health.flow.${k}`, 'ui'), `${lang} ${k}`).toBeTruthy();
  });

  it('손으로 한 실행 근거 줄은 문서 이름을 따옴표로 감싸고 "그 문서 대신 손으로" 를 말한다(5.1.0 2차, 조사 붙음 막기)', () => {
    const quoted = /['‘’“”「」]\{\{b\}\}['‘’“”「」]/;
    for (const lang of LANGS) expect(msg(lang, 'docs-health.flow.what.manual', 'ui'), lang).toMatch(quoted);
    expect(msg('ko', 'docs-health.flow.what.manual', 'ui')).toBe("{{a}} 다음 '{{b}}' 문서 대신 손으로 실행");
    expect(msg('en', 'docs-health.flow.what.manual', 'ui')).toBe("After {{a}}, done by hand instead of '{{b}}'");
  });

  it('한국어 문구는 문서 이름 바로 뒤에 조사를 붙이지 않는다(받침에 따라 틀림)', () => {
    const PARTICLE = /\{\{(?:a|b|name)\}\}(?:을|를|이|가|은|는|와|과|의|로|으로)(?:\s|$|[,.])/;
    const keys = ['sent.child', 'sent.same', 'sent.next', 'sent.co', 'what.skill', 'what.guided', 'what.manual', 'state.empty-title', 'ev-center', 'graph-title', 'graph-aria', 'node-tip'];
    // 이름 바로 뒤 조사, 또는 띄어 쓴 조사(옛 '{{b}} 를') 둘 다 막는다.
    const bad = keys.map((k) => [k, msg('ko', `docs-health.flow.${k}`, 'ui') ?? ''] as const)
      .filter(([, v]) => PARTICLE.test(v) || /\}\} (?:을|를|이|가|은|는|와|과)(?:\s|$)/.test(v));
    expect(bad).toEqual([]);
  });

  it('문장 문구에 두 문서 자리가 다 있다', () => {
    for (const lang of LANGS) for (const r of ['child', 'same', 'next', 'co']) {
      const s = msg(lang, `docs-health.flow.sent.${r}`, 'ui');
      expect(s, `${lang} ${r}`).toContain('{{a}}');
      expect(s, `${lang} ${r}`).toContain('{{b}}');
    }
  });
});
