/**
 * empty-values.test.tsx — 기록 0건(분모 0)일 때 0 을 측정값처럼 보이지 않는다(5.0.0 디자이너 4 빈 DB 대조 E2·E3).
 *  - E2: 도구 실행이 없으면 평균·P95 는 '기록 없음', 요청이 없으면 오류율도 '기록 없음'(줄표 '—'·'0ms'·'0.0%' 대신 글).
 *        캐시 읽기·쓰기·입력 토큰이 모두 0 이면 캐시 적중률도 '기록 없음'. 셈(세션·요청·토큰) 0 은 사실이라 '0'.
 *  - E3: 최근 30분 버킷이 모두 0 이면 타임라인에 선·점을 그리지 않는다(isTimelineEmpty).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TimelineMeta } from '../TimelineMeta';
import { isTimelineEmpty } from '../Chart';
import { CachePanel } from '../../features/dashboard/CachePanel';

const EMPTY = { totalSessions: 0, totalRequests: 0, totalTokens: 0, activeSessions: 0, avgDurationMs: null, p95DurationMs: 0, errorRate: 0 };
const NO_RECORDS = 'ui:empty-state.no-records';
const val = (html: string, id: string) => new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1];

describe('E2 — 분모 0 이면 기록 없음', () => {
  it('기록 0건: 평균·P95·오류율은 기록 없음(흐린 글), 세션·요청·토큰은 0', () => {
    const html = renderToStaticMarkup(<TimelineMeta summary={EMPTY} periodLabel="오늘" />);
    for (const id of ['statAvgDuration', 'stat-p95', 'stat-error-rate']) expect(val(html, id)).toBe(NO_RECORDS);
    expect(html).toMatch(/header-stat-value is-empty[^>]*id="stat-p95"|id="stat-p95"[^>]*class="header-stat-value is-empty"/);
    expect(html).not.toContain('0ms');
    expect(html).not.toContain('0.0%');
    expect(val(html, 'statSessions')).toBe('0');
    expect(val(html, 'statRequests')).toBe('0');
    expect(val(html, 'statTokens')).toBe('0');
  });

  it('요청은 있는데 도구 실행이 없으면 평균·P95 만 기록 없음, 오류율은 값', () => {
    const html = renderToStaticMarkup(<TimelineMeta summary={{ ...EMPTY, totalRequests: 5, totalSessions: 1, totalTokens: 1200, errorRate: 0 }} periodLabel="오늘" />);
    expect(val(html, 'stat-p95')).toBe(NO_RECORDS);
    expect(val(html, 'stat-error-rate')).toBe('0.0%');
  });

  it('도구 실행이 있으면 지금처럼 값', () => {
    const html = renderToStaticMarkup(<TimelineMeta summary={{ ...EMPTY, totalRequests: 5, avgDurationMs: 320, p95DurationMs: 900, errorRate: 0.02 }} periodLabel="오늘" />);
    expect(val(html, 'stat-p95')).toBe('900ms');
    expect(val(html, 'stat-error-rate')).toBe('2.0%');
  });

  it('캐시 읽기·쓰기·입력 토큰이 모두 0 이면 적중률은 기록 없음, 막대 0', () => {
    const html = renderToStaticMarkup(<CachePanel data={{ hitRate: 0, cacheReadTokens: 0, cacheCreationTokens: 0, totalInputTokens: 0 }} />);
    expect(val(html, 'cacheHitPct')).toBe(NO_RECORDS);
    expect(html).not.toMatch(/id="cacheHitPct"[^>]*>0%</);
    const full = renderToStaticMarkup(<CachePanel data={{ hitRate: 0.9, cacheReadTokens: 90, cacheCreationTokens: 10, totalInputTokens: 100 }} />);
    expect(val(full, 'cacheHitPct')).toBe('90%');
  });

  it('전체 /api/stats/cache 응답(totalInputTokens 없음)에 캐시 읽기가 있으면 적중률 값', () => {
    const html = renderToStaticMarkup(<CachePanel data={{ hitRate: 0.98, cacheReadTokens: 980, cacheCreationTokens: 20 }} />);
    expect(val(html, 'cacheHitPct')).toBe('98%');
    const none = renderToStaticMarkup(<CachePanel data={{ hitRate: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }} />);
    expect(val(none, 'cacheHitPct')).toBe(NO_RECORDS);
  });
});

describe('E3 — 빈 타임라인', () => {
  it('버킷이 모두 0 이면 비었다(선·점·값 라벨을 그리지 않는다)', () => {
    expect(isTimelineEmpty([0, 0, 0])).toBe(true);
    expect(isTimelineEmpty([])).toBe(true);
    expect(isTimelineEmpty([0, 2, 0])).toBe(false);
  });
});
