/**
 * 홈 최근 요청 머리의 필터 칩이 카드 끝에서 잘리지 않는다 (5.0.1 N1, 디자이너 4 chips-clip-1024)
 *
 * H4(칩 한 줄) 뒤로 마지막 'MCP' 칩이 1440·1024 모두 22px 잘렸다. 컨트롤 묶음이 내용 폭(flex 0 1 auto)에 맞춰졌는데
 * Chrome 이 가로 스크롤 칩 줄의 내용 폭을 실제보다 작게 셌다. 레이아웃은 jsdom 이 계산하지 않으므로 선언을 지킨다
 * (headless Chrome 실측: 고친 뒤 1440·1280 검색 200·칩 449/449, 1024 검색 166·칩 449/449, 900 검색 160·칩 가로 스크롤).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../../../assets/css/default-view.css'), 'utf8');
const block = (sel: string) => new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';

describe('홈 필터 칩 줄', () => {
  it('컨트롤 묶음은 남는 폭을 다 쓰고 오른쪽에 붙는다', () => {
    const d = block('#defaultView .view-section-header > .feed-controls');
    expect(d).toMatch(/flex:\s*1 1 auto/);
    expect(d).toMatch(/justify-content:\s*flex-end/);
  });
  it('좁아지면 검색칸이 먼저 160px 까지 줄고, 칩 줄은 그다음 가로 스크롤', () => {
    expect(block('#defaultView .feed-search')).toMatch(/flex:\s*0 1000 200px/);
    expect(block('#defaultView .feed-search')).toMatch(/min-width:\s*160px/);
    expect(block('#defaultView .type-filter-btns')).toMatch(/overflow-x:\s*auto/);
  });
});
