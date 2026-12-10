/**
 * 세션 응답의 고정 별칭 번호 (4.17 E5) — alias_no(세션)·project_alias_no(프로젝트, 합쳐진 이름은 대표 이름 번호).
 * 웹 가리기(lib/privacy-alias.ts)·메뉴 막대(tray-state.js)가 이 값으로 "세션 n"·"프로젝트 n" 을 만든다.
 * 번호를 매기는 규칙은 storage alias-numbers.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createSession, upsertProjectAlias } from '@spyglass/storage';
import { apiRouter } from '../api';

const TEST_DB_PATH = join(tmpdir(), `spyglass-alias-route-${Date.now()}-${process.pid}.db`);
let db: SpyglassDatabase;
const NOW = Date.now();

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  const d = db.instance;
  createSession(d, { id: 's-old', project_name: 'alpha', started_at: NOW - 60_000 });
  createSession(d, { id: 's-new', project_name: 'alpha-old', started_at: NOW - 30_000 });
  upsertProjectAlias(d, { alias: 'alpha-old', project_name: 'alpha' });
  const req = d.query('INSERT INTO requests (id, session_id, timestamp, type) VALUES (?, ?, ?, ?)');
  req.run('r1', 's-old', NOW - 50_000, 'prompt');
  req.run('r2', 's-new', NOW - 20_000, 'prompt');
});
afterAll(() => {
  try { db.close(); } catch {}
  for (const ext of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + ext); } catch {} }
});

async function data(path: string) {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  return (await res.json() as { data: unknown }).data;
}
type Row = { id: string; alias_no: number; project_alias_no: number | null };
const pick = (rows: Row[]) => Object.fromEntries(rows.map((r) => [r.id, [r.alias_no, r.project_alias_no]]));

describe('세션 응답 — alias_no·project_alias_no', () => {
  it('GET /api/sessions', async () => {
    expect(pick(await data('/api/sessions') as Row[])).toEqual({ 's-old': [1, 1], 's-new': [2, 1] });
  });

  it('GET /api/sessions/active — 메뉴 막대가 읽는 응답', async () => {
    expect(pick(await data('/api/sessions/active') as Row[])).toEqual({ 's-old': [1, 1], 's-new': [2, 1] });
  });

  it('GET /api/projects/:name/sessions', async () => {
    expect(pick(await data('/api/projects/alpha/sessions') as Row[])).toMatchObject({ 's-old': [1, 1] });
  });

  it('GET /api/sessions/:id', async () => {
    const d = await data('/api/sessions/s-new') as Row;
    expect([d.alias_no, d.project_alias_no]).toEqual([2, 1]);
  });
});
