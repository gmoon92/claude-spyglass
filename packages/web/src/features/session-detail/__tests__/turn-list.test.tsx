/**
 * 흐름 탭 세로 턴 목록(5.2 S17~S19) 회귀 테스트.
 *
 * 지키는 것:
 *  - S17 모든 턴이 최신부터 한 행씩 — 입력 한 줄 + 칩(고른 턴만이 아니라 전부). 입력은 가리기 대상.
 *  - S19 연속 실패는 첫 실패가 든 턴에만 접혀 붙는다. 실패 없는 턴엔 아무것도 없다. 마지막 오류도 가리기 대상.
 *  - 고르지 않은 턴의 칩은 그 턴을 고르기만 하고, 아래 요청 표(다른 턴의 행)로 점프하지 않는다.
 *  - S20 놓침은 놓침 있는 턴에만, judged_to 뒤 턴은 「판정 전」, 판정된 턴에 놓침이 없으면 아무것도 없다(가짜 0 금지 D8).
 *    명령 조각은 가리기 대상, 누르면 문서 건강(/docs). 못 읽으면(옛 서버 404) 놓침도 판정 전도 없다.
 *    서버가 계산 중(202)·지난 값(stale)이면 다시 읽고, 끝나지 않으면 멈춘다.
 *  - S21 origin auto 만 「자동」·[사람 입력만] 으로 숨김, unknown 은 사람으로 꾸미지도 숨기지도 않는다. 「n 턴 · 자동 m」, origin 없으면 자동 수를 안 그린다.
 *  - S22 「첫 입력 전 도구 n · 보기」 — 도구 행만 센다, 보기는 요청 탭.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TurnList } from '../TurnList';
import { FlowPane } from '../FlowPane';
import { PrologueLine } from '../FlowTools';
import { parseTurnFailures } from '../../../lib/turn-failures-api';
import { setPrivacyMask } from '../../../lib/privacy-mask';
import { COMPUTING_GIVE_UP_MS } from '../../../lib/docs-health-api';
import type { TurnMisses } from '../use-turn-misses';

const SID = 'sess-1';

function tool(id: string, turn: string, tool_name: string) {
  return { id, type: 'tool_call', turn_id: turn, timestamp: 1_700_000_000_000, tool_name };
}

const TURNS: any[] = [
  { turn_id: 't1', turn_index: 1, started_at: 1_700_000_000_000, prompt: { preview: 'cd /Users/someone/repo && ls' }, items: [{ kind: 'tool', request: tool('a1', 't1', 'Read') }] },
  { turn_id: 't2', turn_index: 2, started_at: 1_700_000_100_000, prompt: { preview: '테스트 돌려 줘' }, items: [{ kind: 'tool', request: tool('b1', 't2', 'Bash') }] },
  { turn_id: 't3', turn_index: 3, started_at: 1_700_000_200_000, prompt: null, items: [] },
];

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  globalThis.__setTestT?.((key: string, vars?: Record<string, unknown>) => (vars ? `${key}${JSON.stringify(vars)}` : key));
  if (!(Element.prototype as any).scrollIntoView) (Element.prototype as any).scrollIntoView = () => {};
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  vi.unstubAllGlobals();
  act(() => root.unmount());
  act(() => setPrivacyMask(false));
  document.body.innerHTML = '';
});

const rows = () => [...container.querySelectorAll<HTMLElement>('li.turn')];
const row = (id: string) => container.querySelector<HTMLElement>(`li.turn[data-turn="${id}"]`)!;

describe('parseTurnFailures — 연속 실패를 첫 실패 턴에 묶는다', () => {
  const raw = {
    repeated_failures: [
      { session_id: SID, tool_name: 'Bash', streak: 3, first_turn_id: 't2' },
      { session_id: SID, tool_name: 'Bash', streak: 4, first_turn_id: 't2' },
      { session_id: SID, tool_name: 'Edit', streak: 2, first_turn_id: null },
      { session_id: 'other', tool_name: 'Read', streak: 9, first_turn_id: 't1' },
    ],
    top_failing_tools: [{ tool_name: 'Bash', last_error: 'exit 1: /Users/someone/repo' }],
  };

  it('같은 턴·같은 도구는 한 줄(가장 긴 연속), 턴 모름·다른 세션은 버린다', () => {
    const m = parseTurnFailures(raw, SID)!;
    expect([...m.keys()]).toEqual(['t2']);
    expect(m.get('t2')).toEqual([{ tool: 'Bash', streak: 4, lastError: 'exit 1: /Users/someone/repo' }]);
  });

  it('모양이 틀리면 null(실패 접힘만 빠진다)', () => {
    expect(parseTurnFailures({}, SID)).toBeNull();
    expect(parseTurnFailures(null, SID)).toBeNull();
  });
});

describe('TurnList — 턴마다 한 행', () => {
  it('최신 턴이 위, 모든 턴에 입력 한 줄과 칩(고르지 않은 턴도)', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId="t2" />));
    expect(rows().map((r) => r.dataset.turn)).toEqual(['t3', 't2', 't1']);
    expect(row('t1').querySelector('.turn-input')!.textContent).toBe('cd /Users/someone/repo && ls');
    expect(row('t1').querySelector('[data-chip-key="tool:Read"]')).not.toBeNull();
    expect(row('t2').querySelector('[data-chip-key="tool:Bash"]')).not.toBeNull();
    expect(row('t2').classList.contains('is-selected')).toBe(true);
    expect(row('t2').querySelector('.turn-no')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('입력이 없는 턴은 「입력 기록 없음」, 흐름이 없으면 칩 줄을 그리지 않는다', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} />));
    expect(row('t3').querySelector('.turn-input')!.textContent).toBe('session:session-detail.turn-list.no-input');
    expect(row('t3').querySelector('.chip-row')).toBeNull();
  });

  it('가리는 중이면 입력 원문 대신 입력 가림', () => {
    act(() => setPrivacyMask(true));
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} />));
    expect(container.textContent).not.toContain('/Users/someone');
    expect(row('t1').querySelector('.turn-input')!.textContent).toBe('ui:privacy.input');
  });

  it('T번호를 누르면 그 턴을 고른다', () => {
    let picked = '';
    act(() => root.render(<TurnList turns={TURNS} activeTurnId="t2" onSelect={(id) => { picked = id; }} />));
    act(() => row('t1').querySelector<HTMLElement>('.turn-no')!.click());
    expect(picked).toBe('t1');
  });
});

describe('TurnList — 실패 턴 접힘(S19)', () => {
  const failures = parseTurnFailures({
    repeated_failures: [{ session_id: SID, tool_name: 'Bash', streak: 4, first_turn_id: 't2' }],
    top_failing_tools: [{ tool_name: 'Bash', last_error: 'exit 1: /Users/someone/repo' }],
  }, SID);

  it('실패가 든 턴에만 접힌 「Bash 4번 연속 실패」, 다른 턴엔 아무것도 없다', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} failures={failures} />));
    const fold = row('t2').querySelector<HTMLDetailsElement>('details.turn-fail')!;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')!.textContent).toBe('session:session-detail.friction.repeat{"tool":"Bash","count":4}');
    expect(fold.querySelector('dd')!.textContent).toBe('exit 1: /Users/someone/repo');
    expect(row('t1').querySelector('.turn-fail')).toBeNull();
    expect(row('t3').querySelector('.turn-fail')).toBeNull();
  });

  it('실패를 아직 모르면(null) 접힘이 없다 — 가짜 0 도 없다', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} failures={null} />));
    expect(container.querySelector('.turn-fail')).toBeNull();
  });

  it('가리는 중이면 마지막 오류문(경로 섞임)도 가린다', () => {
    act(() => setPrivacyMask(true));
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} failures={failures} />));
    expect(row('t2').querySelector('dd')!.textContent).toBe('ui:privacy.content');
  });

  it('「오류 요청」 단추는 요청 탭으로 갈 길이 주어질 때만', () => {
    let went = 0;
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} failures={failures} />));
    expect(row('t2').querySelector('.turn-fail button')).toBeNull();
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} failures={failures} onShowRequests={() => { went += 1; }} />));
    act(() => row('t2').querySelector<HTMLElement>('.turn-fail button')!.click());
    expect(went).toBe(1);
  });
});

describe('FlowPane — 칩 점프는 고른 턴에서만', () => {
  function setup(onPick: (id: string) => void) {
    const log = document.createElement('table');
    log.innerHTML = '<tbody><tr data-chip-key="tool:Bash" data-request-id="x"><td>Bash</td></tr><tr data-chip-key="tool:Read" data-request-id="y"><td>Read</td></tr></tbody>';
    document.body.appendChild(log);
    const refs = { logBodyRef: { current: log.querySelector('tbody') as HTMLElement }, detailRootRef: { current: null } };
    act(() => root.render(<FlowPane turns={TURNS} activeTurnId="t1" sessionTotalTokens={10} chipRefs={refs} onMarkerClick={onPick} />));
    return log;
  }

  it('고르지 않은 턴의 칩은 그 턴을 고르고, 아래 다른 턴의 행을 깜박이지 않는다', () => {
    let picked = '';
    const log = setup((id) => { picked = id; });
    act(() => row('t2').querySelector<HTMLElement>('[data-chip-key="tool:Bash"]')!.click());
    expect(picked).toBe('t2');
    expect(log.querySelector('tr[data-chip-key="tool:Bash"]')!.classList.contains('row-highlight-flash')).toBe(false);
  });

  it('고른 턴의 칩은 그대로 아래 요청 행으로 점프한다', () => {
    let picked = '';
    const log = setup((id) => { picked = id; });
    act(() => row('t1').querySelector<HTMLElement>('[data-chip-key="tool:Read"]')!.click());
    expect(picked).toBe('');
    expect(log.querySelector('tr[data-chip-key="tool:Read"]')!.classList.contains('row-highlight-flash')).toBe(true);
  });
});

describe('TurnList — 규칙 놓침(S20)', () => {
  // t1 은 판정 범위 안(놓침 있음), t2 도 범위 안(놓침 없음), t3 는 judged_to 뒤.
  const misses: TurnMisses = {
    byTurn: new Map([['t1', [{ doc: 'push', doc_id: 24, kind: 'skill', excerpt: 'git push origin /Users/someone/repo' }]]]),
    judgedTo: 1_700_000_150_000,
  };

  it('놓침 있는 턴에만 「push 스킬 놓침 · 명령 조각」, 누르면 그 문서 상세', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} misses={misses} />));
    const flag = row('t1').querySelector<HTMLAnchorElement>('.miss-flag')!;
    expect(flag.getAttribute('href')).toBe('/docs/24');
    expect(flag.querySelector('span')!.textContent).toBe('session:session-detail.turn-list.miss{"doc":"push","kind":"ui:docs-health.kind.skill"}');
    expect(flag.querySelector('small')!.textContent).toBe('git push origin /Users/someone/repo');
    expect(container.querySelectorAll('.miss-flag')).toHaveLength(1);
  });

  it('판정된 턴에 놓침이 없으면 아무것도 없다 — 「놓침 0」 도 판정 전도 아니다', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} misses={misses} />));
    expect(row('t2').querySelector('.miss-flag')).toBeNull();
    expect(row('t2').querySelector('.miss-pending')).toBeNull();
    // 행 본문은 입력·칩뿐 — 놓침 칸 자리도, 숫자 0 도 없다(T번호·시각 칸은 시간대 따라 달라 보지 않는다).
    const body = row('t2').querySelector('.turn-body')!;
    expect(body.children).toHaveLength(2); // 입력 줄 + 칩 줄
    expect(body.textContent).not.toMatch(/miss|0/);
  });

  it('judged_to 뒤에 시작한 턴은 「판정 전」 꼬리표만', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} misses={misses} />));
    expect(row('t3').querySelector('.miss-pending')!.textContent).toBe('session:session-detail.turn-list.miss-pending');
    expect(row('t3').querySelector('.miss-flag')).toBeNull();
    expect(row('t1').querySelector('.miss-pending')).toBeNull();
  });

  it('한 번도 판정하지 않았으면(judged_to null) 모든 턴이 판정 전', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} misses={{ byTurn: new Map(), judgedTo: null }} />));
    expect(container.querySelectorAll('.miss-pending')).toHaveLength(3);
    expect(container.querySelector('.miss-flag')).toBeNull();
  });

  it('놓침을 모르면(null) 놓침도 판정 전도 그리지 않는다', () => {
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} misses={null} />));
    expect(container.querySelector('.miss-flag')).toBeNull();
    expect(container.querySelector('.miss-pending')).toBeNull();
  });

  it('가리는 중이면 명령 조각(경로 섞임)을 가린다', () => {
    act(() => setPrivacyMask(true));
    act(() => root.render(<TurnList turns={TURNS} activeTurnId={null} misses={misses} />));
    expect(row('t1').querySelector('.miss-flag small')!.textContent).toBe('ui:privacy.content');
    expect(container.textContent).not.toContain('/Users/someone');
  });
});

describe('FlowPane — 세션 놓침을 읽어 턴에 단다', () => {
  const noRefs = { logBodyRef: { current: null }, detailRootRef: { current: null } };
  function stubFetch(misses: { status: number; body?: unknown }) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/misses')) {
        return new Response(JSON.stringify(misses.body ?? {}), { status: misses.status });
      }
      return new Response(JSON.stringify({ success: true, data: { repeated_failures: [] } }), { status: 200 });
    }));
  }
  const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); }); };

  it('응답의 놓침 턴에 단추, judged_to 뒤 턴에 판정 전', async () => {
    stubFetch({ status: 200, body: { success: true, data: {
      session_id: SID, judged_to: 1_700_000_150_000,
      turns: [{ turn_id: 't2', turn_at: 1_700_000_100_000, misses: [{ doc: 'commit', kind: 'skill', excerpt: null }] }],
    } } });
    act(() => root.render(<FlowPane sessionId={SID} turns={TURNS} activeTurnId="t1" sessionTotalTokens={10} chipRefs={noRefs} />));
    await flush();
    expect(row('t2').querySelector('.miss-flag')).not.toBeNull();
    expect(row('t2').querySelector('.miss-flag small')).toBeNull();
    expect(row('t1').querySelector('.miss-flag')).toBeNull();
    expect(row('t3').querySelector('.miss-pending')).not.toBeNull();
  });

  describe('서버가 Worker 에서 계산하는 동안', () => {
    const at = (judged_to: number, turn: string) => ({ session_id: SID, judged_to, turns: [{ turn_id: turn, turn_at: 1, misses: [{ doc: 'commit', kind: 'skill', excerpt: null }] }] });
    const computing = { status: 202, body: { success: true, status: 'computing', retry_after_ms: 1000 } };
    const failed = { status: 500, body: { success: false, error: 'docs-health worker is not running' } };
    const ready = { status: 200, body: { success: true, status: 'ready', data: at(1_700_000_150_000, 't2') } };
    /** 응답을 차례로 준다(마지막 것은 되풀이). 놓침 요청 수를 돌려준다. */
    function sequence(...steps: Array<{ status: number; body: unknown }>) {
      let calls = 0;
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (!url.includes('/misses')) return new Response(JSON.stringify({ success: true, data: { repeated_failures: [] } }), { status: 200 });
        const s = steps[Math.min(calls++, steps.length - 1)]!;
        return new Response(JSON.stringify(s.body), { status: s.status });
      }));
      return () => calls;
    }
    const show = async () => { act(() => root.render(<FlowPane sessionId={SID} turns={TURNS} activeTurnId="t1" sessionTotalTokens={10} chipRefs={noRefs} />)); await advance(0); };
    const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('계산 중(202)이면 아무것도 그리지 않고 기다렸다가, 값이 오면 그리고 더 읽지 않는다', async () => {
      const calls = sequence(computing, computing, ready);
      await show();
      expect(rows()).toHaveLength(3); // 턴 목록은 그대로 보인다
      expect(container.querySelector('.miss-flag')).toBeNull();
      expect(container.querySelector('.miss-pending')).toBeNull();
      await advance(2_000);
      expect(row('t2').querySelector('.miss-flag')).not.toBeNull();
      await advance(60_000);
      expect(calls()).toBe(3);
    });

    it('지난 값(stale)은 보이면서 다시 읽고, 그 사이 실패해도 보던 값을 지우지 않는다', async () => {
      const stale = { status: 200, body: { success: true, status: 'stale', retry_after_ms: 1000, data: at(1_700_000_050_000, 't1') } };
      const calls = sequence(stale, failed);
      await show();
      expect(row('t1').querySelector('.miss-flag')).not.toBeNull();
      await advance(60_000);
      expect(row('t1').querySelector('.miss-flag')).not.toBeNull();
      expect(calls()).toBe(2);
    });

    it('읽지 못하면(500) 턴 목록은 두고 놓침도 판정 전도 그리지 않는다', async () => {
      sequence(failed);
      await show();
      expect(rows()).toHaveLength(3);
      expect(container.querySelector('.miss-flag')).toBeNull();
      expect(container.querySelector('.miss-pending')).toBeNull();
    });

    it('계산이 끝나지 않으면 COMPUTING_GIVE_UP_MS 뒤 멈추고, 세션을 떠나면 바로 멈춘다', async () => {
      const calls = sequence(computing);
      await show();
      await advance(COMPUTING_GIVE_UP_MS + 5_000);
      const stopped = calls();
      await advance(30_000);
      expect(calls()).toBe(stopped);

      const again = sequence(computing);
      act(() => root.render(<div />));
      await show();
      act(() => root.render(<div />));
      const left = again();
      await advance(30_000);
      expect(again()).toBe(left);
    });
  });

  it('옛 서버(404)면 놓침도 판정 전도 없다', async () => {
    stubFetch({ status: 404 });
    act(() => root.render(<FlowPane sessionId={SID} turns={TURNS} activeTurnId="t1" sessionTotalTokens={10} chipRefs={noRefs} />));
    await flush();
    expect(container.querySelector('.miss-flag')).toBeNull();
    expect(container.querySelector('.miss-pending')).toBeNull();
  });
});

