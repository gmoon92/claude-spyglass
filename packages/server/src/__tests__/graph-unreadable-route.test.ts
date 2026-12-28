/**
 * graph-unreadable-route.test.ts — 그래프 DB 를 열지 못할 때 API 가 "빈 결과" 가 아니라 "읽지 못함" 을 알린다(P2, ADR-005 4).
 *
 * 버그(4.16 샌드박스 재현): 클라이언트가 초기화에 실패하면 unified-flow 는 success:true + 빈 노드 + note 만 주고,
 *   /api/graph/status 는 회로 CLOSED·동기화 running 이라 정상처럼 보였다. 화면은 "호출 이력이 아직 없습니다" 라고 말했다.
 * 실패 재현: 데이터 폴더(.spyglass)를 일반 파일로 두어 graph 폴더를 만들 수 없게 한다 — connect() 안에서 동기로 실패한다.
 *   (DB 파일 자리를 폴더로 막는 방식은 Ladybug native 가 같은 오류를 비동기로 한 번 더 던져 "Unhandled error between tests" 로
 *    테스트 실행이 exit 1 이 됐다 — 운영에서는 stdio-mirror 의 unhandledRejection 핸들러가 FATAL 줄로 남기고 계속 돈다.)
 *   /api/graph/status 는 동기화 cursor 파일도 graph 폴더에서 읽으므로, 실패를 만든 뒤 데이터 폴더를 정상 폴더로 돌려 놓고 부른다
 *   (클라이언트 실패 상태는 메모리에 남는다 — 다시 시작 전까지 그대로인 운영과 같다).
 */
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { closeLadybugClient, getSyncCursor, resetCircuitBreaker, resetSyncCursor } from '@spyglass/storage-graph';
import { graphRouter } from '../routes/graph';

const saved = process.env.SPYGLASS_HOME;
let dir = '';
let db: Database;
let warn: ReturnType<typeof spyOn>;

beforeEach(() => {
  closeLadybugClient();
  resetCircuitBreaker();
  dir = mkdtempSync(join(tmpdir(), 'graph-unreadable-'));
  const blocker = join(dir, '.spyglass');
  writeFileSync(blocker, 'not a directory');
  process.env.SPYGLASS_HOME = blocker;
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
    process.env.SPYGLASS_HOME = mkdtempSync(join(dir, 'home-'));
    const body = await get('/api/graph/status');
    expect(body.data.client).toMatchObject({ state: 'failed' });
    expect(String((body.data.client as { error: string }).error)).toMatch(/ENOTDIR|not a directory/i);
    expect(body.data.circuit).toBeDefined();
  });

  it('status: 옮겨 두고 다시 만드는 중이면 진행률을 싣고, 아니면 null 이다', async () => {
    process.env.SPYGLASS_HOME = mkdtempSync(join(dir, 'home-'));
    resetSyncCursor();
    try {
      expect((await get('/api/graph/status')).data.sync).toMatchObject({ rebuild: null });
      const cursor = getSyncCursor();
      cursor.startRebuild('unreadable-1');
      cursor.setRebuildRange({ from: 100, target: 300 });
      cursor.advance(150);
      expect((await get('/api/graph/status')).data.sync).toMatchObject({ rebuild: { percent: 25, movedTo: 'unreadable-1' } });
    } finally {
      resetSyncCursor();
    }
  });

  it('잘못된 요청(center 없음)은 읽지 못함이 아니다 — unavailable 을 붙이지 않는다', async () => {
    const body = await get('/api/graph/unified-flow');
    expect(body.data.unavailable).toBeUndefined();
  });
});
