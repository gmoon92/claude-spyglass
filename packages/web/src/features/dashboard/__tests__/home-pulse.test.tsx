/**
 * home-pulse.test.tsx — 홈 1차 자리의 "지금 볼 것"(활동 중·막힌 곳·손볼 문서). 시안 foundation.html?page=home pulse().
 * 막힌 곳 = 활성 세션 중 같은 도구가 연달아 실패한 세션(메뉴 막대 tray-data pickAttention 과 같은 기준).
 */
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { pulseCounts, HomePulseView } from '../HomePulse';

describe('pulseCounts', () => {
  it('활동 중은 활성 세션 수, 막힌 곳은 그중 연속 실패가 있는 세션(비활성 세션의 실패는 세지 않음)', () => {
    const active = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const friction = { repeated_failures: [
      { session_id: 'b', tool_name: 'Bash', streak: 3 },
      { session_id: 'b', tool_name: 'Edit', streak: 5 },
      { session_id: 'zz', tool_name: 'Bash', streak: 9 },
    ] };
    expect(pulseCounts(active, friction)).toEqual({ active: 3, blocked: 1, firstBlocked: 'b' });
  });
  it('모양이 틀리면 0 — 모르면 null', () => {
    expect(pulseCounts(null, null)).toEqual({ active: null, blocked: null, firstBlocked: null });
    expect(pulseCounts([], { repeated_failures: 'x' })).toEqual({ active: 0, blocked: 0, firstBlocked: null });
  });
});

describe('HomePulseView', () => {
  it('네 줄, 막힌 곳·손볼 문서가 있으면 주의 색, 모르는 값은 —', () => {
    const html = renderToStaticMarkup(<HomePulseView active={2} blocked={1} docsToFix={4} />);
    expect([...html.matchAll(/data-pulse="([a-z]+)"/g)].map((m) => m[1])).toEqual(['active', 'blocked', 'context', 'docs']);
    expect(html).toMatch(/data-pulse="blocked"[\s\S]*?pulse-value--warn/);
    expect(html).toMatch(/data-pulse="docs"[\s\S]*?pulse-value--warn/);
    const none = renderToStaticMarkup(<HomePulseView active={null} blocked={0} docsToFix={null} />);
    expect(none).toMatch(/data-pulse="active"[\s\S]*?>—</);
    expect(none).not.toMatch(/data-pulse="blocked"[\s\S]*?pulse-value--warn/);
  });

  it('첫 응답 전에는 숫자 칸이 스켈레톤 — "—"·"0" 을 값처럼 보이지 않는다(H1), 줄마다 앞 아이콘(H5)', () => {
    const html = renderToStaticMarkup(<HomePulseView active={null} blocked={null} docsToFix={null} loading />);
    expect(html.match(/pulse-value--loading/g)).toHaveLength(4);
    expect(html).not.toContain('>—<');
    expect(html.match(/class="icon pulse-icon"/g)).toHaveLength(4);
  });
});
