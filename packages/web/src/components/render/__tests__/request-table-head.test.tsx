/**
 * request-table-head.test.tsx — 요청 표 머리줄이 영문 하드코딩 없이 언어리소스로 그려지는지 (D3)
 *
 * 테스트 t 는 키를 그대로 돌려주므로, 머리 칸마다 `ui:html.requests-panel.col-*` 키가 나오면
 * 번역 경로를 탄 것이다. 예전 하드코딩(Time·Action·…·Duration)은 남으면 안 된다.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RequestTableHead } from '../RequestTableHead';

const COLS = ['time', 'action', 'target', 'model', 'message', 'in', 'out', 'cache', 'duration'];

function headCells(html: string): string[] {
  return [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1] ?? '');
}

describe('RequestTableHead', () => {
  it('세션 열 없이 9칸을 언어리소스 키로 그린다', () => {
    const cells = headCells(renderToStaticMarkup(<table><RequestTableHead /></table>));
    expect(cells).toEqual(COLS.map((c) => `ui:html.requests-panel.col-${c}`));
  });

  it('showSession 이면 마지막에 세션 열을 더한다', () => {
    const cells = headCells(renderToStaticMarkup(<table><RequestTableHead showSession /></table>));
    expect(cells).toHaveLength(10);
    expect(cells[9]).toBe('ui:html.requests-panel.col-session');
  });

  it('예전 영문 머리 문구가 남지 않는다', () => {
    const html = renderToStaticMarkup(<table><RequestTableHead showSession /></table>);
    for (const word of ['>Time<', '>Action<', '>Duration<', '>in<', '>out<', '>Session<']) {
      expect(html).not.toContain(word);
    }
  });
});
