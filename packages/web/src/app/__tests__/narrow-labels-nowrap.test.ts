/**
 * 1024 폭에서 짧은 이름표가 두 줄로 꺾이지 않는다 (5.0.0 #9, 디자이너 4 반복 동작 대조 rail-rapid-1024)
 *
 * 1024 폭 홈에서 '최근 요청' 제목이 '최근 요 / 청' 으로 꺾였다. 레일 이름과 상단 줄 글자도 같은 위험이 있어
 * 한 줄로 두고, 칸보다 길면(일본어 레일 이름 등) 말줄임으로 자른다. 홈 필터 칩 줄바꿈은 release CI H4 몫이다.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = (f: string) => readFileSync(join(__dirname, '../../../assets/css', f), 'utf8');
/** 선택자 하나의 선언 블록(여러 번 나오면 이어 붙임). */
function decl(text: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
  return [...text.matchAll(new RegExp(`(?:^|\\n|\\}\\s*)${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';');
}

describe('1024 폭 이름표 한 줄', () => {
  it("홈 '최근 요청' 제목(.view-section-header > .panel-label)은 줄바꿈하지 않고 줄지 않는다", () => {
    const d = decl(css('default-view.css'), '.view-section-header > .panel-label');
    expect(d).toMatch(/white-space:\s*nowrap/);
    expect(d).toMatch(/flex-shrink:\s*0/);
  });
  it('레일 이름은 한 줄, 넘치면 말줄임', () => {
    const d = decl(css('shell.css'), '.product-rail button > span');
    expect(d).toMatch(/white-space:\s*nowrap/);
    expect(d).toMatch(/text-overflow:\s*ellipsis/);
    expect(d).not.toMatch(/word-break:\s*keep-all/);
  });
  it('상단 줄 이유 단추와 제품 이름도 한 줄', () => {
    expect(decl(css('shell.css'), '.overall-reason')).toMatch(/white-space:\s*nowrap/);
    expect(decl(css('shell.css'), '.app-status .product')).toMatch(/white-space:\s*nowrap/);
  });
});
