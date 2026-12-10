/**
 * '자세히' 를 빠르게 연달아 눌러도 단추가 제자리에 있다 (5.0.0 검증 H3)
 *
 * 접는 전환(#chartSection grid-template-rows 1fr→0fr, 0.25s) 동안 남는 높이가 머리 줄(auto)로 가서
 * 47→108px 로 부풀고 단추가 30px 내려갔다. 그래서 120ms 간격 다섯 번째 누름이 단추 밖에 떨어져 접힘으로 끝났다.
 * 전환 중 레이아웃은 jsdom 이 계산하지 않으므로 CSS 선언을 지킨다(headless Chrome 실측: 고친 뒤 머리 줄 47px 고정, 5연타 3/3 펼침).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../../../assets/css/default-view.css'), 'utf8');

describe('자세히 연타', () => {
  it('#chartSection 은 남는 높이를 머리 줄로 늘리지 않는다(align-content: start)', () => {
    const block = /\.view-section#chartSection\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/grid-template-rows:\s*auto 1fr/);
    expect(block).toMatch(/align-content:\s*start/);
  });
});
