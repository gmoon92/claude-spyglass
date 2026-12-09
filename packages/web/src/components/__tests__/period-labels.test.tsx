/**
 * 대시보드 기간 표시 회귀 테스트 (ux-clarity D2 — '최근 30분' 과 선택 기간 집계 분리).
 *
 * 재현한 버그:
 *  - 상단 '품질 · 전체 기간', '누적 · 전체 기간' 은 고정 문구였다. 숫자(/api/dashboard)는 기간 필터(activeRange)를
 *    따르는데, '오늘' 을 골라도 '전체 기간' 이라고 적혀 있었다.
 *  - 도넛(모델별)도 기간 필터를 따르지만 기간 표시가 없어, 차트 제목 '최근 30분 · 실시간' 의 숫자처럼 보였다.
 *
 * 검증 핵심:
 *  - rangeLabel: 프리셋은 드롭다운과 같은 라벨 키, 사용자 지정은 'YYYY-MM-DD ~ YYYY-MM-DD'.
 *  - TimelineMeta 묶음 라벨에 실제 기간을 넣는다. Chart 도넛 아래에 기간을 보인다.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { rangeLabel } from '../DateRangeDropdown';
import { TimelineMeta } from '../TimelineMeta';
import { Chart } from '../Chart';
import type { DataByKind } from '../chart-data';
import koUi from '../../../locales/ko/ui.json';
import enUi from '../../../locales/en/ui.json';
import jaUi from '../../../locales/ja/ui.json';
import zhUi from '../../../locales/zh/ui.json';

type TestT = (key: string, vars?: Record<string, unknown>) => string;
const t: TestT = (key, vars) => (vars?.period != null ? `${key}|${String(vars.period)}` : key);

beforeEach(() => {
  (globalThis as { __setTestT?: (fn: TestT) => void }).__setTestT?.(t);
});

describe('rangeLabel', () => {
  it('프리셋은 드롭다운 라벨 키', () => {
    expect(rangeLabel({ type: 'preset', value: 'today' }, t)).toBe('ui:main.date-filter.today.label');
  });
  it('null 은 전체', () => {
    expect(rangeLabel(null, t)).toBe('ui:main.date-filter.all.label');
  });
  it('사용자 지정은 날짜 범위', () => {
    const from = Date.UTC(2026, 11, 1, 12);
    const to = Date.UTC(2026, 11, 8, 12);
    expect(rangeLabel({ type: 'custom', from, to }, t)).toBe('2026-12-01 ~ 2026-12-08');
  });
});

const SUMMARY = {
  totalSessions: 1, totalRequests: 1, totalTokens: 1, activeSessions: 0,
  avgDurationMs: null, p95DurationMs: null, errorRate: null,
};

describe('TimelineMeta — 묶음 라벨에 실제 기간', () => {
  it("'오늘' 을 고르면 품질·누적 라벨에 '오늘'", () => {
    const html = renderToStaticMarkup(<TimelineMeta summary={SUMMARY} periodLabel="오늘" />);
    expect(html).toContain('ui:html.timeline-meta.quality-group-label-period|오늘');
    expect(html).toContain('ui:html.timeline-meta.volume-group-label-period|오늘');
    expect(html).not.toContain('ui:html.timeline-meta.quality-group-label<');
  });
});

const TOKENS = {
  modelTokens: { haiku: '#1', sonnet: '#2', opus: '#3', fable: '#7', mythos: '#8', other: '#9', external: '#4', synthetic: '#5', unknown: '#6' },
  cacheTokens: { read: '#7', creation: '#8', others: '#9' },
  typeColors: { prompt: '#a', tool_call: '#b', system: '#c' },
};

describe('Chart — 도넛 기간 표시', () => {
  const data: DataByKind = { type: [], model: [{ model: 'claude-opus-5-5', request_count: 5 }], cache: [] };
  it('donutPeriodLabel 을 주면 도넛 아래에 기간을 보인다', () => {
    const html = renderToStaticMarkup(createElement(Chart, {
      dataByKind: data, donutMode: 'model', timelineBuckets: [], tokens: TOKENS, donutPeriodLabel: '오늘',
    }));
    expect(html).toMatch(/class="donut-period"[^>]*>ui:chart\.period-label\|오늘</);
  });
  it('주지 않으면(세션 상세 컨텍스트 도넛) 기간 줄이 없다', () => {
    const html = renderToStaticMarkup(createElement(Chart, {
      dataByKind: data, donutMode: 'cache', timelineBuckets: [], tokens: TOKENS,
    }));
    expect(html).not.toContain('donut-period');
  });
});

describe('새 문구 키 — 4개 언어', () => {
  it('{{period}} 를 쓰는 키가 모두 있다', () => {
    for (const ui of [koUi, enUi, jaUi, zhUi] as unknown as Array<Record<string, Record<string, any>>>) {
      const tm = ui.html['timeline-meta'];
      for (const k of ['quality-group-label-period', 'volume-group-label-period', 'quality-group-aria-period', 'volume-group-aria-period']) {
        expect(tm[k]).toContain('{{period}}');
      }
      expect(ui.chart['period-label']).toContain('{{period}}');
    }
  });
});
