/**
 * bash-command-backfill.test.ts — 082 이전 Bash 행의 원문 명령 채우기(멱등, 서버 시작 뒤 배경).
 *
 * 082 이전 행은 tool_command 가 NULL 이다. 원문은 request_payloads(훅 payload)에 있어 TS 로 풀어 채운다.
 * 원문을 못 구하면(payload 만료·손상) '' 로 표시해 다시 고르지 않는다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, decodeText } from '@spyglass/storage';
import { backfillBashToolCommands } from '../hook/bash-command-backfill';

const TMP = mkdtempSync(join(tmpdir(), 'spyglass-bash-backfill-'));
const LONG = 'cd /hub/workspace/some/deep/path && bun test ./packages/server && git add -A && git commit -m "x"';
let db: SpyglassDatabase;

function bash(id: string, command: string): void {
  createRequest(db.instance, {
    id, session_id: 's1', turn_id: 'T1', timestamp: Date.now(), type: 'tool_call', tool_name: 'Bash', event_type: 'tool',
    tool_detail: command.slice(0, 80), tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
    payload: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }),
  } as never);
}
const stored = (id: string): string | null => {
  const r = db.instance.query('SELECT tool_command, tool_command_algo FROM requests WHERE id = ?').get(id) as { tool_command: string | null; tool_command_algo: string | null };
  return r.tool_command == null ? null : r.tool_command === '' ? '' : decodeText(r.tool_command, r.tool_command_algo, null);
};

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: Date.now() - 1000 });
  bash('old', LONG);
  bash('gone', 'git push origin main');
  // 082 이전 상태로 — 원문 컬럼이 비어 있다. 'gone' 은 payload 도 만료됐다.
  db.instance.run("UPDATE requests SET tool_command = NULL, tool_command_algo = NULL WHERE id IN ('old', 'gone')");
  db.instance.run("DELETE FROM request_payloads WHERE request_id = 'gone'");
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('backfillBashToolCommands', () => {
  it('payload 에서 원문을 풀어 채우고, 못 구한 행은 빈 표지로 남긴다', () => {
    const r = backfillBashToolCommands(db.instance, { key: null, batchSize: 1 });
    expect(r).toMatchObject({ updated: 2, missing: 1, done: true });
    expect(stored('old')).toBe(LONG);
    expect(stored('gone')).toBe('');
  });

  it('다시 돌려도 바뀌는 행이 없다(멱등)', () => {
    expect(backfillBashToolCommands(db.instance, { key: null })).toMatchObject({ updated: 0, done: true });
  });
});
