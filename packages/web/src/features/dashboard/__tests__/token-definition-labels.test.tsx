/**
 * 상단 '요청·토큰'과 좌하단 24시간 토큰 카드 — 정의 표시 회귀 테스트 (ux-clarity A6).
 *
 * 결정(사용자): 토큰 = 프록시 실측 기준, 기본 표시는 캐시 포함 전체. 프록시를 거치지 않은 세션이 섞이면
 * 훅 추정값을 쓰고 화면에 '추정' 을 표시한다.
 *
 * 재현한 버그:
 *  - 상단 툴팁은 "prompt · tool_call · system 요청의 총합", 토큰은 "입력 + 출력, cache 포함" 이라고 했지만
 *    실제 값은 도구 행 수·캐시 제외였다(문구와 값이 서로 달랐다).
 *  - 24시간 카드는 툴팁이 연결되지 않아 무엇을 센 숫자인지 알 수 없었다.
 *  - 추정 여부를 보여 주지 않았다.
 *
 * 결정론: t stub(key→`t:key`) 주입 — obs-panel.test.tsx 와 같은 방식.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { i18next } from '../../../lib/i18n';
import { BurnRateCard } from '../ObsPanel';
import { TimelineMeta } from '../../../components/TimelineMeta';
import koUi from '../../../../locales/ko/ui.json';
import enUi from '../../../../locales/en/ui.json';
import jaUi from '../../../../locales/ja/ui.json';
import zhUi from '../../../../locales/zh/ui.json';

beforeAll(async () => { await i18next.changeLanguage('en'); });
afterAll(async () => { await i18next.changeLanguage('ko'); });
beforeEach(() => {
  (globalThis as { __setTestT?: (fn: (key: string) => string) => void }).__setTestT?.((key) => `t:${key}`);
});

const BASE = {
  totalSessions: 3, totalRequests: 10, totalTokens: 275_842_877, activeSessions: 1,
  avgDurationMs: null, p95DurationMs: null, errorRate: null,
};

function statAttr(html: string, id: string): string | null {
  const m = html.match(new RegExp(`<div[^>]*data-stat-tooltip="([^"]*)"[^>]*>\\s*<span[^>]*id="${id}"`));
  return m ? m[1] : null;
}

describe('TimelineMeta — 요청·토큰', () => {
  it('요청·토큰 툴팁은 새 정의 키를 가리킨다', () => {
    const html = renderToStaticMarkup(<TimelineMeta summary={BASE} />);
    expect(statAttr(html, 'statRequests')).toBe('api-requests');
    expect(statAttr(html, 'statTokens')).toBe('tokens-total');
  });

  it('추정이 섞이면 요청·토큰 라벨에 추정 표시를 붙인다', () => {
    const html = renderToStaticMarkup(
      <TimelineMeta summary={{ ...BASE, tokensEstimated: true, estimatedTokens: 1000 }} />,
    );
    expect(html.match(/t:ui:html\.timeline-meta\.estimated/g)?.length).toBe(2);
  });

  it('추정이 없으면 표시하지 않는다', () => {
    const html = renderToStaticMarkup(<TimelineMeta summary={{ ...BASE, tokensEstimated: false }} />);
    expect(html).not.toContain('timeline-meta.estimated');
  });
});

describe('BurnRateCard — 24시간 토큰', () => {
  const payload = { buckets: [{ tokens: 100 }], current_total: 100, yesterday_same_window: 0, delta_pct: null };

  it('카드에 새 정의 툴팁을 연결한다', () => {
    const html = renderToStaticMarkup(<BurnRateCard payload={payload} />);
    expect(html).toContain('data-obs-tooltip="token-24h"');
  });

  it('추정이 섞이면 추정 표시를 보인다', () => {
    const html = renderToStaticMarkup(<BurnRateCard payload={{ ...payload, estimated: true, estimated_tokens: 40 }} />);
    expect(html).toContain('t:ui:obs-panel.estimated');
  });

  it('추정이 없으면 표시하지 않는다', () => {
    const html = renderToStaticMarkup(<BurnRateCard payload={payload} />);
    expect(html).not.toContain('obs-panel.estimated');
  });
});

describe('새 문구 키 — 4개 언어', () => {
  it('툴팁·추정 표시 키가 모두 있다', () => {
    for (const ui of [koUi, enUi, jaUi, zhUi] as Array<Record<string, Record<string, any>>>) {
      expect(ui['stat-tooltip']['api-requests'].title).toBeTruthy();
      expect(ui['stat-tooltip']['api-requests'].desc).toBeTruthy();
      expect(ui['stat-tooltip']['tokens-total'].title).toBeTruthy();
      expect(ui['stat-tooltip']['tokens-total'].desc).toBeTruthy();
      expect(ui['obs-tooltip']['token-24h'].title).toBeTruthy();
      expect(ui['obs-tooltip']['token-24h'].desc).toBeTruthy();
      expect(ui.html['timeline-meta'].estimated).toBeTruthy();
      expect(ui['obs-panel'].estimated).toBeTruthy();
    }
  });
});
