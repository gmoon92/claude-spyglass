/**
 * 도구 탭 '막힌 곳' 카드(5.2 C8) — 기획 완료 기준:
 *  ① 프로젝트 미선택 → 고르라는 행동 ② 고른 프로젝트에 0건 → 막힌 곳 없음 ③ 읽지 못함 → 불러오기 실패 + 다시 시도 (가짜 0 금지)
 *  ④ 줄을 누르면 그 세션 상세의 해당 턴으로 연다(sessionTurnPath)
 *  ⑤ 숫자 기준은 홈 「지금 볼 것」 막힌 곳(pulseCounts)과 같은 repeated_failures 다.
 */
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useSSEStore } from '../../../stores/sse-store';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { MetaDocsBlockedCard } from '../MetaDocsBlockedCard';
import { blockedOfProject, hasProject, parseBlockedRuns, type BlockedRun } from '../blocked-runs';
import { pulseCounts } from '../../dashboard/HomePulse';
import { sessionTurnPath } from '../../../app/browse-route';

const run = (over: Partial<BlockedRun> = {}): BlockedRun => ({
  sessionId: 's1', projectName: 'hub', tool: 'Bash', streak: 4,
  firstTurnId: 't-9', firstTurn: 44, lastTurn: 47, aliasNo: 1, cause: null, ...over,
});
const html = (el: React.ReactElement) => renderToStaticMarkup(<MemoryRouter>{el}</MemoryRouter>);
const state = (h: string) => /data-blocked-state="(\w+)"/.exec(h)?.[1] ?? null;

describe('MetaDocsBlockedCard — 상태 구분', () => {
  it('프로젝트를 고르지 않으면 고르라는 안내(막힌 곳 없음이 아님)', () => {
    for (const project of [null, '', '__global__']) {
      const h = html(<MetaDocsBlockedCard project={project} runs={null} />);
      expect(state(h)).toBe('pick');
      expect(h).toContain('ui:tool-stats.blocked-pick');
      expect(h).not.toContain('ui:tool-stats.blocked-none');
    }
  });

  it('고른 프로젝트에 0건이면 막힌 곳 없음 — 고르라는 안내·실패와 다르다', () => {
    const h = html(<MetaDocsBlockedCard project="hub" runs={[run({ projectName: 'other' })]} />);
    expect(state(h)).toBe('none');
    expect(h).toContain('ui:tool-stats.blocked-none');
    expect(h).not.toContain('ui:tool-stats.blocked-pick');
    expect(h).not.toContain('ui:load-failed.message');
  });

  it('읽지 못하면 불러오기 실패 + 다시 시도 — 0건으로 보이지 않는다', () => {
    const h = html(<MetaDocsBlockedCard project="hub" runs={null} failed onRetry={() => {}} />);
    expect(state(h)).toBe('failed');
    expect(h).toContain('ui:load-failed.message');
    expect(h).toContain('ui:load-failed.retry');
    expect(h).not.toContain('ui:tool-stats.blocked-none');
  });

  it('읽는 중이면 스켈레톤 — 0건 문구를 먼저 보이지 않는다', () => {
    const h = html(<MetaDocsBlockedCard project="hub" runs={null} loading />);
    expect(state(h)).toBeNull();
    expect(h).not.toContain('ui:tool-stats.blocked-none');
    expect(h).not.toContain('ui:load-failed.message');
  });

  it('실패가 한 건이라도 있으면 줄이 보이고, 실패 상태 위에서도 이전 줄을 0건으로 바꾸지 않는다', () => {
    const h = html(<MetaDocsBlockedCard project="hub" runs={[run()]} />);
    expect(state(h)).toBe('rows');
  });
});

