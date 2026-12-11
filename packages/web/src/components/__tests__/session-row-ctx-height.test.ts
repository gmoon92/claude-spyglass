/**
 * session-row-ctx-height.test.ts — 세션 행 컨텍스트 % 칩이 행 높이를 바꾸지 않는다 (5.1 C9, 검증 판정 F08 경미)
 *
 * 배경: 칩(render/SessionRow.tsx .sess-row-ctx)에 1px 테두리가 있어 칩이 오는 순간 행 머리가 16.5→18.5px,
 *   행이 64.5→66.5px 로 2px 커졌다(5.0.0 부터, fb0679de). jsdom 은 배치를 재지 못하므로 규칙으로 고정한다.
 * 지키는 것: 칩은 자리를 차지하는 테두리·세로 여백 없이 테두리를 안쪽 그림자로 그린다(높이 = 옆 글자 줄).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, '../../../assets/css/left-panel.css'), 'utf8');
/** 선택자 하나의 선언 묶음(같은 선택자가 여러 번이면 이어 붙임). */
function decl(sel: string): string {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...css.matchAll(new RegExp(`(?:^|\\n|\\}\\s*)${esc}\\s*\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';');
}

describe('세션 행 컨텍스트 % 칩 높이', () => {
  it('칩과 톤별 규칙에 자리를 차지하는 테두리가 없고 안쪽 그림자로 그린다', () => {
    for (const sel of ['.sess-row-ctx', '.sess-row-ctx[data-tone="warn"]', '.sess-row-ctx[data-tone="error"]']) {
      const d = decl(sel);
      expect(d, sel).not.toMatch(/(^|;|\s)border(-color|-width|-top|-bottom)?\s*:/);
      expect(d, sel).not.toMatch(/padding\s*:\s*[1-9]/);
    }
    expect(decl('.sess-row-ctx[data-tone="warn"]')).toMatch(/box-shadow:\s*inset 0 0 0 1px/);
    expect(decl('.sess-row-ctx[data-tone="error"]')).toMatch(/box-shadow:\s*inset 0 0 0 1px/);
  });
});
