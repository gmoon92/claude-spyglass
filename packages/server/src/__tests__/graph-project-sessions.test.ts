/**
 * resolveProjectSessionIds — 흐름 그래프 프로젝트 필터(ux-clarity 점검 M-10)
 *
 * 흐름 그래프는 project 를 받고도 무시해 카탈로그 숫자와 어긋났다. 그래프 Session 노드에는 개명 전 이름
 * (프로젝트 별칭)이 없어, 프로젝트 → 세션 ID 를 SQLite 에서 풀어 그래프 쿼리에 넘긴다.
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createSession, upsertProjectAlias } from '@spyglass/storage';
import { resolveProjectSessionIds } from '../routes/graph';

const TEST_DB_PATH = join(tmpdir(), `spyglass-graph-project-${Date.now()}-${process.pid}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const d = db.instance;
  createSession(d, { id: 's-new', project_name: 'new-name', started_at: 1 });
  createSession(d, { id: 's-old', project_name: 'old-name', started_at: 2 });
  createSession(d, { id: 's-other', project_name: 'other', started_at: 3 });
  upsertProjectAlias(d, { alias: 'old-name', project_name: 'new-name' });
});
afterAll(() => {
  try { db.close(); } catch { /* ignore */ }
  for (const ext of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + ext); } catch { /* ignore */ } }
});

describe('resolveProjectSessionIds', () => {
  it('프로젝트(별칭 포함)의 세션만 돌려준다', () => {
    expect(resolveProjectSessionIds(db.instance, 'new-name')?.sort()).toEqual(['s-new', 's-old']);
  });
  it('전체 보기·미지정이면 null(거르지 않음)', () => {
    expect(resolveProjectSessionIds(db.instance, null)).toBeNull();
    expect(resolveProjectSessionIds(db.instance, '__global__')).toBeNull();
  });
  it('세션이 없는 프로젝트는 빈 목록(전체로 넓히지 않는다)', () => {
    expect(resolveProjectSessionIds(db.instance, 'nothing')).toEqual([]);
  });
});
