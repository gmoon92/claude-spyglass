/**
 * 관계 그래프 이웃 카드의 `n 턴 · p%` — 100% 를 넘던 문제(검증 팀: 중심 commit 25턴, 이웃 '29 턴 116%').
 *
 * 원인: 이웃 카드 분자(routes/graph.ts fetchCohortTurnCounts)가 그 문서가 쓰인 턴을 기간 전체에서 셌다 — 중심과 같은
 *   턴인지 보지 않았다. 분모는 중심 턴 수라, 이웃을 더 자주 쓰면 100% 를 넘었다. MCP 묶음 카드는 멤버 턴 수를 더해
 *   같은 턴을 두 번 셌다.
 * 고친 뒤(개발 대장 승인): 분자 = 중심 문서와 **같은 턴에 함께 쓰인** 턴 수(동시 등장), 비율 = 그 수 / 중심 턴 수(0~100%).
 *   묶음 카드 = 묶음 안 아무 도구나 함께 쓰인 고유 턴 수. 라벨 모양·응답 필드는 그대로.
 *
 * 진짜 그래프 DB(Ladybug)를 임시 SPYGLASS_HOME 에 열어 Cypher 까지 확인한다. 흐름 골격(raw)은 손으로 만든다 —
 * 카드 숫자는 골격과 무관하게 enrich 가 그래프에서 다시 센다.
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeLadybugClient, getLadybugClient, type LadybugClient, type UnifiedFlowResult } from '@spyglass/storage-graph';
import { enrichUnifiedFlow } from '../routes/graph';

const savedHome = process.env.SPYGLASS_HOME;
let dir: string;
let client: LadybugClient;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'graph-cohort-pct-'));
  process.env.SPYGLASS_HOME = dir;
  client = await getLadybugClient();
  const doc = (kind: string, name: string) =>
    client.query(`CREATE (:MetaDocument {id: '${kind}::${name}', kind: '${kind}', name: '${name}', source: 'x', source_root: '/'})`);
  await doc('skill', 'commit');
  await doc('skill', 'review');
  await doc('mcp', 'mcp__srv__a');
  await doc('mcp', 'mcp__srv__b');
  let n = 0;
  const use = async (kind: string, name: string, turn: string) => {
    const id = `tc${++n}`;
    await client.query(`CREATE (:ToolCall {tool_use_id: '${id}', turn_id: '${turn}', session_id: 's', started_at: ${1000 + n}})`);
    await client.query(`MATCH (t:ToolCall {tool_use_id: '${id}'}), (m:MetaDocument {id: '${kind}::${name}'}) CREATE (t)-[:USES]->(m)`);
  };
  // 중심 commit: T1·T2 (2턴)
  await use('skill', 'commit', 'T1');
  await use('skill', 'commit', 'T2');
  // 이웃 review: T1(중심과 같은 턴) + T3·T4·T5(중심 없는 턴)
  for (const t of ['T1', 'T3', 'T4', 'T5']) await use('skill', 'review', t);
  // MCP 두 도구가 같은 턴 T1 에 — 묶음은 1턴
  await use('mcp', 'mcp__srv__a', 'T1');
  await use('mcp', 'mcp__srv__b', 'T1');
  await use('mcp', 'mcp__srv__b', 'T9'); // 중심 없는 턴
});

afterAll(() => {
  closeLadybugClient();
  if (savedHome === undefined) delete process.env.SPYGLASS_HOME;
  else process.env.SPYGLASS_HOME = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

function node(id: string, kind: string, name: string, column: number, depth: number, type = kind) {
  return {
    id, type,
    data: { kind, name, started_at: 1, depth, layer: column, column, layerTone: 0 },
    _hydrated: true,
  };
}

function rawFlow(): UnifiedFlowResult {
  return {
    nodes: [
      node('c', 'skill', 'commit', 0, 0, 'center'),
      node('r1', 'skill', 'review', 1, 1),
      node('m1', 'mcp', 'mcp__srv__a', 1, 1),
      node('m2', 'mcp', 'mcp__srv__b', 1, 1),
    ],
    edges: [],
    columns: [
      { depth: 0, tag: 'center', nodeIds: ['c'] },
      { depth: 1, tag: 'descendant', nodeIds: ['r1', 'm1', 'm2'] },
    ],
    meta: {},
  } as unknown as UnifiedFlowResult;
}

describe('관계 그래프 카드 — 동시 등장 턴 / 중심 턴', () => {
  it('이웃 카드: 중심과 같은 턴만 센다 — 1턴 · 50% (예전 4턴 · 200%)', async () => {
    const out = await enrichUnifiedFlow(rawFlow(), client, 'skill', 'commit', undefined, undefined);
    const center = out.nodes.find((n) => n.id === 'center');
    expect(center?.data.count).toBe(2);
    const review = out.nodes.find((n) => n.data.name === 'review');
    expect(review?.data.count).toBe(1);
    expect(review?.data.pct).toBe(0.5);
  });

  it('MCP 묶음 카드: 같은 턴의 두 도구는 1턴 — 50%, 멤버 줄도 동시 등장 기준', async () => {
    const out = await enrichUnifiedFlow(rawFlow(), client, 'skill', 'commit', undefined, undefined);
    const group = out.nodes.find((n) => n.data.kind === 'mcp' && n.data.name === 'srv');
    expect(group?.data.count).toBe(1);
    expect(group?.data.pct).toBe(0.5);
    expect(group?.data.subRows?.map((r) => [r.toolName, r.count, r.pct])).toEqual([['a', 1, 50], ['b', 1, 50]]);
  });

  it('어떤 카드도 100% 를 넘지 않는다', async () => {
    const out = await enrichUnifiedFlow(rawFlow(), client, 'skill', 'commit', undefined, undefined);
    for (const n of out.nodes) expect(n.data.pct ?? 0).toBeLessThanOrEqual(1);
  });
});
