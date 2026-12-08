/**
 * 세션 상세 머리(FlowHead) 용어 툴팁 회귀 테스트 (ux-clarity D5).
 *
 * 재현한 문제:
 *  - 'IN'·'OUT' 이 영문 하드코딩이고 뜻 설명이 없었다(meta-title-in/out 문구는 있었지만 어디에도 연결되지 않음).
 *  - '복잡'·'중간' 배지와 비용 % 가 무엇을 기준으로 붙는지 알 수 없었다.
 *
 * 검증 핵심: 라벨은 언어리소스 키, 각 칸에 data-tip(뜻 설명) — t stub 은 키를 그대로 돌려준다.
 */
import './_dom-stub';
import { describe, it, expect, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FlowHead } from '../FlowHead';
import koSession from '../../../../locales/ko/session.json';
import enSession from '../../../../locales/en/session.json';
import jaSession from '../../../../locales/ja/session.json';
import zhSession from '../../../../locales/zh/session.json';

beforeEach(() => {
  globalThis.__setTestT?.((key) => key);
});

const TV = 'session:session-detail.turn-views';

describe('FlowHead — 입력·출력·복잡도·비중 툴팁', () => {
  const turn: any = { prompt: { preview: 'p' }, summary: { tool_call_count: 16, tokens_input: 10, tokens_output: 5, total_tokens: 50 } };
  // 렌더는 it 안에서 — describe 본문은 beforeEach(t stub 주입)보다 먼저 실행된다.
  const render = (): string => renderToStaticMarkup(<FlowHead activeTurn={turn} sessionTotalTokens={100} />);

  it("'IN'·'OUT' 대신 언어리소스 라벨, 뜻은 data-tip", () => {
    const html = render();
    expect(html).toContain(`${TV}.meta-in-label`);
    expect(html).toContain(`${TV}.meta-out-label`);
    expect(html).toContain(`data-tip="${TV}.meta-title-in"`);
    expect(html).toContain(`data-tip="${TV}.meta-title-out"`);
    expect(html).not.toMatch(/>\s*IN\s*</);
  });

  it('복잡도 배지와 비중 % 에 기준 설명', () => {
    const html = render();
    expect(html).toMatch(new RegExp(`id="fhComplexity"[^>]*data-tip="${TV}\\.complexity-high-title"|data-tip="${TV}\\.complexity-high-title"[^>]*id="fhComplexity"`));
    expect(html).toContain(`data-tip="${TV}.bar-pct-title"`);
  });

  it('중간 복잡도는 중간 설명', () => {
    const mid: any = { prompt: { preview: 'p' }, summary: { tool_call_count: 8, total_tokens: 25 } };
    expect(renderToStaticMarkup(<FlowHead activeTurn={mid} sessionTotalTokens={100} />)).toContain(`${TV}.complexity-mid-title`);
  });
});

describe('FlowHead 문구 — 4개 언어', () => {
  it.each([['ko', koSession], ['en', enSession], ['ja', jaSession], ['zh', zhSession]] as const)('%s — 새 키가 있고 설명에 영문 약어(IN/OUT)가 없다', (_l, s) => {
    const tv = (s as any)['session-detail']['turn-views'];
    for (const k of ['meta-in-label', 'meta-out-label', 'complexity-high-title', 'complexity-mid-title']) expect(tv[k], k).toBeTruthy();
    for (const k of ['meta-title-in', 'meta-title-out', 'bar-pct-title']) expect(tv[k], k).not.toMatch(/\bIN\b|\bOUT\b/);
  });
});
