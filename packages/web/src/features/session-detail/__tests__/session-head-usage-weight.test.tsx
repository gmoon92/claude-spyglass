/**
 * session-head-usage-weight.test.tsx — 세션 상세 사실 줄 「사용량」 은 비용 무게(5.2 D3)
 *
 * 서버 /api/sessions/:id/summary 가 data.usage_weight(세션 보관 기록 전체 무게 — 목록 「사용량」·홈 「비싼 세션」 과 같은 값)를 준다.
 * 사실 줄은 이 값을 보이고 원 토큰(tokens.total)은 쓰지 않는다. 없으면(옛 서버) 「—」.
 * 전략: parseSessionSummary 로 서버 모양을 읽고 renderToStaticMarkup(useEffect 미발화). 기본 t 는 키를 그대로 돌려준다.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SessionDetailHead } from '../SessionDetailHead';
import { parseSessionSummary } from '../../../lib/session-summary-api';

beforeAll(() => {
  (globalThis as unknown as { window?: object }).window =
    ((globalThis as unknown as { window?: object }).window as never) ?? ({} as never);
});
afterAll(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

const summary = (extra: Record<string, unknown> = {}) => ({
  session_id: 's1',
  started_at: 1_000_000,
  ended_at: null,
  tokens: { total: 9_000_000, cache_hit_rate: 0.5, by_model: [{ model: 'claude-sonnet-5-5', requests: 3 }] },
  ...extra,
});

function usageFact(raw: unknown): string {
  const html = renderToStaticMarkup(
    <SessionDetailHead
      sessionId="s1-aaaa-bbbb"
      title={{ state: 'text', text: '입력' }}
      alias={{ session: null, project: null }}
      projectName="alpha"
      liveState="ended"
      turnCount={3}
      facts={parseSessionSummary(raw)}
      onBack={() => {}}
      onShowRequests={() => {}}
    />,
  );
  const m = html.match(/<div class="fact"[^>]*><dt>ui:session-head\.fact-usage<\/dt><dd>([\s\S]*?)<\/dd><\/div>/);
  expect(m).not.toBeNull();
  return m![0];
}

describe('사실 줄 사용량 — /summary usage_weight(D3)', () => {
  it('usage_weight 를 보이고 원 토큰(tokens.total)은 보이지 않는다', () => {
    const fact = usageFact(summary({ usage_weight: 1_500_000 }));
    expect(fact).toContain('1.5M');
    expect(fact).not.toContain('9.0M');
    expect(fact).toContain('data-tip="session:rows.usage-tip"');
  });

  it('usage_weight 가 없으면(옛 서버) 원 토큰으로 채우지 않고 「—」', () => {
    const fact = usageFact(summary());
    expect(fact).toContain('fact-none');
    expect(fact).not.toContain('9.0M');
  });

  it('호출이 없어 0 이면 0 으로 보인다(—가 아니다)', () => {
    const fact = usageFact(summary({ usage_weight: 0 }));
    expect(fact).not.toContain('fact-none');
  });
});

describe('긴 세션 제목 — 상세 카드를 넓히지 않는다', () => {
  const long = 'abcdefghij'.repeat(16);

  it('제목은 말줄임 대상 안에 전부 담긴다', () => {
    const html = renderToStaticMarkup(
      <SessionDetailHead sessionId="s1-aaaa-bbbb" title={{ state: 'text', text: long }} alias={{ session: null, project: null }}
        projectName="alpha" liveState="ended" turnCount={3} facts={null} onBack={() => {}} onShowRequests={() => {}} />,
    );
    expect(html).toMatch(new RegExp(`<h2 class="session-title"><[^>]*detail-session-title[^>]*>[^<]*${long}`));
  });

  // jsdom 은 배치를 재지 않는다 — 열 폭을 카드에 묶는 규칙을 본다(없으면 nowrap 제목의 폭이 열을 넓힌다).
  it('차트 카드의 열은 카드 폭을 넘지 않는다', () => {
    const css = readFileSync(join(__dirname, '../../../../assets/css/default-view.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const block = /\.view-section#chartSection \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)/);
  });
});
