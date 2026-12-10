/**
 * 문서 건강 손볼 줄·상세 패널 아이콘 16px, 주 화면 아이콘 세트(ShellIcon = 시안 icons.svg) (5.0.1 #5, 디자이너 3 Chrome #9)
 *
 * 손볼 줄·패널 아이콘이 모두 12px 인라인 SVG(ToolIcon 원·Warn·Info) 라 시안 아이콘 세트와 크기·모양이 달랐다.
 * 종류 표지는 문서 표(메타 조수 #2)와 같은 skill·agent·terminal 모양 16px, 패널 머리 경고·안내도 같은 세트 16px.
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DocKindTag } from '../parts';

const css = readFileSync(join(__dirname, '../../../../assets/css/meta-docs.css'), 'utf8');
const ruleOf = (sel: string): string => css.match(new RegExp(`${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

describe('DocKindTag — 아이콘 세트 16px', () => {
  it.each([['skill', 'M12 6.5c'], ['agent', 'rect x="4.5" y="8"'], ['command', 'M12.5 15.5h4'], ['ghost', 'M12 4 2.8 19.5']])('%s', (kind, shape) => {
    const html = renderToStaticMarkup(<DocKindTag kind={kind} />);
    expect(html).toMatch(/<svg class="icon dh-kind-svg"[^>]*viewBox="0 0 24 24"/);
    expect(html).toContain(shape);
    expect(html).not.toContain('tool-icon');
  });
  it('CSS 가 16px 로 그린다', () => {
    expect(ruleOf('.dh-kind-svg')).toMatch(/width:\s*16px/);
    expect(ruleOf('.dh-kind-svg')).toMatch(/height:\s*16px/);
  });
});

describe('상세 패널 머리 아이콘 — 아이콘 세트 16px', () => {
  const src = readFileSync(join(__dirname, '../DocsHealthDetail.tsx'), 'utf8');
  it('손볼 점 표지와 안내 상태가 ShellIcon(warn·info) 을 쓴다(12·14px 인라인 아이콘 아님)', () => {
    expect(src).not.toMatch(/<Warn size=\{12\}/);
    expect(src).not.toMatch(/<Info size=\{14\}/);
    expect(src).toMatch(/<ShellIcon name="warn" className="dhd-icon"/);
    expect(src).toMatch(/<ShellIcon name="info" className="dhd-icon"/);
    expect(ruleOf('.dhd-icon')).toMatch(/width:\s*16px/);
  });
});
