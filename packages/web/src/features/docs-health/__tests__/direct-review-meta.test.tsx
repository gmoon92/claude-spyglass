/**
 * 문서 건강 직접 대조(디자이너 3, 중간 대장 msg_01c6cb7b522a) — 메타 조수 몫 4건.
 *  #1 연계 흐름 '읽지 못함' 상자: 링크가 브라우저 기본 파랑·밑줄, 상자가 가운데·남은 높이 전체, 문장에 줄표.
 *  #10 연계 흐름 절 제목이 h2 18px — 손볼 문서·정리 후보와 같은 h3 14px.
 *  #8 패널이 열려 필터 줄이 접히면 검색 아이콘이 입력칸과 떨어진다(감싸는 묶음에 기준 위치가 없음).
 *  #7 에이전트 행의 실행 토큰 줄이 늦게 붙어 표가 밀린다 — 자리를 미리 잡는다.
 * 배치는 jsdom 으로 잴 수 없어 CSS 규칙을 읽어 고정한다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { UnreadableState } from '../../meta-docs/MetaDocsFlow';
import { DocsHealthFlowSection } from '../flow/DocsHealthFlowSection';
import { MetaDocsCatalog } from '../../meta-docs/MetaDocsCatalog';
import { LANGS, msg } from '../../../test-support/locales';

const css = (f: string) => readFileSync(join(__dirname, '../../../../assets/css', f), 'utf8');
const ruleOf = (text: string, selector: string) => text.match(new RegExp(`${selector.replace(/[.[\]"=()]/g, '\\$&')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

describe('#1 연계 흐름 읽지 못함 상자', () => {
  it('링크는 accent 토큰 클래스, 상자는 내용 높이·왼쪽 정렬·13px 회색', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(UnreadableState)));
    expect(html).toContain('class="flow-empty-action"');
    const flow = css('flow-diagram.css');
    expect(ruleOf(flow, '.meta-docs-flow-region .flow-empty-action')).toMatch(/color:\s*var\(--accent\)/);
    expect(ruleOf(flow, '.meta-docs-flow-region .flow-empty-action')).toMatch(/text-decoration:\s*none/);
    const box = ruleOf(flow, '.meta-docs-flow-region .flow-empty[data-flow-state="unreadable"]');
    expect(box).toMatch(/flex:\s*none/);
    expect(box).toMatch(/align-items:\s*flex-start/);
    expect(box).toMatch(/text-align:\s*left/);
  });
  it('문장에 줄표가 없다(4개 언어)', () => {
    for (const lang of LANGS) expect(msg(lang, 'meta-docs-view.flow.unreadable'), lang).not.toMatch(/[—–]/);
    expect(msg('ko', 'meta-docs-view.flow.unreadable')).toBe('관계 그래프를 읽지 못했습니다. 기록은 그대로 쌓입니다');
  });
});

describe('#10 연계 흐름 절 제목', () => {
  it('h2 가 아니라 다른 절과 같은 h3(dh-section-head)', () => {
    const html = renderToStaticMarkup(createElement(DocsHealthFlowSection, { activeRow: null }));
    expect(html).not.toContain('<h2');
    expect(html).toMatch(/<header class="[^"]*dh-section-head[^"]*"><h3>/);
    expect(ruleOf(css('flow-diagram.css'), '.dh-flow')).toMatch(/margin-top:\s*var\(--space-5\)/);
  });
});

describe('#8 검색 아이콘 기준 위치', () => {
  it('.meta-docs-search-wrap 이 position: relative 라 아이콘이 입력칸 안에 머문다', () => {
    expect(ruleOf(css('meta-docs.css'), '.meta-docs-search-wrap')).toMatch(/position:\s*relative/);
  });
});

describe('#7 에이전트 행 실행 토큰 줄 자리', () => {
  const rows = [{ id: 1, type: 'agent', name: 'helper', source: 'projectSettings', source_root: '/p', file_path: '/p/h.md', invocations: 1, last_used_at: 1, total_tokens: 10 }] as never;
  it('하위 작업 토큰을 아직 못 받았어도 같은 높이의 자리를 둔다', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, agentTokens: null }));
    expect(html).toContain('meta-doc-agent-run-tokens is-placeholder');
  });
  it('받은 뒤에는 실제 줄', () => {
    const agentTokens = new Map([['helper', { total: 43_200_000, input: 1, output: 1, cacheWrite: 1, cacheRead: 1, runs: 2 }]]);
    const html = renderToStaticMarkup(createElement(MetaDocsCatalog, { rows, agentTokens } as never));
    expect(html).toContain('ui:meta-docs-view.agent-run-tokens');
    expect(html).not.toContain('is-placeholder');
  });
});
