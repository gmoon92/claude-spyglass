/**
 * tool-command.test.ts — Bash 원문 명령 컬럼(Migration 082, 5.0.1 docs-health 콜드 근본 해결).
 *
 * 배경: requests.tool_detail 은 Bash 명령을 앞 80자로 자른다(server hook/tool-detail.ts). 규칙 기반 놓침(HR2)은
 *   잘린 행마다 request_payloads 를 따로 읽어 원문을 풀었고, 30일이면 1만 행을 넘어 콜드 계산의 대부분이었다.
 *   원문을 requests.tool_command 에 같이 남기면(미리보기와 같은 codec — 암호화 켜면 암호화) 사건 조회 한 번에 읽는다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase, createSession, createRequest, decodeText, listHitRateEvents, TOOL_COMMAND_MAX } from '../index';

const TEST_DB_PATH = join(mkdtempSync(join(tmpdir(), 'spyglass-tool-command-')), 'test.db');
const LONG = `cd /hub/workspace/some/deep/path && bun test ./packages/server && git add -A && git commit -m "x"`;
const now = 1_800_000_000_000;
let db: SpyglassDatabase;
let seq = 0;

const bash = (command: string, extra: Record<string, unknown> = {}): string => {
  seq += 1;
  const id = `b${seq}`;
  createRequest(db.instance, {
    id, session_id: 's1', turn_id: 'T1', timestamp: now + seq, type: 'tool_call', tool_name: 'Bash', event_type: 'tool',
    tool_detail: command.slice(0, 80), tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
    payload: JSON.stringify({ session_id: 's1', cwd: '/hub', tool_name: 'Bash', tool_input: { command } }), ...extra,
  } as never);
  return id;
};
const stored = (id: string): string | null => {
  const r = db.instance.query('SELECT tool_command, tool_command_algo FROM requests WHERE id = ?').get(id) as { tool_command: string | null; tool_command_algo: string | null };
  return r.tool_command == null ? null : decodeText(r.tool_command, r.tool_command_algo, null);
};

beforeEach(() => {
  seq = 0;
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: now - 1000 });
});
afterEach(() => {
  closeDatabase();
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch { /* 없으면 무시 */ } }
});

describe('requests.tool_command — 쓰기', () => {
  it('Bash 행은 payload 의 tool_input.command 원문을 같이 남긴다(80자로 자르지 않음)', () => {
    expect(stored(bash(LONG))).toBe(LONG);
  });

  it('상한(4,096자)을 넘으면 앞부분만', () => {
    const huge = `echo ${'x'.repeat(TOOL_COMMAND_MAX + 100)}`;
    expect(stored(bash(huge))).toBe(huge.slice(0, TOOL_COMMAND_MAX));
  });

  it('Bash 가 아닌 도구·명령이 없는 payload 는 NULL', () => {
    createRequest(db.instance, {
      id: 'skill', session_id: 's1', turn_id: 'T1', timestamp: now, type: 'tool_call', tool_name: 'Skill', tool_detail: 'commit',
      tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, payload: JSON.stringify({ tool_input: { command: 'x' } }),
    } as never);
    expect(stored('skill')).toBeNull();
    expect(stored(bash('ignored', { payload: JSON.stringify({ tool_input: {} }) }))).toBeNull();
  });
});

describe('listHitRateEvents — Bash 원문을 payload 없이 준다', () => {
  it('payload 행이 없어도 tool_command 로 원문 명령을 준다', () => {
    const id = bash(LONG);
    db.instance.query('DELETE FROM request_payloads WHERE request_id = ?').run(id);
    const ev = listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000 });
    expect(ev.bash.find((b) => b.id === id)?.command).toBe(LONG);
  });
});
