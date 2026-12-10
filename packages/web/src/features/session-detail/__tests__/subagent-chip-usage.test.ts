/**
 * agentChipUsage — 서브에이전트 칩에 붙일 실제 사용량 (4.17 F26, dev-plan 6-4, 시안 chip()).
 *
 * 고정하는 것:
 *  - 칩의 Agent 호출(tool_use_id)과 이어진 실행의 토큰을 더한다.
 *  - 잇지 못한 실행(agent_tool_use_id=null)은 같은 턴·같은 종류 칩이 하나뿐일 때만 그 칩에 더한다.
 *  - 칩 안의 호출마다 실행을 찾았을 때만 숫자, 아니면 'none'(시안 '—'). 실행 목록을 못 읽었으면 칩마다 아무것도 없음.
 *  - Agent 가 아닌 칩(도구·스킬·MCP·응답)은 대상이 아니다.
 */
import { describe, expect, it } from 'vitest';
import { agentChipUsage, type SubagentRun } from '../subagent-chip-usage';
import type { FlowItem } from '../Chip';

const call = (tool_use_id: string, agent: string, turn = 'T1') =>
  ({ id: `r-${tool_use_id}`, tool_name: 'Agent', tool_detail: agent, tool_use_id, turn_id: turn });
const agentChip = (agent: string, ...calls: ReturnType<typeof call>[]): FlowItem =>
  ({ kind: 'tool', name: 'Agent', count: calls.length, isAgent: true, agentName: agent, items: calls });
const run = (o: Partial<SubagentRun> & { agent_type: string; tokens_total: number }): SubagentRun =>
  ({ agent_id: Math.random().toString(36).slice(2), agent_tool_use_id: null, turn_id: 'T1', first_at: 0, ...o });

describe('agentChipUsage', () => {
  it('이어진 실행의 토큰을 칩마다 더한다', () => {
    const flow = [agentChip('Explore', call('tuA', 'Explore'), call('tuB', 'Explore'))];
    const runs = [
      run({ agent_type: 'Explore', agent_tool_use_id: 'tuA', tokens_total: 1000 }),
      run({ agent_type: 'Explore', agent_tool_use_id: 'tuB', tokens_total: 500 }),
    ];
    expect(agentChipUsage(flow, runs).get(0)).toEqual({ kind: 'tokens', tokens: 1500 });
  });

  it('잇지 못한 실행은 같은 턴·같은 종류 칩이 하나일 때 그 칩에 더한다(병렬 5개 묶음)', () => {
    const calls = ['t1', 't2', 't3'].map((id) => call(id, 'blog-editor', 'T2'));
    const flow = [agentChip('blog-editor', ...calls)];
    const runs = [
      run({ agent_type: 'blog-editor', turn_id: 'T2', tokens_total: 10 }),
      run({ agent_type: 'blog-editor', turn_id: 'T2', tokens_total: 20 }),
      run({ agent_type: 'blog-editor', turn_id: 'T2', agent_tool_use_id: 't3', tokens_total: 30 }),
    ];
    expect(agentChipUsage(flow, runs).get(0)).toEqual({ kind: 'tokens', tokens: 60 });
  });

  it('같은 턴에 같은 종류 칩이 둘이고 빈 호출 하나·잇지 못한 실행 하나면 그 실행은 빈 호출의 것이다', () => {
    const flow = [
      agentChip('Plan', call('p1', 'Plan')),
      { kind: 'tool', name: 'Bash', count: 1, isAgent: false, agentName: '', items: [{ tool_name: 'Bash' }] } as FlowItem,
      agentChip('Plan', call('p2', 'Plan')),
    ];
    const runs = [
      run({ agent_type: 'Plan', agent_tool_use_id: 'p1', tokens_total: 7 }),
      run({ agent_type: 'Plan', tokens_total: 99 }),
    ];
    const usage = agentChipUsage(flow, runs);
    expect(usage.get(0)).toEqual({ kind: 'tokens', tokens: 7 });
    expect(usage.get(2)).toEqual({ kind: 'tokens', tokens: 99 });
    expect(usage.has(1)).toBe(false);
  });

  it('같은 턴에 같은 종류 칩이 여럿이고 잇지 못한 실행 수가 빈 호출 수와 같으면 시작 시각 순서로 짝짓는다(5.0.0 S1 실데이터)', () => {
    const at = (id: string, ts: number) => ({ ...call(id, 'Explore'), timestamp: ts });
    const flow = [
      agentChip('Explore', at('e1', 100)),
      { kind: 'tool', name: 'Bash', count: 1, isAgent: false, agentName: '', items: [{ tool_name: 'Bash' }] } as FlowItem,
      agentChip('Explore', at('e2', 300)),
      agentChip('Explore', at('e3', 200)),
    ];
    const runs = [
      run({ agent_type: 'Explore', agent_tool_use_id: 'e1', tokens_total: 5 }),
      run({ agent_type: 'Explore', first_at: 350, tokens_total: 30 }),
      run({ agent_type: 'Explore', first_at: 250, tokens_total: 20 }),
    ];
    const usage = agentChipUsage(flow, runs);
    expect(usage.get(0)).toEqual({ kind: 'tokens', tokens: 5 });
    expect(usage.get(2)).toEqual({ kind: 'tokens', tokens: 30 }); // e2(300) ↔ 350
    expect(usage.get(3)).toEqual({ kind: 'tokens', tokens: 20 }); // e3(200) ↔ 250
  });

  it('빈 호출 수와 잇지 못한 실행 수가 다르면 짝짓지 않고 none', () => {
    const flow = [agentChip('Plan', call('p1', 'Plan')), agentChip('Plan', call('p2', 'Plan'))];
    const runs = [run({ agent_type: 'Plan', first_at: 10, tokens_total: 9 })];
    const usage = agentChipUsage(flow, runs);
    expect([usage.get(0), usage.get(1)]).toEqual([{ kind: 'none' }, { kind: 'none' }]);
  });

  it('호출 수보다 찾은 실행이 적으면 none — 일부 합으로 작게 보이지 않게', () => {
    const flow = [agentChip('Explore', call('a', 'Explore'), call('b', 'Explore'))];
    const runs = [run({ agent_type: 'Explore', agent_tool_use_id: 'a', tokens_total: 5 })];
    expect(agentChipUsage(flow, runs).get(0)).toEqual({ kind: 'none' });
  });

  it('실행 목록을 못 읽었으면(null) 아무것도 붙이지 않는다', () => {
    const flow = [agentChip('Explore', call('a', 'Explore'))];
    expect(agentChipUsage(flow, null).size).toBe(0);
  });

  it('스킬·MCP 칩은 대상이 아니다', () => {
    const skill: FlowItem = { kind: 'tool', name: 'Skill', count: 1, isAgent: true, agentName: 'commit', items: [{ tool_name: 'Skill', tool_detail: 'commit', tool_use_id: 's1', turn_id: 'T1' }] };
    expect(agentChipUsage([skill], [run({ agent_type: 'commit', agent_tool_use_id: 's1', tokens_total: 1 })]).size).toBe(0);
  });
});

