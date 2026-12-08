/**
 * prompt 행 IN·OUT·CACHE 셀 — 직전 턴 값 표시 회귀 테스트 (ux-clarity A6).
 *
 * 재현한 버그:
 *  - prompt 행의 usage 는 UserPromptSubmit 시점 transcript 의 마지막 assistant 값, 즉 직전 턴 마지막
 *    API 호출 값이다. 그 프롬프트가 쓴 토큰처럼 IN·OUT·CACHE 열에 보여 오해를 낳았다
 *    (같은 값이 직전 response 행에도 이미 있다).
 *
 * 검증 핵심:
 *  - prompt 행은 IN·OUT·CACHE 를 '—' 로 두고, 왜 비었는지 툴팁(data-tip)으로 알린다.
 *  - tool_call·response 행은 지금처럼 값을 보인다.
 */

import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RequestRow } from '../index';
import koSession from '../../../../locales/ko/session.json';
import enSession from '../../../../locales/en/session.json';
import jaSession from '../../../../locales/ja/session.json';
import zhSession from '../../../../locales/zh/session.json';

function row(type: 'prompt' | 'tool_call' | 'response') {
  return {
    id: `r-${type}`,
    type,
    session_id: 's1',
    tokens_input: 1184,
    tokens_output: 25,
    tokens_total: 1209,
    timestamp: Date.parse('2026-04-28T10:00:00Z'),
    model: null,
    tool_name: type === 'tool_call' ? 'Bash' : undefined,
    duration_ms: 0,
    cache_read_tokens: 35_372,
    cache_creation_tokens: 100,
  };
}

function td(html: string, name: string): { text: string; tip: string | null } {
  const m = html.match(new RegExp(`<td([^>]*)data-cell="${name}"([^>]*)>([^<]*)</td>`));
  if (!m) return { text: '(없음)', tip: null };
  const attrs = `${m[1]} ${m[2]}`;
  const tip = attrs.match(/data-tip="([^"]*)"/);
  return { text: m[3], tip: tip ? tip[1] : null };
}

function render(r: ReturnType<typeof row>): string {
  return renderToStaticMarkup(
    <table><tbody><RequestRow r={r as never} opts={{ showSession: false }} /></tbody></table>,
  );
}

describe('prompt 행 토큰 셀', () => {
  it('IN·OUT·CACHE 를 — 로 둔다', () => {
    const html = render(row('prompt'));
    expect(td(html, 'in').text).toBe('—');
    expect(td(html, 'out').text).toBe('—');
    expect(td(html, 'cache').text).toBe('—');
  });

  it('빈 이유를 툴팁으로 알린다(4개 언어에 문구가 있다)', () => {
    const html = render(row('prompt'));
    expect(td(html, 'in').tip).toBe('session:rows.prompt-tokens-tip');
    for (const rows of [koSession.rows, enSession.rows, jaSession.rows, zhSession.rows]) {
      expect((rows as Record<string, unknown>)['prompt-tokens-tip']).toBeTruthy();
    }
  });

  it('tool_call·response 행은 값을 그대로 보인다', () => {
    for (const type of ['tool_call', 'response'] as const) {
      const html = render(row(type));
      expect(td(html, 'in').text).toBe('1.2k');
      expect(td(html, 'out').text).toBe('25');
      expect(td(html, 'cache').text).toBe('35.4k');
      expect(td(html, 'in').tip).toBeNull();
    }
  });
});