describe('MetaDocsBlockedCard — 줄', () => {
  it('줄을 누르면 그 세션 상세의 첫 실패 턴으로 연다', () => {
    const h = html(<MetaDocsBlockedCard project="hub" runs={[run()]} />);
    expect(h).toContain(`href="${sessionTurnPath('s1', 't-9')}"`);
  });

  it('흔한 까닭을 알면 줄에 까닭 이름이 붙고, 모르면 붙지 않는다', () => {
    const label = 'session:session-detail.friction.remedy.missing-path.label';
    expect(html(<MetaDocsBlockedCard project="hub" runs={[run({ cause: { kind: 'missing-path', count: 4, line: 'cat: /none: No such file or directory' } })]} />)).toContain(label);
    expect(html(<MetaDocsBlockedCard project="hub" runs={[run()]} />)).not.toContain('friction.remedy');
  });

  it('턴을 모르면 세션만 연다', () => {
    const h = html(<MetaDocsBlockedCard project="hub" runs={[run({ firstTurnId: null, firstTurn: null, lastTurn: null })]} />);
    expect(h).toContain('href="/sessions/s1"');
    expect(h).not.toContain('?turn=');
  });

  it('연속 실패가 긴 줄이 위로, 최대 5줄', () => {
    const runs = [1, 2, 3, 4, 5, 6, 7].map((n) => run({ sessionId: `s${n}`, streak: n + 2, firstTurnId: `t-${n}` }));
    const h = html(<MetaDocsBlockedCard project="hub" runs={runs} />);
    expect((h.match(/blocked-row"/g) ?? []).length).toBe(5);
    expect(h.indexOf('/sessions/s7')).toBeLessThan(h.indexOf('/sessions/s6'));
    expect(h).not.toContain('/sessions/s1?');
  });
});

describe('blocked-runs', () => {
  it('hasProject — 전체 sentinel 과 빈 값은 고르지 않은 것', () => {
    expect([null, '', '__global__'].map(hasProject)).toEqual([false, false, false]);
    expect(hasProject('hub')).toBe(true);
  });

  it('응답을 읽는다 — 모양이 틀리면 null(읽지 못함), 빈 목록은 [](0건)', () => {
    expect(parseBlockedRuns(null)).toBeNull();
    expect(parseBlockedRuns({})).toBeNull();
    expect(parseBlockedRuns({ repeated_failures: [] })).toEqual([]);
    expect(parseBlockedRuns({
      repeated_failures: [{ session_id: 's1', tool_name: 'Bash', streak: 4, project_name: 'hub', first_turn_id: 't-9', first_turn_index: 44, last_turn_index: 47, alias_no: 1 }, { nope: 1 }],
    })).toEqual([run()]);
  });

  it('홈 막힌 곳 숫자와 같은 기준 — 같은 응답에서 활동 중 세션만 거르면 pulseCounts.blocked 와 같다', () => {
    const friction = {
      repeated_failures: [
        { session_id: 's1', tool_name: 'Bash', streak: 4, project_name: 'hub' },
        { session_id: 's1', tool_name: 'Read', streak: 3, project_name: 'hub' },
        { session_id: 's2', tool_name: 'Bash', streak: 5, project_name: 'hub' },
        { session_id: 's3', tool_name: 'Bash', streak: 3, project_name: 'hub' },
      ],
    };
    const active = [{ id: 's1' }, { id: 's2' }];
    const cardSessions = new Set((parseBlockedRuns(friction) ?? []).filter((r) => active.some((a) => a.id === r.sessionId)).map((r) => r.sessionId));
    expect(cardSessions.size).toBe(pulseCounts(active, friction).blocked);
    // 카드는 모든 세션을 보이므로 s3 도 보인다.
    expect(blockedOfProject(parseBlockedRuns(friction) ?? [], 'hub').map((r) => r.sessionId)).toContain('s3');
  });
});

/**
 * DF-9(디자인 충실도) — 재현: 가리기를 끈 상태에서도 「세션 63 의 T4」 처럼 별칭이 보였다(WhereText 가 늘 aliasNo 를 썼다).
 * 세션 화면과 같은 규칙(B4·S27): 제목(첫 사람 입력), 가리기일 때만 「세션 n」, 가려도 ID 는 그대로.
 */
describe('MetaDocsBlockedCard — 세션 이름(DF-9)', () => {
  // store·가리기는 useSyncExternalStore 라 정적 렌더(서버 스냅샷)로는 안 보인다 — DOM 에 그린다.
  beforeAll(() => { (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
  const dom = (el: React.ReactElement): string => {
    const box = document.createElement('div');
    document.body.appendChild(box);
    const root = createRoot(box);
    act(() => root.render(<MemoryRouter>{el}</MemoryRouter>));
    const out = box.innerHTML;
    act(() => root.unmount());
    box.remove();
    return out;
  };
  afterEach(() => {
    setPrivacyMask(false);
    useSSEStore.setState({ sessions: [] } as never);
  });
  // 턴을 모르는 줄은 세션 이름만 그대로 나온다(테스트 t 는 키만 돌려줘 문장 안 변수를 볼 수 없다).
  const bare = (over: Partial<BlockedRun> = {}) => run({ firstTurnId: null, firstTurn: null, lastTurn: null, ...over });
  const seed = () => useSSEStore.setState({ sessions: [{ id: 's1', first_human_prompt: { request_id: 'r', timestamp: 1, text: '릴리스 노트 정리' } }] } as never);

  it('가리기를 끄면 세션 제목(첫 입력)을 보이고 별칭을 쓰지 않는다', () => {
    seed();
    const h = dom(<MetaDocsBlockedCard project="hub" runs={[bare()]} />);
    expect(h).toContain('릴리스 노트 정리');
    expect(h).not.toContain('ui:privacy.session');
  });

  it('가리기를 켜면 별칭 「세션 n」 — 제목은 보이지 않는다', () => {
    seed();
    setPrivacyMask(true);
    const h = dom(<MetaDocsBlockedCard project="hub" runs={[bare()]} />);
    expect(h).toContain('ui:privacy.session');
    expect(h).not.toContain('릴리스 노트 정리');
  });

  it('제목을 아직 모르면(목록 캐시에 없음) ID 앞부분 — 별칭으로 대신하지 않는다', () => {
    const h = dom(<MetaDocsBlockedCard project="hub" runs={[bare({ sessionId: 'abcdef0123456789' })]} />);
    expect(h).toContain('abcdef01');
    expect(h).not.toContain('ui:privacy.session');
  });
});