describe('운영 모양 회귀 — 2707a413 T32(병렬 Explore 6 중 부모 id 1, guide 1, 사이에 다른 도구)', () => {
  it('turns 응답 items 모양 그대로 칩을 만들면 7칩 모두 숫자다', async () => {
    const { compressFlowWithResponses } = await import('../turn-rows');
    const T = '2707a413-T32';
    const agent = (id: string, type: string, ts: number) =>
      ({ kind: 'tool', request: { id: `r-${id}`, type: 'tool_call', tool_name: 'Agent', tool_detail: type, tool_use_id: id, turn_id: T, timestamp: ts } });
    const bash = (ts: number) => ({ kind: 'tool', request: { id: `b${ts}`, type: 'tool_call', tool_name: 'Bash', tool_detail: 'ls', tool_use_id: `b${ts}`, turn_id: T, timestamp: ts } });
    const turn = {
      turn_id: T,
      items: [agent('e1', 'Explore', 100), agent('g1', 'claude-code-guide', 110), bash(120),
        agent('e2', 'Explore', 200), bash(210), agent('e3', 'Explore', 300), bash(310),
        agent('e4', 'Explore', 400), bash(410), agent('e5', 'Explore', 500), bash(510), agent('e6', 'Explore', 600)],
    };
    const flow = compressFlowWithResponses(turn as never) as FlowItem[];
    const runs: SubagentRun[] = [
      run({ agent_type: 'Explore', agent_tool_use_id: 'e1', turn_id: T, tokens_total: 229812, first_at: 101 }),
      run({ agent_type: 'claude-code-guide', agent_tool_use_id: 'g1', turn_id: T, tokens_total: 454037, first_at: 111 }),
      ...[157056, 152982, 108503, 227506, 287407].map((tokens, i) =>
        run({ agent_type: 'Explore', turn_id: T, tokens_total: tokens, first_at: 201 + i * 100 })),
    ];
    const usage = agentChipUsage(flow, runs);
    const agentIdx = flow.map((f, i) => ((f.items?.[0] as { tool_name?: string } | undefined)?.tool_name === 'Agent' ? i : -1)).filter((i) => i >= 0);
    expect(agentIdx).toHaveLength(7);
    expect(agentIdx.map((i) => usage.get(i))).toEqual(
      [229812, 454037, 157056, 152982, 108503, 227506, 287407].map((tokens) => ({ kind: 'tokens', tokens })),
    );
  });
});
