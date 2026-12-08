/**
 * 요청 행 CACHE·DURATION 셀 — 표시 조건 회귀 테스트 (ux-clarity A7).
 *
 * 재현한 버그:
 *  - CACHE 열은 prompt 행에서만 값을 보여 줬다. 최근 요청의 대부분인 tool_call·response 행은
 *    cache_read 를 갖고 있는데도 전부 '—' 라 "캐시가 수집되지 않는다"로 보였다.
 *  - prompt·response 행은 duration 을 측정하지 않아 0 인데 '0ms' 로 보였다.
 *
 * 검증 핵심:
 *  - cache_read > 0 이면 타입과 관계없이 값을 보이고, 0 이면 '—'.
 *  - duration 0·누락은 '—'(측정 안 함), 양수는 기존 형식(ms·s).
 */

import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RequestRow } from '../index';

function row(type: 'prompt' | 'tool_call' | 'response', extra: Record<string, unknown> = {}) {
  return {
    id: `r-${type}`,
    type,
    session_id: 's1',
    tokens_input: 2,
    tokens_output: 100,
    tokens_total: 102,
    timestamp: Date.parse('2026-04-28T10:00:00Z'),
    model: null,
    tool_name: type === 'tool_call' ? 'Bash' : undefined,
    duration_ms: 0,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    ...extra,
  };
}

function cell(html: string, name: string): string {
  const m = html.match(new RegExp(`<td[^>]*data-cell="${name}"[^>]*>([^<]*)</td>`));
  return m ? m[1] : '(없음)';
}

function render(r: ReturnType<typeof row>): string {
  return renderToStaticMarkup(
    <table><tbody><RequestRow r={r as never} opts={{ showSession: false }} /></tbody></table>,
  );
}

describe('CACHE 셀', () => {
  it('tool_call 행도 cache_read 를 보인다', () => {
    expect(cell(render(row('tool_call', { cache_read_tokens: 124_597, duration_ms: 34 })), 'cache')).toBe('124.6k');
  });
  it('response 행도 cache_read 를 보인다', () => {
    expect(cell(render(row('response', { cache_read_tokens: 1500 })), 'cache')).toBe('1.5k');
  });
  it('cache_read 0 이면 —', () => {
    expect(cell(render(row('tool_call', { duration_ms: 10 })), 'cache')).toBe('—');
  });
});

describe('DURATION 셀', () => {
  it('측정하지 않은 0 은 —', () => {
    expect(cell(render(row('prompt')), 'duration')).toBe('—');
    expect(cell(render(row('response')), 'duration')).toBe('—');
  });
  it('양수는 기존 형식', () => {
    expect(cell(render(row('tool_call', { duration_ms: 34 })), 'duration')).toBe('34ms');
    expect(cell(render(row('tool_call', { duration_ms: 2500 })), 'duration')).toBe('2.5s');
  });
});
