/**
 * session-list-usage-weight.test.tsx — 세션 목록 「사용량」 칸은 비용 무게(5.2 D3)
 *
 * 서버(/api/sessions)가 행마다 usage_weight(세션 보관 기록 전체 무게, 홈 「비싼 세션」 과 같은 값)를 준다.
 * 목록 1차 숫자는 이 무게이고 원 토큰(total_tokens)이 아니다 — 원 토큰은 「자세히」 에만.
 * 전략: renderToStaticMarkup(useEffect 미발화). vitest.setup 기본 t 는 키를 그대로 돌려준다.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { SessionListRow } from '../SessionListRow';
import type { SessionLike } from '../Sidebar';

beforeAll(() => {
  (globalThis as unknown as { window?: object }).window =
    ((globalThis as unknown as { window?: object }).window as never) ?? ({} as never);
});
afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

const base: SessionLike = {
  id: 's0001-aaaa-bbbb',
  project_name: 'alpha',
  started_at: 1_000_000,
  last_activity_at: 1_000_000,
  ended_at: 2_000_000,
  live_state: 'ended',
  first_human_prompt: { text: '입력' },
  total_tokens: 9_000_000,
};

function usageCell(s: SessionLike): string {
  const html = renderToStaticMarkup(
    <table><tbody><SessionListRow s={s} selected={false} ctx={null} activity={null} friction={null} when="" onSelect={() => {}} /></tbody></table>,
  );
  const m = html.match(/<td class="session-list-usage num">([\s\S]*?)<\/td>/);
  expect(m).not.toBeNull();
  return m![1];
}

describe('세션 목록 사용량 칸 — usage_weight(D3)', () => {
  it('서버 usage_weight 를 보이고 원 토큰(total_tokens)은 보이지 않는다', () => {
    const cell = usageCell({ ...base, usage_weight: 1_500_000 });
    expect(cell).toContain('1.5M');
    expect(cell).not.toContain('9.0M');
    expect(cell).toContain('data-tip="session:rows.usage-tip"');
    expect(cell).not.toContain('session:rows.tokens-tip');
  });

  it('무게 0 은 0 으로 보인다(호출 기록 없는 세션)', () => {
    const cell = usageCell({ ...base, usage_weight: 0 });
    expect(cell).toContain('class="session-list-weight"');
    expect(cell).not.toContain('9.0M');
  });

  it('usage_weight 가 없으면(옛 서버) 원 토큰으로 바꿔 채우지 않고 — 로 비운다', () => {
    const cell = usageCell(base);
    expect(cell).toContain('session-list-none');
    expect(cell).not.toContain('9.0M');
  });
});
