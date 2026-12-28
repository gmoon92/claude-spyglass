/**
 * 문서 건강 카탈로그 시안 대조 3건(디자이너 3, 중간 대장 msg_73073565a06f) — 5.0.
 *  #3 1024 가로 넘침: 고정 열 합(규칙 놓침 열 포함)보다 영역이 좁은데 경로만 숨겨 토큰 열이 잘렸다(scrollWidth 745 > 691).
 *  #7 실패 숫자 빨강: 대장 결정 "실패는 중립 숫자".
 *  #9 필터 문구를 요약 띠와 같은 말로: 표시 = 전체·불림·안 불림·헛도는 호출, 타입 = 스킬·에이전트·명령(영문 하드코딩 제거).
 * 배치는 jsdom 으로 잴 수 없어 CSS 규칙을 읽어 고정한다.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { MetaDocsFilterBar } from '../MetaDocsFilterBar';
import { DOCK_MIN_BODY_PX } from '../../../app/MetaDocsLayout';
import { LANGS, msg } from '../../../test-support/locales';

const CSS = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
const widthOf = (cls: string): number => Number(CSS.match(new RegExp(`\\.${cls}\\s*\\{\\s*width:\\s*(\\d+)px`))?.[1] ?? NaN);

// #3 은 5.1.0 디자인 결정(문서 표 열 너비)으로 대체 — 8칸이 되어 고정 칸 합이 638px.
//   문서 칸 최소 200px·한 줄 줄임(전체 이름 title), 표 영역 870px 미만이면 '최근 적용'·'실제 모델' 숨김,
//   '제때 불림'·'중단' 은 숨기지 않는다. 패널 붙임 기준은 본문 폭 DOCK_MIN_BODY_PX(MetaDocsLayout dh-drawer).
describe('#3 문서 표 열 너비 → 5.1.0 디자인 결정', () => {
  const COLS = ['rate', 'turns', 'misses', 'failures', 'interrupts', 'last', 'model'];
  it('숨기는 기준 870 = 고정 칸 합 + 문서 칸 200 + 여백 32', () => {
    const fixed = COLS.map((c) => widthOf(`meta-doc-col-${c}`));
    expect(fixed.every(Number.isFinite)).toBe(true);
    expect(fixed.reduce((a, b) => a + b, 0) + 200 + 32).toBe(870);
    expect(CSS).toMatch(/@container meta-catalog \(max-width: 869px\)\s*\{[^}]*\.meta-doc-col-last,\s*\.meta-docs-table \.meta-doc-col-model\s*\{\s*display:\s*none/);
  });

  it("'제때 불림'·'중단' 은 어느 폭에서도 숨기지 않는다", () => {
    expect(CSS).not.toMatch(/meta-doc-col-(rate|interrupts)[^{}]*\{[^}]*display:\s*none/);
  });

  it('문서 칸은 최소 200px, 글자 단위로 끊지 않고 한 줄 줄임', () => {
    expect(CSS).toMatch(/\.meta-docs-table td\.meta-doc-col-doc\s*\{[^}]*min-width:\s*200px/);
    expect(CSS).not.toMatch(/meta-doc-col-doc[^{]*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(CSS).toMatch(/td\.meta-doc-col-doc \.meta-doc-name\s*\{[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/);
  });

  it('본문이 좁으면(dh-drawer) 상세를 서랍으로', () => {
    expect(CSS).toMatch(/\.meta-docs-body\.dh-drawer \.dh-detail-dock\s*\{[^}]*position:\s*fixed/);
  });
});

describe('상세를 옆에 붙이는 폭', () => {
  /** 레일 68 + 바깥 여백·칸 사이 13×3 + 테두리 2 를 뺀 문서 본문 폭. */
  const body = (win: number, left: number): number => win - 68 - 39 - 2 - left;
  const left = (win: number): number => Math.min(384, Math.max(220, win * 0.24));

  it('왼쪽 칸이 224px 이던 때 붙던 창에서는 지금도 붙는다', () => {
    for (let win = 1000; win <= 2600; win += 1) {
      if (body(win, 224) >= 960) expect(body(win, left(win)), `창 ${win}`).toBeGreaterThanOrEqual(DOCK_MIN_BODY_PX);
    }
  });

  it('가장 좁게 붙여도 표의 고정 칸과 문서 칸이 들어간다', () => {
    const [, min, rest, max] = CSS.match(/\.dh-detail-dock \{ flex: 0 0 clamp\((\d+)px, calc\(100% - (\d+)px\), (\d+)px\)/)!.map(Number) as [number, number, number, number];
    const narrow = CSS.slice(CSS.indexOf('@container meta-catalog (max-width: 543px)')).split('\n}\n')[0]!;
    const w = (cls: string): number => Number(narrow.match(new RegExp(`meta-doc-col-${cls} \\{ (?:min-)?width: (\\d+)px`))?.[1] ?? NaN);
    const need = w('rate') + w('turns') + w('misses') + w('interrupts') * 2 + w('doc');
    const dock = Math.min(max, Math.max(min, DOCK_MIN_BODY_PX - rest));
    // 표 영역에서 좌우 여백 32 와 스크롤 막대 자리(넓게 잡아 15)를 뺀다.
    expect(DOCK_MIN_BODY_PX - dock - 32 - 15).toBeGreaterThanOrEqual(need);
  });
});

describe('#7 실패 숫자는 중립', () => {
  it('.meta-doc-failures 는 오류 색이 아니라 --text-2', () => {
    const rule = CSS.match(/\.meta-doc-failures\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).not.toContain('var(--error)');
    expect(rule).toContain('color: var(--text-2)');
  });
});

describe('#9 필터 문구', () => {
  it('타입 필터는 영문 하드코딩 대신 문서 종류 언어리소스', () => {
    const html = renderToStaticMarkup(createElement(MetaDocsFilterBar, {
      type: 'all', display: 'all', includeDeleted: false,
      onTypeChange: () => {}, onDisplayChange: () => {}, onIncludeDeletedChange: () => {},
    } as never));
    for (const k of ['skill', 'agent', 'command']) expect(html).toContain(`ui:docs-health.kind.${k}`);
    expect(html).not.toMatch(/>(Agent|Skill|Command)</);
  });

  it('표시 필터는 요약 띠와 같은 말(4개 언어)', () => {
    expect(msg('ko', 'meta-docs-view.filter-used')).toBe('불림');
    expect(msg('ko', 'meta-docs-view.filter-unused')).toBe('안 불림');
    for (const lang of LANGS) {
      expect(msg(lang, 'meta-docs-view.filter-orphan'), lang).toBe(msg(lang, 'docs-health.strip.ghost'));
    }
  });
});