describe('흐름 — 자동 턴(S21)', () => {
  const noRefs = { logBodyRef: { current: null }, detailRootRef: { current: null } };
  const WITH_ORIGIN: any[] = [
    { ...TURNS[0], origin: 'human' },
    { ...TURNS[1], origin: 'auto', prompt: { preview: '<task-notification>' } },
    { ...TURNS[2], origin: 'unknown' },
  ];

  it('auto 턴만 「자동」 꼬리표, human 은 사람 아이콘, unknown 은 아무것도 없다', () => {
    act(() => root.render(<TurnList turns={WITH_ORIGIN} activeTurnId={null} />));
    expect(row('t2').querySelector('.src-tag')!.textContent).toBe('session:session-detail.turn-list.auto');
    expect(row('t2').classList.contains('turn--auto')).toBe(true);
    expect(row('t1').querySelector('.src-tag')).toBeNull();
    expect(row('t1').querySelector('.src-human')).not.toBeNull();
    expect(row('t3').querySelector('.src-tag, .src-human')).toBeNull();
  });

  it('「n 턴 · 자동 m」, [사람 입력만] 을 켜면 auto 만 숨고 unknown 은 남는다', () => {
    act(() => root.render(<FlowPane turns={WITH_ORIGIN} activeTurnId="t1" sessionTotalTokens={10} chipRefs={noRefs} />));
    const meta = container.querySelector('.flow-tools-meta')!.textContent;
    expect(meta).toContain('session:session-detail.turn-views.meta-tool-count{"count":3}');
    expect(meta).toContain('session:session-detail.turn-list.auto-count{"count":1}');
    const toggle = container.querySelector<HTMLButtonElement>('.human-only')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(rows().map((r) => r.dataset.turn)).toEqual(['t3', 't1']);
    // 숨겨도 세는 수는 그대로(전체 턴과 자동 턴 수).
    expect(container.querySelector('.flow-tools-meta')!.textContent).toContain('{"count":3}');
  });

  it('origin 이 하나도 없으면(옛 서버) 자동 수와 [사람 입력만] 을 그리지 않는다 — 「자동 0」 을 만들지 않는다', () => {
    act(() => root.render(<FlowPane turns={TURNS} activeTurnId="t1" sessionTotalTokens={10} chipRefs={noRefs} />));
    expect(container.querySelector('.human-only')).toBeNull();
    expect(container.querySelector('.flow-tools-meta')!.textContent).not.toContain('auto-count');
  });
});

