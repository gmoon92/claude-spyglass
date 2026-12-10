/**
 * Chart.test.tsx — Chart 컴포넌트 계약(DOM 셀렉터/ref/props 주입) 검증 (P3-01)
 *
 * 원본: assets/js/chart.js drawTimeline/drawDonut(canvas getElementById 직접 조회).
 *  - canvas id 셀렉터 계약(arch §2.2): #timelineChart, #typeChart, class="donut-canvas".
 *  - 캔버스 명령형 그리기(ctx.arc/scale/...)는 bun:test(canvas 미구현)에서 단위 불가 →
 *    본 파일은 SSR 마크업(셀렉터/구조) + props 주입 계약만 고정. ctx 호출은 수동 verify(Gap).
 *
 * 전략(search-box.test.tsx 계승): renderToStaticMarkup 으로 마크업 검증.
 *  useLayoutEffect 의 canvas 그리기는 SSR 에서 실행되지 않으므로(React 효과 미발화) throw 없이 통과.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { Chart } from '../Chart';
import type { DataByKind } from '../chart-data';
import {
  drawDonutToCanvas,
  drawTimelineToCanvas,
} from '../Chart';

const MODEL_TOKENS = { haiku: '#7dd3fc', sonnet: '#d97757', opus: '#a78bfa', fable: '#2dd4bf', mythos: '#a3e635', other: '#94a3b8', external: '#f472b6', synthetic: '#6e7681', unknown: '#6e7681' };
const CACHE_TOKENS = { read: '#10B981', creation: '#B794F6', others: '#6E7681' };
const TYPE_COLORS = { prompt: '#d97757', tool_call: '#4ade80', system: '#f59e0b' };

const EMPTY_DATA: DataByKind = { type: [], model: [], cache: [] };
const TOKENS = { modelTokens: MODEL_TOKENS, cacheTokens: CACHE_TOKENS, typeColors: TYPE_COLORS };

function render(props: Parameters<typeof Chart>[0]): string {
  return renderToStaticMarkup(createElement(Chart, props));
}

describe('Chart — 캔버스 셀렉터 계약(arch §2.2 보존)', () => {
  it('타임라인/도넛 canvas id·class 마크업 렌더', () => {
    const html = render({ dataByKind: EMPTY_DATA, donutMode: 'model', timelineBuckets: [0, 1, 2], tokens: TOKENS });
    expect(html).toContain('id="timelineChart"');
    expect(html).toContain('id="typeChart"');
    expect(html).toContain('donut-canvas');
  });

  it('SSR(효과 미발화)에서 throw 없이 렌더 — getContext 미호출 안전', () => {
    expect(() =>
      render({ dataByKind: EMPTY_DATA, donutMode: 'cache', timelineBuckets: [], tokens: TOKENS }),
    ).not.toThrow();
  });

  it('canvas 요소는 <canvas> 태그로 출력(ref 부착 대상)', () => {
    const html = render({ dataByKind: EMPTY_DATA, donutMode: 'type', timelineBuckets: [1], tokens: TOKENS });
    expect(html).toContain('<canvas');
  });
});

describe('Chart — props 주입 계약(setSourceData 외부주입 → props)', () => {
  it('dataByKind/donutMode/timelineBuckets prop 을 받아도 throw 없음(데이터 주입 경로)', () => {
    const data: DataByKind = {
      type: [{ type: 'prompt', count: 3 }],
      model: [{ model: 'claude-opus-4-7', request_count: 5 }],
      cache: [{ id: 'creation', tokens: 100, _cacheCreation: 100 }, { id: 'others', tokens: 900 }],
    };
    expect(() => render({ dataByKind: data, donutMode: 'model', timelineBuckets: [0, 2, 4], tokens: TOKENS })).not.toThrow();
    expect(() => render({ dataByKind: data, donutMode: 'cache', timelineBuckets: [0, 2, 4], tokens: TOKENS })).not.toThrow();
  });
});

// ── 명령형 그리기 함수(drawXToCanvas) — null ctx 가드(canvas 미구현/SSR 안전) ──────
describe('drawDonutToCanvas / drawTimelineToCanvas — null 가드(canvas 없음 환경)', () => {
  it('canvas=null 이면 no-op(throw 없음)', () => {
    expect(() => drawDonutToCanvas(null, EMPTY_DATA, 'model', TOKENS)).not.toThrow();
    expect(() => drawTimelineToCanvas(null, [0, 1, 2], { now: 1_700_000_000_000, locale: 'en-US' })).not.toThrow();
  });

  it('getContext 가 null 반환 시 no-op(throw 없음)', () => {
    // bun 환경 stub: getContext → null, parentElement.clientWidth 제공.
    const fakeCanvas = {
      getContext: () => null,
      parentElement: { clientWidth: 300 },
      style: {},
      width: 0,
      height: 0,
    } as unknown as HTMLCanvasElement;
    expect(() => drawDonutToCanvas(fakeCanvas, EMPTY_DATA, 'model', TOKENS)).not.toThrow();
    expect(() => drawTimelineToCanvas(fakeCanvas, [0, 1, 2], { now: 1_700_000_000_000, locale: 'en-US' })).not.toThrow();
  });
});

describe('Chart — 설명 툴팁 앵커 범위(A4)', () => {
  // use-tooltip resolve() 는 closest('[data-ctx-tooltip]') 를 data-stat-tooltip 보다 먼저 본다.
  //   요청 추이 영역의 통계 카드가 context-growth 앵커 안에 있으면 그 설명이 통계 툴팁을 가린다.
  function mount(props: Parameters<typeof Chart>[0]): HTMLElement {
    const host = document.createElement('div');
    host.innerHTML = render(props);
    return host;
  }
  const META = createElement('div', { 'data-stat-tooltip': 'avg-duration' }, 'avg');
  const CTX = createElement('canvas', { id: 'contextGrowthChart' });

  it('요청 추이 차트와 통계 카드는 context-growth 툴팁 앵커 밖에 있다', () => {
    const host = mount({ dataByKind: EMPTY_DATA, donutMode: 'model', timelineBuckets: [1], tokens: TOKENS, timelineMeta: META, contextSlot: CTX });
    expect(host.querySelector('[data-stat-tooltip]')!.closest('[data-ctx-tooltip]')).toBeNull();
    expect(host.querySelector('#timelineChart')!.closest('[data-ctx-tooltip]')).toBeNull();
  });

  it('context-growth 툴팁은 세션 컨텍스트 차트 슬롯에만 붙는다', () => {
    const host = mount({ dataByKind: EMPTY_DATA, donutMode: 'model', timelineBuckets: [1], tokens: TOKENS, timelineMeta: META, contextSlot: CTX });
    const anchor = host.querySelector('#contextGrowthChart')!.closest<HTMLElement>('[data-ctx-tooltip]');
    expect(anchor?.dataset.ctxTooltip).toBe('context-growth');
  });

  it('컨텍스트 차트 슬롯이 없으면 context-growth 앵커도 없다', () => {
    const host = mount({ dataByKind: EMPTY_DATA, donutMode: 'model', timelineBuckets: [1], tokens: TOKENS, timelineMeta: META });
    expect(host.querySelector('[data-ctx-tooltip]')).toBeNull();
  });
});

describe('Chart — 도넛 대기 상태(donutPending)', () => {
  const pending = { label: '▦ 압축 후 측정 대기', title: '다음 요청이 오면 압축 후 사용률을 표시합니다' };

  it('도넛이 비어 있고 donutPending 이 있으면 no-data 대신 대기 문구와 설명 툴팁을 보인다', () => {
    const html = render({ dataByKind: EMPTY_DATA, donutMode: 'cache', timelineBuckets: [], tokens: TOKENS, donutPending: pending });
    expect(html).toContain('▦ 압축 후 측정 대기');
    expect(html).toContain('data-tip="다음 요청이 오면 압축 후 사용률을 표시합니다"');
    expect(html).not.toContain('ui:chart.no-data');
  });

  it('대기 중에는 한도 합계(0 토큰)를 보이지 않는다', () => {
    const html = render({ dataByKind: EMPTY_DATA, donutMode: 'cache', timelineBuckets: [], tokens: TOKENS, donutPending: pending });
    expect(html).not.toContain('id="typeTotal"');
  });

  it('donutPending 이 없으면 no-data 그대로 — 합계는 쓰지 않는다("한도 0 토큰"·"0건" 은 틀린 숫자처럼 읽힘, S2)', () => {
    const html = render({ dataByKind: EMPTY_DATA, donutMode: 'cache', timelineBuckets: [], tokens: TOKENS });
    expect(html).not.toContain('압축 후 측정 대기');
    expect(html).toContain('chart.no-data');
    expect(html).not.toContain('id="typeTotal"');
  });
});

describe('Chart — 도넛 첫 데이터 전(donutLoading)', () => {
  it('범례는 스켈레톤, "데이터가 없습니다"·합계는 그리지 않는다(아직 모름 ≠ 없음, CON-019)', () => {
    const html = render({ dataByKind: EMPTY_DATA, donutMode: 'cache', timelineBuckets: [], tokens: TOKENS, donutLoading: true });
    expect(html).toContain('type-legend-loading');
    expect(html).not.toContain('chart.no-data');
    expect(html).not.toContain('id="typeTotal"');
  });
});
