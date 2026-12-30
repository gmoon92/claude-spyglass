/**
 * docs-to-fix.test.ts — 레일 문서 건강 칸 숫자(손볼 문서 수)는 본 화면과 같은 계산 한 곳(lib/docs-health-api deriveDocsHealthState)
 *
 * 단정(문서 건강 중간 대장 합의 msg_113f507a9118):
 *  - 서버 summary.needs_fix 가 있으면 그것, 옛 서버면 rule_hits 로 같은 규칙(넓은 규칙·자동 호출 대상 아님 제외)으로 센다.
 *  - 규칙이 하나도 없으면(noRules) 숫자 없음 — 본 화면 요약 띠 '-' 와 같다. 응답이 없어도 없음.
 */
import { describe, it, expect } from 'vitest';
import { docsToFixFrom } from '../use-top-data';
import type { DocsHealth } from '../../../lib/docs-health-api';

const base = (over: Partial<DocsHealth> = {}): DocsHealth => ({
  range: { from: 1, to: 2 },
  rules: [{} as DocsHealth['rules'][number]],
  rule_hits: [],
  rule_summary: { human_turns: 10, instructed_turns: 0, auto_only_turns: 0, unknown_turns: 0, decoded_commands: 0 },
  rules_unread: false,
  overview: null,
  ...over,
});
const hit = (manual: number, broad = false, auto = true) => ({ manual_turns: manual, broad, auto_invocable: auto, held_turns: 0 }) as unknown as DocsHealth['rule_hits'][number];

describe('docsToFixFrom', () => {
  it('서버 needs_fix 가 있으면 그것', () => {
    const d = base({ overview: { summary: { needs_fix: 4, docs: 0, called: 0, unused: 0, unused_90d: 0, ghost_calls: 0 }, docs: [], ghost: [], cleanup: [] } as unknown as DocsHealth['overview'] });
    expect(docsToFixFrom(d)).toBe(4);
  });
  it('옛 서버면 rule_hits 로 — 넓은 규칙·자동 호출 대상 아님은 빼고', () => {
    expect(docsToFixFrom(base({ rule_hits: [hit(3), hit(2, true), hit(1, false, false), hit(0)] }))).toBe(1);
  });
  it('규칙이 없으면·응답이 없으면 null(숫자 없음)', () => {
    expect(docsToFixFrom(base({ rules: [] }))).toBeNull();
    expect(docsToFixFrom(null)).toBeNull();
  });
});
