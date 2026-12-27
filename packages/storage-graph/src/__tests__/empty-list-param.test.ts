/**
 * empty-list-param.test.ts — 빈 목록이 그래프 DB 까지 가지 않는다.
 *
 * 왜: Ladybug 0.16 은 `x IN $list` 의 목록이 비면 네이티브에서 죽는다. 세션이 없는 프로젝트로 흐름 그래프를 한 번
 *   열기만 해도 서버 프로세스가 꺼졌다. 이 파일은 실제 Ladybug 로 돌린다 — 막지 못하면 테스트 프로세스가 죽어 실패한다.
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeLadybugClient, getLadybugClient, type LadybugClient } from '../client';
import { getUnifiedFlow } from '../queries/unified-flow';
import { getCircuitBreaker, resetCircuitBreaker } from '../runtime/circuit-breaker';

const saved = process.env.SPYGLASS_HOME;
let client: LadybugClient;

beforeAll(async () => {
  process.env.SPYGLASS_HOME = mkdtempSync(join(tmpdir(), 'graph-empty-list-'));
  resetCircuitBreaker();
  client = await getLadybugClient();
  await client.query(
    `CREATE (:MetaDocument {id: 'skill::commit', kind: 'skill', name: 'commit'})<-[:USES]-(:ToolCall {tool_use_id: 't1', session_id: 's1', turn_id: 'u1', started_at: 1})`,
  );
});
afterAll(() => {
  closeLadybugClient();
  resetCircuitBreaker();
  if (saved === undefined) delete process.env.SPYGLASS_HOME;
  else process.env.SPYGLASS_HOME = saved;
});

describe('빈 목록 파라미터', () => {
  const center = { centerKind: 'skill', centerName: 'commit', depth: 3 } as const;

  it('세션이 없는 프로젝트의 흐름은 빈 응답이다', async () => {
    const flow = await getUnifiedFlow(client, { ...center, projectSessionIds: [] });
    expect(flow.nodes).toEqual([]);
    expect(flow.meta.seedCount).toBe(0);
  });

  it('세션이 있는 프로젝트와 전체 보기는 그대로 센다', async () => {
    expect((await getUnifiedFlow(client, { ...center, projectSessionIds: ['s1'] })).meta.seedCount).toBe(1);
    expect((await getUnifiedFlow(client, { ...center, projectSessionIds: null })).meta.seedCount).toBe(1);
  });

  it('query 는 빈 목록을 실행하지 않고 던지며 회로는 닫힌 채다', async () => {
    const query = client.query('MATCH (t:ToolCall) WHERE t.session_id IN $ids RETURN t.tool_use_id AS id', { ids: [] });
    await expect(query).rejects.toThrow('empty list parameter: ids');
    expect(getCircuitBreaker().getState()).toBe('CLOSED');
  });
});
