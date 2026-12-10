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

describe('RequestTableHead — 열 정렬(AS-13, 선택)', () => {
  it('sort·onSort 가 없으면 지금과 같다 — 정렬 단추·aria-sort 없음(피드 표 불변)', () => {
    const html = renderToStaticMarkup(<table><RequestTableHead showSession /></table>);
    expect(html).not.toContain('aria-sort');
    expect(html).not.toContain('<button');
  });

  it('onSort 가 있으면 출력·응답 시간 머리만 정렬 단추, 켜진 열은 aria-sort 방향', () => {
    const html = renderToStaticMarkup(
      <table><RequestTableHead sort={{ key: 'out', dir: 'desc' }} onSort={() => {}} /></table>,
    );
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toMatch(/<th[^>]*data-cell="out"[^>]*aria-sort="descending"/);
    expect(html).toMatch(/<th[^>]*data-cell="duration"[^>]*aria-sort="none"/);
    expect(html).toMatch(/data-sort-key="out"[^>]*>ui:html\.requests-panel\.col-out</);
    expect(html).not.toMatch(/data-cell="in"[^>]*aria-sort/);
  });

  it('오름차순은 ascending', () => {
    const html = renderToStaticMarkup(
      <table><RequestTableHead sort={{ key: 'duration', dir: 'asc' }} onSort={() => {}} /></table>,
    );
    expect(html).toMatch(/<th[^>]*data-cell="duration"[^>]*aria-sort="ascending"/);
  });
});

// 5.0.0 S5(디자이너 4 대조): 정렬 방향 표시는 글자 ' ↓'(CSS ::after)가 아니라 공용 Chevron 12px 아이콘.
describe('RequestTableHead — 정렬 방향 아이콘', () => {
  it('켜진 열 단추에 Chevron(내림 down·오름 up 12px), 꺼진 열에는 없다', () => {
    const desc = renderToStaticMarkup(<table><RequestTableHead sort={{ key: 'out', dir: 'desc' }} onSort={() => {}} /></table>);
    expect(desc).toMatch(/data-sort-key="out"[^>]*>[^<]*<svg[^>]*data-dir="down"[^>]*width="12"/);
    expect(desc).not.toMatch(/data-sort-key="duration"[^>]*>[^<]*<svg/);
    const asc = renderToStaticMarkup(<table><RequestTableHead sort={{ key: 'out', dir: 'asc' }} onSort={() => {}} /></table>);
    expect(asc).toMatch(/data-sort-key="out"[^>]*>[^<]*<svg[^>]*data-dir="up"/);
  });
  it('CSS 의 글자 화살표(::after ↓·↑)를 쓰지 않는다', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const css = readFileSync(join(__dirname, '../../../../assets/css/table.css'), 'utf8');
    expect(css).not.toMatch(/th-sort::after/);
  });
});
