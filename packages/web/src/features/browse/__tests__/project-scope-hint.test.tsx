/**
 * project-scope-hint.test.tsx — 프로젝트 선택 적용 범위 표시 (dev.md:146, D-16)
 *
 * 재현한 문제: 프로젝트를 고르면 세션 목록·모델 도넛만 바뀌고 지표·캐시·최근 요청 표는 그대로인데
 *   화면 어디에도 그 사실이 없어 전체가 걸러진 줄로 읽혔다.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ProjectScopeHint, donutScopeFor } from '../ProjectScopeHint';
import { Chart } from '../../../components/Chart';
import type { DataByKind } from '../../../components/chart-data';
import koUi from '../../../../locales/ko/ui.json';
import enUi from '../../../../locales/en/ui.json';
import jaUi from '../../../../locales/ja/ui.json';
import zhUi from '../../../../locales/zh/ui.json';

const t = (k: string, v?: Record<string, unknown>) => (v ? `${k}(${JSON.stringify(v)})` : k);

describe('ProjectScopeHint', () => {
  it('프로젝트를 골랐을 때만 적용 범위와 툴팁', () => {
    expect(renderToStaticMarkup(<ProjectScopeHint project={null} />)).toBe('');
    const html = renderToStaticMarkup(<ProjectScopeHint project="p1" />);
    expect(html).toContain('chart-scope');
    expect(html).toContain('ui:html.chart-section.scope');
    expect(html).toContain('data-tip="ui:html.chart-section.scope-tip"');
  });
});

describe('donutScopeFor', () => {
  it('모델 도넛은 선택 프로젝트, 타입 도넛은 모든 프로젝트, 미선택·컨텍스트 도넛은 없음', () => {
    expect(donutScopeFor(t, 'p1', 'model')?.text).toBe('ui:chart.scope-project({"project":"p1"})');
    expect(donutScopeFor(t, 'p1', 'type')?.text).toBe('ui:chart.scope-all');
    expect(donutScopeFor(t, null, 'model')).toBeUndefined();
    expect(donutScopeFor(t, 'p1', 'cache')).toBeUndefined();
  });

  it('Chart 가 도넛 아래에 보인다', () => {
    const tokens = {
      modelTokens: { haiku: '#1', sonnet: '#2', opus: '#3', fable: '#7', mythos: '#8', other: '#9', external: '#4', synthetic: '#5', unknown: '#6' },
      cacheTokens: { read: '#7', creation: '#8', others: '#9' },
      typeColors: { prompt: '#a', tool_call: '#b', system: '#c' },
    };
    const data: DataByKind = { type: [], model: [{ model: 'claude-opus-5-5', request_count: 5 }], cache: [] };
    const html = renderToStaticMarkup(
      <Chart dataByKind={data} donutMode="model" timelineBuckets={[]} tokens={tokens as never} donutScope={{ text: 'SCOPE', tip: 'TIP' }} />,
    );
    expect(html).toContain('donut-scope');
    expect(html).toContain('SCOPE');
  });
});

describe('문구 — 4개 언어', () => {
  it.each([['ko', koUi], ['en', enUi], ['ja', jaUi], ['zh', zhUi]] as const)('%s', (_l, ui) => {
    const u = ui as any;
    for (const k of ['scope-project', 'scope-project-tip', 'scope-all', 'scope-all-tip']) expect(u.chart[k], k).toBeTruthy();
    expect(u.chart['scope-project']).toContain('{{project}}');
    expect(u.html['chart-section'].scope).toContain('{{project}}');
    expect(u.html['chart-section']['scope-tip']).toBeTruthy();
  });
});
