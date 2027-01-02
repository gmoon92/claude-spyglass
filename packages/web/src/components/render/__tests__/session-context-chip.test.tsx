/**
 * 세션 목록 컨텍스트 칩(ux-clarity F1) — 판정(sessionContextChip)과 SessionRow 렌더.
 *
 * 칩: 현재 컨텍스트 % 를 숫자로. 진행 중 세션이 70% 이상이면 경고, 85% 이상이면 압축 임박(서버 stage).
 *   압축 직후(다음 요청 전)는 압축 전 값을 보이지 않고 대기 표시. 끝난 세션은 경고하지 않는다.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { sessionContextChip } from '../session-context';
import { SessionRow } from '../SessionRow';

const t = (k: string, v?: Record<string, unknown>) => (v ? `${k}|${JSON.stringify(v)}` : k);
const item = (over: Record<string, unknown> = {}) => ({
  latest_pct: 0.42, latest_context_tokens: 420_000, latest_at: 1, stage: null, awaiting_post_compact: false, ...over,
});

describe('sessionContextChip', () => {
  it('값이 없으면 칩을 그리지 않는다', () => {
    expect(sessionContextChip(null, 'live', t)).toBeNull();
    expect(sessionContextChip(undefined, 'live', t)).toBeNull();
  });

  it('보통 — 반올림한 % 와 차분한 톤', () => {
    expect(sessionContextChip(item(), 'live', t)).toEqual({
      label: '42%', tone: 'muted', tip: 'session:rows.context.tip|{"pct":42}',
    });
  });

  it('모델의 한도로 나눈 몫이면 그 한도를 말한다', () => {
    const tip = (why: 'model' | 'default') => sessionContextChip(item({ basis: { max: 1_000_000, why } }), 'live', t)!.tip;
    expect(tip('model')).toContain('ui:context.of-model');
    expect(tip('default')).toBe('session:rows.context.tip|{"pct":42}');
  });

  it('진행 중 세션의 warn·critical 은 경고·압축 임박 톤과 문구', () => {
    expect(sessionContextChip(item({ latest_pct: 0.74, stage: 'warn' }), 'live', t)).toMatchObject({
      label: '74%', tone: 'warn', tip: 'session:rows.context.warn|{"pct":74}',
    });
    expect(sessionContextChip(item({ latest_pct: 0.91, stage: 'critical' }), 'stale', t)).toMatchObject({
      label: '91%', tone: 'error', tip: 'session:rows.context.critical|{"pct":91}',
    });
  });

  it('끝난 세션은 높아도 경고하지 않는다', () => {
    expect(sessionContextChip(item({ latest_pct: 0.91, stage: 'critical' }), 'ended', t)).toMatchObject({
      label: '91%', tone: 'muted', tip: 'session:rows.context.tip|{"pct":91}',
    });
  });

  it('압축 후 측정 대기면 압축 전 % 대신 대기 표시', () => {
    expect(sessionContextChip(item({ latest_pct: 0.97, awaiting_post_compact: true }), 'live', t)).toEqual({
      label: '▦', tone: 'muted', tip: 'ui:anomaly.context-saturation.awaiting.tooltip',
    });
  });
});

describe('SessionRow — 컨텍스트 칩', () => {
  const s = { id: 'abcdef1234567890', live_state: 'live', total_tokens: 1000 };

  it('ctx 가 있으면 sess-row-ctx 칩을 톤·툴팁과 함께 그린다', () => {
    const html = renderToStaticMarkup(SessionRow({ s, isSelected: false, t, ctx: item({ latest_pct: 0.88, stage: 'critical' }) }));
    expect(html).toContain('class="sess-row-ctx"');
    expect(html).toContain('data-tone="error"');
    expect(html).toContain('>88%<');
  });

  it('ctx 가 없으면 칩이 없다(기존 행 그대로)', () => {
    const html = renderToStaticMarkup(SessionRow({ s, isSelected: false, t }));
    expect(html).not.toContain('sess-row-ctx');
  });
});
