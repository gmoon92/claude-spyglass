/**
 * graph-unreadable-route.test.ts — 그래프 DB 를 열지 못할 때 API 가 "빈 결과" 가 아니라 "읽지 못함" 을 알린다(P2, ADR-005 4).
 *
 * 버그(4.16 샌드박스 재현): 클라이언트가 초기화에 실패하면 unified-flow 는 success:true + 빈 노드 + note 만 주고,
 *   /api/graph/status 는 회로 CLOSED·동기화 running 이라 정상처럼 보였다. 화면은 "호출 이력이 아직 없습니다" 라고 말했다.
 * 실패 재현: graph 폴더는 있고 DB 파일 자리를 폴더로 막아 Ladybug 가 열지 못하게 한다(실제 native 오류 경로).
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { closeLadybugClient, getGraphDbPath, resetCircuitBreaker } from '@spyglass/storage-graph';
import { graphRouter } from '../routes/graph';

const saved = process.env.SPYGLASS_HOME;
let dir = '';
let db: Database;
let warn: ReturnType<typeof spyOn>;

beforeEach(() => {
  closeLadybugClient();
  resetCircuitBreaker();
  dir = mkdtempSync(join(tmpdir(), 'graph-unreadable-'));
  process.env.SPYGLASS_HOME = join(dir, '.spyglass');
  mkdirSync(join(getGraphDbPath(), 'blocked'), { recursive: true });
  db = new Database(':memory:');
  runMigrations(db);
  warn = spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  closeLadybugClient();
  resetCircuitBreaker();
  db.close();
  if (saved === undefined) delete process.env.SPYGLASS_HOME;
  else process.env.SPYGLASS_HOME = saved;
  rmSync(dir, { recursive: true, force: true });
});

async function get(path: string): Promise<{ success: boolean; data: Record<string, unknown> }> {
  const res = await graphRouter(new Request(`http://localhost${path}`), db);
  if (!res) throw new Error(`graphRouter 가 ${path} 를 처리하지 않았다`);
  return (await res.json()) as { success: boolean; data: Record<string, unknown> };
}

describe('그래프를 읽지 못함', () => {
  it('unified-flow: 빈 노드 + unavailable:true (note 유지) — 화면이 "호출 이력 없음" 과 구분한다', async () => {
    const body = await get('/api/graph/unified-flow?center_kind=skill&center_name=commit&depth=3');
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({ nodes: [], edges: [], unavailable: true });
    expect(String(body.data.note)).toContain('graph DB unavailable');
  });

  it('status: client.state failed + 사유 — 회로·동기화만 보면 정상처럼 보였다', async () => {
    await get('/api/graph/unified-flow?center_kind=skill&center_name=commit');
    const body = await get('/api/graph/status');
    expect(body.data.client).toMatchObject({ state: 'failed' });
    expect(String((body.data.client as { error: string }).error).length).toBeGreaterThan(0);
    expect(body.data.circuit).toBeDefined();
  });

  it('잘못된 요청(center 없음)은 읽지 못함이 아니다 — unavailable 을 붙이지 않는다', async () => {
    const body = await get('/api/graph/unified-flow');
    expect(body.data.unavailable).toBeUndefined();
  });
});
