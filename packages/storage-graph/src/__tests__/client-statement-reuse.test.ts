/**
 * client-statement-reuse.test.ts — 같은 Cypher 는 준비 문장을 다시 쓴다.
 *
 * 왜: Ladybug 준비 문장은 닫을 수 없고 하나에 약 9KB 가 연결이 끝날 때까지 남는다. 동기화가 한 행에 여러 번 새로 준비해
 *   CHECKPOINT 를 해도 메모리가 계속 늘었다. 다만 쓰는 중인 문장을 겹친 호출이 같이 쓰면 값이 섞일 수 있다.
 */
import { describe, expect, it } from 'bun:test';
import { LadybugClient } from '../client';

const Q = 'MATCH (s:Session {id: $id}) RETURN s';

/** 네이티브 연결 흉내 — 준비한 횟수와, 어느 문장을 어떤 값으로 실행했는지 남긴다. */
function clientWithFakeNative() {
  const prepared: string[] = [];
  const executed: Array<[stmt: number, id: unknown]> = [];
  const conn = {
    query: async () => [],
    prepare: async (cypher: string) => prepared.push(cypher),
    execute: async (stmt: number, params: Record<string, unknown>) => {
      executed.push([stmt, params.id]);
      await Bun.sleep(1);
      if (params.id === 'bad') throw new Error('bad value');
      return [];
    },
  };
  const client = new LadybugClient();
  Object.assign(client, { connHandle: conn, dbHandle: {}, state: 'ready' });
  return { client, prepared, executed };
}

describe('준비 문장 재사용', () => {
  it('차례로 부르면 한 번만 준비한다', async () => {
    const { client, prepared, executed } = clientWithFakeNative();
    for (const id of ['a', 'b', 'c']) await client.query(Q, { id });
    expect(prepared).toEqual([Q]);
    expect(executed).toEqual([[1, 'a'], [1, 'b'], [1, 'c']]);
  });

  it('겹쳐 부르면 쓰는 중인 문장을 나눠 쓰지 않는다', async () => {
    const { client, executed } = clientWithFakeNative();
    await client.query(Q, { id: 'first' });
    await Promise.all([client.query(Q, { id: 'a' }), client.query(Q, { id: 'b' })]);
    const [, a, b] = executed;
    expect(a![0]).not.toBe(b![0]);
  });

  it('실패한 문장은 다시 쓰지 않는다', async () => {
    const { client, prepared } = clientWithFakeNative();
    await client.query(Q, { id: 'bad' }).catch(() => {});
    await client.query(Q, { id: 'a' });
    expect(prepared).toHaveLength(2);
  });
});
