/**
 * 세션 목록 '한 일' 줄 높이가 값이 오기 전후로 같다 (5.0.1 F08, 검증 대장 msg_9e18b9062738)
 *
 * 받기 전 빈 줄 15px(min-height = 11px × 1.4) → 값이 오면 글자 줄 높이 17px 로 늘어 행이 63→64·67px 로 흔들렸다.
 * 줄 높이와 칸 높이를 같은 값으로 고정해 빈 줄과 채운 줄이 같은 높이가 되게 한다.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../../../../assets/css/left-panel.css'), 'utf8');
const rule = css.match(/\n\.sess-row-activity \{([^}]*)\}/)?.[1] ?? '';

describe('.sess-row-activity 높이', () => {
  it('줄 높이(line-height)와 칸 높이(height)를 같은 값으로 고정한다', () => {
    const lh = rule.match(/line-height:\s*([^;]+);/)?.[1]?.trim();
    const h = rule.match(/(?:^|\s)height:\s*([^;]+);/)?.[1]?.trim();
    expect(lh).toBeTruthy();
    expect(h).toBe(`calc(var(--text-meta) * ${lh})`);
    expect(rule).not.toMatch(/min-height/);
  });
});
