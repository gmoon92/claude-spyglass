/**
 * 흐름 탭 세로 턴 목록(5.2 S17~S19) 회귀 테스트.
 *
 * 지키는 것:
 *  - S17 모든 턴이 최신부터 한 행씩 — 입력 한 줄 + 칩(고른 턴만이 아니라 전부). 입력은 가리기 대상.
 *  - S19 연속 실패는 첫 실패가 든 턴에만 접혀 붙는다. 실패 없는 턴엔 아무것도 없다. 마지막 오류도 가리기 대상.
 *  - 고르지 않은 턴의 칩은 그 턴을 고르기만 하고, 아래 요청 표(다른 턴의 행)로 점프하지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TurnList } from '../TurnList';
import { FlowPane } from '../FlowPane';
import { parseTurnFailures } from '../../../lib/turn-failures-api';
import { setPrivacyMask } from '../../../lib/privacy-mask';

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
