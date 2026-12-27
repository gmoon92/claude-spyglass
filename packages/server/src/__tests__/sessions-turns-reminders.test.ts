/**
 * P3(5.0.1) — GET /api/sessions/:id/turns?reminders=new: 각 턴의 system_reminder 에 '그 턴에 처음 나온 블록'만 싣는다.
 * 큰 세션 응답의 70%(실측 26MB 중 18MB)가 매 요청 반복되는 같은 리마인더였다. 기본 응답(쿼리 없음)은 그대로.
 */
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { SpyglassDatabase, createSession, createRequest, createProxyRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = `/tmp/spyglass-turns-reminders-${SUFFIX}.db`;
let db: SpyglassDatabase;
const NOW = Date.now() - 60_000;
const SID = crypto.randomUUID();
const block = (b: string): string => `<system-reminder>\n${b}\n</system-reminder>\n\n`;
const A = 'Note: the file "a.md" was read.';
const B = '# claudeMd\n규칙 본문';
const C = 'The user sent a new message.';

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: SID, project_name: 'reminders-test', started_at: NOW - 30_000 });
  const reminders = [block(A) + block(B), block(A) + block(B), block(A) + block(B) + block(C)];
  reminders.forEach((raw, i) => {
    const turn = `${SID}-T${i + 1}`;
    createRequest(db.instance, {
      id: `p${i}`, session_id: SID, timestamp: NOW + i * 10_000, type: 'prompt', turn_id: turn,
      tokens_input: 1, tokens_output: 0, tokens_total: 1, preview: `q${i}`,
    });
    createProxyRequest(db.instance, {
      id: `x${i}`, timestamp: NOW + i * 10_000 + 1, method: 'POST', path: '/v1/messages', status_code: 200,
      model: 'claude-opus-5-5', tokens_input: 1, tokens_output: 1, session_id: SID, turn_id: turn, system_reminder: raw,
    } as never);
  });
});
afterAll(() => {
  db.close();
  for (const s of ['', '-wal', '-shm']) { try { require('node:fs').unlinkSync(TEST_DB_PATH + s); } catch { /* 없음 */ } }
});

async function turns(q: string): Promise<Array<{ turn_id: string; system_reminder: string | null }>> {
  const res = await apiRouter(new Request(`http://localhost/api/sessions/${SID}/turns${q}`), db.instance);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: Array<{ turn_id: string; system_reminder: string | null }> };
  return body.data;
}
const byTurn = (rows: Array<{ turn_id: string; system_reminder: string | null }>, n: number): string | null =>
  rows.find((t) => t.turn_id === `${SID}-T${n}`)?.system_reminder ?? null;

describe('/turns ?reminders=new', () => {
  it('기본 응답은 그대로 — 턴마다 원문 전체', async () => {
    const rows = await turns('?payload=0');
    expect(byTurn(rows, 2)).toContain(A);
    expect(byTurn(rows, 3)).toContain(B);
  });
  it('reminders=new 면 처음 나온 턴만 싣고 반복 턴은 null, 새 블록만 남긴다', async () => {
    const rows = await turns('?payload=0&reminders=new');
    expect(byTurn(rows, 1)).toContain(A);
    expect(byTurn(rows, 1)).toContain(B);
    expect(byTurn(rows, 2)).toBeNull();
    expect(byTurn(rows, 3)).toContain(C);
    expect(byTurn(rows, 3)).not.toContain(A);
  });
  it('limit 으로 잘라도 세션 처음부터 본 것을 기준으로 뺀다', async () => {
    const rows = await turns('?payload=0&reminders=new&limit=1');
    expect(rows).toHaveLength(1);
    expect(byTurn(rows, 3)).toContain(C);
    expect(byTurn(rows, 3)).not.toContain(A);
  });
});
