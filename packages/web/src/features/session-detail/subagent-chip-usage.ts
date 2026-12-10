/**
 * features/session-detail/subagent-chip-usage.ts — 서브에이전트 칩에 붙일 실제 사용량 (4.17 F26, dev-plan 6-4).
 *
 * 왜 있나: 칩이 보이던 숫자는 부모가 Agent 를 부른 응답의 토큰(수천)이었고, 서브에이전트가 스스로 쓴 양(수천만)은
 *   어디에도 없었다. 서버 GET /api/sessions/:id/subagent-usage 가 실행(agent_id)마다 실제 토큰과 칩 키를 준다.
 *
 * 규칙(칩 = 한 턴 안에 이어진 같은 종류 Agent 호출 묶음, turn-rows.ts compressFlowWithResponses):
 *  1. 칩의 호출(tool_use_id)과 이어진 실행(agent_tool_use_id)의 토큰을 더한다.
 *  2. 잇지 못한 실행(agent_tool_use_id=null — 같은 턴에 같은 종류를 병렬로 부를 때 흔하다)은 같은 턴·같은 종류 안에서
 *     - 칩이 하나뿐이면 그 칩에 더한다.
 *     - 칩이 여럿이어도 '실행을 찾지 못한 호출 수' 와 '잇지 못한 실행 수' 가 같으면 시작 시각 순서로 짝짓는다
 *       (호출 timestamp ↔ 실행 first_at — 서브에이전트는 부른 순서대로 시작한다. 5.0.0 S1 실데이터 3f17e149 T20).
 *     - 수가 다르면 어느 칩 것인지 몰라 넣지 않는다.
 *  3. 칩의 호출마다 실행을 찾았을 때만 숫자를 보인다. 모자라면 'none'(시안 '—' "사용량 기록 없음") —
 *     일부 합을 보이면 실제보다 작게 읽힌다.
 *  4. 실행 목록을 읽지 못했으면(null) 아무것도 붙이지 않는다 — '기록 없음' 과 '읽지 못함' 을 섞지 않는다(CON-019).
 * 대상은 Agent 호출 칩뿐이다(스킬·Task·MCP·도구·응답 칩은 서브에이전트 실행이 아니다).
 *
 * 호출 흐름: SessionDetailContainer(fetch → SubagentRunsContext) → ChipFlow(턴의 flow 로 계산) → Chip(표시)
 * 의존성: 없음(순수 함수)
 */
import type { FlowItem } from './Chip';

/** 서버 SessionSubagentRun 중 화면이 쓰는 칸. */
export interface SubagentRun {
  agent_id: string;
  agent_type: string;
  agent_tool_use_id: string | null;
  turn_id: string | null;
  tokens_total: number;
  /** 실행 시작 시각(ms) — 잇지 못한 실행을 호출 순서로 짝지을 때. */
  first_at: number;
}

export type ChipUsage = { kind: 'tokens'; tokens: number } | { kind: 'none' };

interface AgentCall { tool_use_id?: unknown; tool_detail?: unknown; turn_id?: unknown; tool_name?: unknown; timestamp?: unknown }

function agentCalls(item: FlowItem): AgentCall[] | null {
  if (item.kind !== 'tool' || item.isGroup || !item.items?.length) return null;
  const calls = item.items as AgentCall[];
  return calls[0].tool_name === 'Agent' ? calls : null;
}

const groupKey = (turn: unknown, agentType: unknown) => `${String(turn ?? '')}\u0000${String(agentType ?? '')}`;

/** flow 의 Agent 칩마다 사용량. 키는 flow 안 위치. 실행 목록이 null 이면 빈 Map. */
export function agentChipUsage(flow: readonly FlowItem[], runs: readonly SubagentRun[] | null): Map<number, ChipUsage> {
  const out = new Map<number, ChipUsage>();
  if (!runs) return out;

  const linked = new Map<string, SubagentRun>();
  const unlinked = new Map<string, SubagentRun[]>();
  for (const r of runs) {
    if (r.agent_tool_use_id) linked.set(r.agent_tool_use_id, r);
    else {
      const k = groupKey(r.turn_id, r.agent_type);
      unlinked.set(k, [...(unlinked.get(k) ?? []), r]);
    }
  }

  // 칩마다 이어진 실행 합과, 실행을 찾지 못한 호출(같은 턴·종류 묶음별)을 모은다.
  type Chip = { index: number; calls: AgentCall[]; tokens: number; found: number; key: string };
  const chips: Chip[] = [];
  const missing = new Map<string, Array<{ chip: Chip; at: number }>>();
  flow.forEach((item, index) => {
    const calls = agentCalls(item);
    if (!calls) return;
    const chip: Chip = { index, calls, tokens: 0, found: 0, key: groupKey(calls[0].turn_id, calls[0].tool_detail) };
    for (const c of calls) {
      const r = typeof c.tool_use_id === 'string' ? linked.get(c.tool_use_id) : undefined;
      if (r) { chip.tokens += r.tokens_total; chip.found += 1; }
      else missing.set(chip.key, [...(missing.get(chip.key) ?? []), { chip, at: typeof c.timestamp === 'number' ? c.timestamp : 0 }]);
    }
    chips.push(chip);
  });

  for (const [key, holes] of missing) {
    const spare = unlinked.get(key) ?? [];
    const chipsInGroup = new Set(holes.map((h) => h.chip));
    if (chipsInGroup.size === 1) {
      const [chip] = chipsInGroup;
      for (const r of spare) { chip.tokens += r.tokens_total; chip.found += 1; }
    } else if (spare.length === holes.length) {
      const byCall = [...holes].sort((a, b) => a.at - b.at);
      const byRun = [...spare].sort((a, b) => a.first_at - b.first_at);
      byCall.forEach((h, i) => { h.chip.tokens += byRun[i].tokens_total; h.chip.found += 1; });
    }
  }

  for (const c of chips) out.set(c.index, c.found >= c.calls.length ? { kind: 'tokens', tokens: c.tokens } : { kind: 'none' });
  return out;
}
