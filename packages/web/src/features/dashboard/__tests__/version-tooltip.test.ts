/**
 * version-tooltip.test.ts — tooltip 위치/콘텐츠 키 (P3-09)
 *
 * tooltip position 산술 골든마스터. 버전 비교는 features/update/__tests__/update-model.test.ts.
 */
import { describe, it, expect } from 'vitest';
import {
  positionNearCursor,
  positionAbovePoint,
  parseCacheTokens,
  tooltipContentKeys,
  OBS_TOOLTIP_KEYS,
  CACHE_PANEL_TOOLTIP_KEYS,
  STAT_TOOLTIP_KEYS,
} from '../tooltip';

describe('tooltip — 위치 산술', () => {
  const vp = { width: 1000, height: 800 };
  const size = { width: 240, height: 60 };

  it('positionNearCursor: 기본 (x+8, y+12)', () => {
    expect(positionNearCursor({ x: 100, y: 100 }, size, vp)).toEqual({ x: 108, y: 112 });
  });
  it('우측 넘침 → 왼쪽으로 뒤집기', () => {
    const p = positionNearCursor({ x: 900, y: 100 }, size, vp);
    expect(p.x).toBe(900 - 240 - 8);
  });
  it('하단 넘침 → 위로 뒤집기', () => {
    const p = positionNearCursor({ x: 100, y: 790 }, size, vp);
    expect(p.y).toBe(790 - 60 - 8);
  });
  it('positionAbovePoint: 기본 점 위 배치', () => {
    expect(positionAbovePoint({ x: 100, y: 200 }, size, vp)).toEqual({ x: 112, y: 200 - 60 - 10 });
  });
  it('positionAbovePoint: 상단 넘침(y<4) → 아래로', () => {
    const p = positionAbovePoint({ x: 100, y: 20 }, size, vp);
    expect(p.y).toBe(20 + 12);
  });
});

describe('tooltip — 콘텐츠 키 레지스트리', () => {
  it('obs 키 집합(카드4+카테고리4+anomaly+활동 카드)', () => {
    expect(OBS_TOOLTIP_KEYS).toContain('token-24h');
    expect(OBS_TOOLTIP_KEYS).toContain('cat-Agent');
    expect(OBS_TOOLTIP_KEYS).toContain('anomaly');
    expect(OBS_TOOLTIP_KEYS).toHaveLength(8);
  });
  it('cache-panel 키 / stat 키', () => {
    expect([...CACHE_PANEL_TOOLTIP_KEYS]).toEqual(['hit-rate', 'ratio']);
    expect(STAT_TOOLTIP_KEYS).toContain('p95');
  });
  it('tooltipContentKeys: ui.<ns>.<key>.title|desc', () => {
    expect(tooltipContentKeys('obs-tooltip', 'token-24h')).toEqual({
      titleKey: 'ui:obs-tooltip.token-24h.title',
      descKey: 'ui:obs-tooltip.token-24h.desc',
    });
  });
  it('parseCacheTokens: read/write parseInt || 0', () => {
    expect(parseCacheTokens('1500', '300')).toEqual({ read: 1500, write: 300 });
    expect(parseCacheTokens(undefined, 'x')).toEqual({ read: 0, write: 0 });
  });
});