describe('흐름 — 첫 입력 전 도구(S22)', () => {
  const PROLOGUE: any[] = [
    { id: 'p1', type: 'tool_call', tool_name: 'Read' },
    { id: 'p2', type: 'tool_call', tool_name: 'Bash' },
    { id: 'p3', type: 'response' },
  ];

  it('도구 행만 세어 「첫 입력 전 도구 2」, 보기는 요청 탭으로', () => {
    let went = 0;
    act(() => root.render(<PrologueLine prologue={PROLOGUE} onShowRequests={() => { went += 1; }} />));
    expect(container.querySelector('.prologue-line span')!.textContent).toBe('session:session-detail.turn-list.prologue{"count":2}');
    act(() => container.querySelector<HTMLButtonElement>('.prologue-line button')!.click());
    expect(went).toBe(1);
  });

  it('도구 행이 없으면 줄이 없고, 갈 길이 없으면 보기 단추가 없다', () => {
    act(() => root.render(<PrologueLine prologue={[{ id: 'p3', type: 'response' }]} onShowRequests={() => {}} />));
    expect(container.querySelector('.prologue-line')).toBeNull();
    act(() => root.render(<PrologueLine prologue={PROLOGUE} />));
    expect(container.querySelector('.prologue-line button')).toBeNull();
  });
});
