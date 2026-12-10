/**
 * getUnifiedFlow — 시드 상한(maxSeeds)은 최근 사용 쪽에서 자른다 (버그 H1 과 같은 패턴)
 *
 * 메타 문서 [흐름] 은 그 문서를 쓴 호출을 시드로 최대 32개 모은다. 오름차순으로 앞에서 자르면
 * 32번 넘게 쓴 문서는 가장 오래된 32번만 그려지고 최근 사용이 흐름에서 빠졌다.
 * 상한이 걸리면 가장 최근 maxSeeds 개를 쓴다.
 */

import { describe, test, expect, beforeEach } from 'bun:test';
import { getUnifiedFlow } from '../queries/unified-flow';
import { createMockClient, seedSetA, META_DOC_IDS_A } from './seed-mocks';

const T0 = 1716620100000; // set-a 의 기준 시각(첫 /refactor 사용)
const LATE = T0 + 100_000;

describe('Unified Flow — 시드 상한은 최근 사용부터', () => {
  let client: ReturnType<typeof createMockClient>;

  beforeEach(() => {
    client = createMockClient();
    seedSetA(client);
    // 나중에 한 번 더 쓴 /refactor — 턴 정보가 없는 호출이라 시드가 이것뿐이면 center 단독 결과가 된다.
    client._addNode('ToolCall', {
      tool_use_id: 'tu-refactor-late',
      session_id: 'sess-mock-A-1',
      turn_id: null,
      agent_id: 'main',
      tool_name: 'SlashCommand',
      tool_detail: '/refactor',
      started_at: LATE,
      duration_ms: 100,
    });
    client._addEdge('ToolCall', 'tu-refactor-late', 'MetaDocument', String(META_DOC_IDS_A.refactor), 'USES');
  });

  test('상한 1 이면 가장 최근 사용이 시드가 된다', async () => {
    const result = await getUnifiedFlow(client, { centerKind: 'command', centerName: '/refactor', depth: 3, maxSeeds: 1 });
    const center = result.nodes.find((n) => n.id === 'center');
    expect(result.meta.seedCount).toBe(1);
    expect(center?.data.started_at).toBe(LATE);
  });

  test('상한 안이면 전부 시드 — center 시각은 가장 이른 사용', async () => {
    const result = await getUnifiedFlow(client, { centerKind: 'command', centerName: '/refactor', depth: 3 });
    const center = result.nodes.find((n) => n.id === 'center');
    expect(result.meta.seedCount).toBe(2);
    expect(center?.data.started_at).toBe(T0);
  });
});
