/**
 * 도넛 범례 레이아웃·하단 합계 단위 회귀 테스트 (ux-clarity A5 후속, 메인 크롬 확인 1024px).
 *
 * 재현한 버그:
 *  1) 범례 라벨('컨텍스트 사용'·'남은 한도', 'claude-opus-5-5')이 좁은 폭에서 한 글자씩 세로로 줄바꿈됐다.
 *     .legend-name 이 flex:1 만 있고 줄어들 하한(min-width:0)·말줄임이 없고, 범례가 도넛 옆에 고정돼
 *     자리가 모자라도 아래로 내려가지 않았다.
 *  2) 컨텍스트 도넛 하단 합계가 '1,000,000건' — 토큰 한도인데 요청 수 단위('건')를 썼다.
 *
 * 레이아웃은 jsdom 이 계산하지 않으므로 1) 은 default-view.css 규칙을 직접 읽어 계약으로 고정한다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { Chart } from '../Chart';
import type { DataByKind } from '../chart-data';
import koUi from '../../../locales/ko/ui.json';
import enUi from '../../../locales/en/ui.json';
import jaUi from '../../../locales/ja/ui.json';
import zhUi from '../../../locales/zh/ui.json';

const CSS = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../../assets/css/default-view.css'),
  'utf8',
);

/** 선택자 하나의 선언 묶음을 모두 모은다(같은 선택자가 여러 번 나와도 합침). */
function decls(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^|\\n)\\s*${esc}\\s*\\{([^}]*)\\}`, 'g');
  return [...CSS.matchAll(re)].map((m) => m[1]).join(';').replace(/\s+/g, ' ');
}

describe('도넛 범례 — 좁은 폭에서 읽히게', () => {
  it('라벨은 줄바꿈하지 않고 말줄임한다', () => {
    const d = decls('.legend-name');
    expect(d).toMatch(/min-width:\s*0/);
    expect(d).toMatch(/white-space:\s*nowrap/);
    expect(d).toMatch(/overflow:\s*hidden/);
    expect(d).toMatch(/text-overflow:\s*ellipsis/);
  });

  it('값·비율은 줄어들지 않는다', () => {
    expect(decls('.legend-val')).toMatch(/white-space:\s*nowrap/);
    expect(decls('.legend-pct')).toMatch(/white-space:\s*nowrap/);
  });

  it('자리가 모자라면 범례가 도넛 아래로 내려간다', () => {
    expect(decls('.donut-wrap')).toMatch(/flex-wrap:\s*wrap/);
    expect(decls('.type-legend')).toMatch(/min-width:\s*0/);
    expect(decls('.type-legend')).toMatch(/flex:\s*1 1 \d+px/);
  });

  it('라벨 전체는 툴팁으로 볼 수 있다', () => {
    const data: DataByKind = { type: [], model: [{ model: 'claude-opus-5-5', request_count: 5 }], cache: [] };
    const html = renderToStaticMarkup(createElement(Chart, {
      dataByKind: data, donutMode: 'model', timelineBuckets: [], tokens: TOKENS,
    }));
    expect(html).toMatch(/class="legend-name" data-tip="claude-opus-5-5"/);
  });
});

const TOKENS = {
  modelTokens: { haiku: '#1', sonnet: '#2', opus: '#3', fable: '#7', mythos: '#8', other: '#9', external: '#4', synthetic: '#5', unknown: '#6' },
  cacheTokens: { read: '#7', creation: '#8', others: '#9' },
  typeColors: { prompt: '#a', tool_call: '#b', system: '#c' },
};

function totalText(donutMode: 'model' | 'cache', data: DataByKind): string {
  const html = renderToStaticMarkup(createElement(Chart, { dataByKind: data, donutMode, timelineBuckets: [], tokens: TOKENS }));
  return html.match(/id="typeTotal">([^<]*)</)?.[1] ?? '(없음)';
}

describe('도넛 하단 합계 단위', () => {
  it('컨텍스트 도넛은 토큰 한도 문구를 쓴다', () => {
    const data: DataByKind = {
      type: [], model: [],
      cache: [
        { id: 'context-used', label: 'used', tokens: 400_000, _cacheCreation: 400_000 },
        { id: 'context-free', label: 'free', tokens: 600_000 },
      ],
    };
    // vitest.setup 의 기본 t 는 키를 그대로 돌려준다.
    expect(totalText('cache', data)).toBe('ui:chart.context-limit-unit');
  });

  it('모델 도넛은 기존 건수 문구를 쓴다', () => {
    const data: DataByKind = { type: [], model: [{ model: 'claude-opus-5-5', request_count: 5 }], cache: [] };
    expect(totalText('model', data)).toBe('ui:chart.count-unit');
  });

  it('새 문구 키가 4개 언어에 있고 {{count}} 를 쓴다', () => {
    for (const ui of [koUi, enUi, jaUi, zhUi] as unknown as Array<{ chart: Record<string, string> }>) {
      expect(ui.chart['context-limit-unit']).toContain('{{count}}');
    }
  });
});
