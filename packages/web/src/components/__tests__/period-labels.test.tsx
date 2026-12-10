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
import { LANGS, msg } from '../../test-support/locales';

type TestT = (key: string, vars?: Record<string, unknown>) => string;
const t: TestT = (key, vars) => (vars?.period != null ? `${key}|${String(vars.period)}` : key);

beforeEach(() => {
  (globalThis as { __setTestT?: (fn: TestT) => void }).__setTestT?.(t);
});

describe('rangeLabel', () => {
  it('프리셋은 드롭다운 라벨 키', () => {
    expect(rangeLabel({ type: 'preset', value: 'today' }, t)).toBe('ui:main.date-filter.today.label');
  });
  it('F12: 전체는 보관 일수를 알면 "보관 기간 전체(n일)", 모르면 일수 없이', () => {
    const tv: TestT = (key, vars) => (vars ? `${key}|${JSON.stringify(vars)}` : key);
    expect(rangeLabel({ type: 'preset', value: 'all' }, tv, 30)).toBe('ui:main.date-filter.all.label-days|{"days":30}');
    expect(rangeLabel(null, t, null)).toBe('ui:main.date-filter.all.label');
    expect(rangeLabel({ type: 'preset', value: 'today' }, t, 30)).toBe('ui:main.date-filter.today.label');
  });
  it('4개 언어 — 전체 라벨·세션 목록 보관 안내에 줄표·가운데점이 없다', () => {
    for (const lang of LANGS) {
      for (const k of ['ui:main.date-filter.all.label', 'ui:main.date-filter.all.label-days', 'ui:left-panel.retention-note', 'ui:left-panel.retention-note-unknown']) {
        const v = msg(lang, k);
        expect(v, `${lang} ${k}`).toBeTruthy();
        expect(v, `${lang} ${k}`).not.toMatch(/·|—/);
      }
      expect(msg(lang, 'ui:main.date-filter.all.label-days')).toContain('{{days}}');
    }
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
    for (const lang of LANGS) {
      for (const k of ['quality-group-label-period', 'volume-group-label-period', 'quality-group-aria-period', 'volume-group-aria-period']) {
        expect(msg(lang, `ui:html.timeline-meta.${k}`)).toContain('{{period}}');
      }
      expect(msg(lang, 'ui:chart.period-label')).toContain('{{period}}');
    }
  });
});

// ux-clarity M-8: '전체' 는 실제로 원본 보관 기간(기본 30일) 안의 기록이다. 라벨·툴팁이 이를 숨기지 않는지 고정.
describe('기간 전체 — 보관된 기록만이라는 것을 말한다', () => {
  it('라벨은 보관분, 툴팁은 보관 기간(기본 30일)을 적는다', () => {
    // F12: "보관 기간 전체", 일수를 알면 "보관 기간 전체(30일)"(서버 값).
    expect(msg('ko', 'main.date-filter.all.label', 'ui')).toBe('보관 기간 전체');
    expect(msg('ko', 'main.date-filter.all.label-days', 'ui')).toBe('보관 기간 전체({{days}}일)');
    expect(msg('ko', 'main.date-filter.all.title', 'ui')).toMatch(/30일/);
    expect(msg('en', 'main.date-filter.all.title', 'ui')).toMatch(/30 days/);
    expect(msg('ko', 'html.timeline-meta.quality-group-label', 'ui')).not.toMatch(/전체 기간/);
  });
});
