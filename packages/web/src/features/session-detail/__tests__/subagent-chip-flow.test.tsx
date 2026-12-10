/**
 * ChipFlow + SubagentRunsContext — 서브에이전트 칩에 실제 사용량이 그려진다 (4.17 F26, 시안 chip()).
 *
 * 고정하는 것:
 *  - 실행 목록이 있으면 Agent 칩에 서브에이전트 토큰(fmtToken)을 숫자로, aria-label 에도 같은 글을 싣는다.
 *  - 잇지 못한 호출이 남으면 흐린 '—'(aria 에 '기록 없음' 문구).
 *  - 실행 목록을 모르면(Provider 없음·null) 칩에 아무것도 붙이지 않는다.
 *  - 도구 칩에는 붙지 않는다.
 * i18n 은 vitest.setup 의 기본 t(키 그대로)를 쓴다.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChipFlow } from '../ChipFlow';
import { SubagentRunsContext } from '../use-subagent-runs';
import type { SubagentRun } from '../subagent-chip-usage';

const turn = {
  turn_id: 'T1',
  items: [
    { kind: 'tool', request: { id: 'r1', type: 'tool_call', tool_name: 'Agent', tool_detail: 'Explore', tool_use_id: 'tuA', turn_id: 'T1' } },
    { kind: 'tool', request: { id: 'r2', type: 'tool_call', tool_name: 'Bash', tool_detail: 'ls', tool_use_id: 'tuB', turn_id: 'T1' } },
  ],
};
const runs = (tokens: number, linked = true): SubagentRun[] => [
  { agent_id: 'a1', agent_type: 'Explore', agent_tool_use_id: linked ? 'tuA' : 'other', turn_id: 'T9', tokens_total: tokens, first_at: 0 },
];

function render(value: SubagentRun[] | null | undefined) {
  const flow = <ChipFlow turn={turn} />;
  return renderToStaticMarkup(value === undefined ? flow : <SubagentRunsContext.Provider value={value}>{flow}</SubagentRunsContext.Provider>);
}

describe('ChipFlow — 서브에이전트 칩 사용량', () => {
  it('실행 토큰을 칩에 숫자로 보이고 aria 에도 싣는다', () => {
    const html = render(runs(45_800_000));
    expect(html).toMatch(/<span class="agent-chip-usage">45\.8M<\/span>/);
    expect(html).toContain('session:session-detail.turn-views.subagent-usage');
    expect(html.match(/agent-chip-usage/g)).toHaveLength(1);
  });

  it('잇지 못한 호출이 남으면 흐린 —', () => {
    const html = render(runs(10, false));
    expect(html).toContain('<span class="agent-chip-usage is-none" aria-hidden="true">—</span>');
    expect(html).toContain('session:session-detail.turn-views.subagent-usage-none');
  });

  it('실행 목록을 모르면 아무것도 붙이지 않는다', () => {
    expect(render(undefined)).not.toContain('agent-chip-usage');
    expect(render(null)).not.toContain('agent-chip-usage');
  });
});
