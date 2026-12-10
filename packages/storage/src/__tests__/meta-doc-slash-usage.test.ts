/**
 * 메타 문서 사용 집계 — `/이름` 직접 호출(command 로 잡힘)을 같은 이름의 스킬 문서에도 맞춘다(DF4, ADR-008 결정 4, M1).
 *
 * 스킬은 `/commit` 처럼 직접 부를 수 있다. 훅은 이 호출을 slash_command(type 'command')로 남기는데, 예전 집계는
 * type 까지 같아야 문서에 붙여 스킬 문서의 호출 수에 빠지고 "카탈로그에 없는 command" 행으로 따로 떴다.
 * 규칙: 같은 이름의 command 문서가 있으면 그쪽, 없고 skill 문서가 있으면 skill 쪽으로 센다(한 곳에만 — 두 번 세지 않는다).
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { listMetaDocsWithUsage, upsertMetaDocument } from '../queries/meta-document';

const T0 = Date.UTC(2026, 11, 10, 3);
let dir: string;
let db: Database;

function doc(type: 'skill' | 'command', name: string): void {
  upsertMetaDocument(db, {
    type, name, source: 'projectSettings', source_root: '/repo', file_path: `/repo/${type}/${name}.md`,
    description: null, user_invocable: true, frontmatter_json: null, seen_at: T0,
  });
}
let seq = 0;
function slash(name: string): void {
  createRequest(db, { id: `p${++seq}`, session_id: 's', timestamp: T0 + seq, type: 'prompt', event_type: 'prompt', slash_command: name, tokens_input: 10 });
}
function skillCall(name: string): void {
  createRequest(db, { id: `t${++seq}`, session_id: 's', timestamp: T0 + seq, type: 'tool_call', event_type: 'tool', tool_name: 'Skill', tool_detail: name, tokens_input: 5 });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-meta-slash-'));
  db = new Database(join(dir, 'spyglass.db'));
  runMigrations(db);
  createSession(db, { id: 's', project_name: 'p', started_at: T0 });
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const rowsNamed = (name: string) => listMetaDocsWithUsage(db, {}).filter((r) => r.name === name);

describe('listMetaDocsWithUsage — 직접 호출을 이름으로 맞춘다', () => {
  it('스킬 문서: Skill 도구 호출 + /이름 직접 호출을 한 행에 합친다', () => {
    doc('skill', 'commit');
    skillCall('commit');
    slash('commit');
    slash('commit');
    const rows = rowsNamed('commit');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'skill', invocations: 3, total_tokens: 25 });
  });

  it('명령 문서는 그대로 명령에 붙는다', () => {
    doc('command', 'review');
    slash('review');
    expect(rowsNamed('review')).toEqual([expect.objectContaining({ type: 'command', invocations: 1 })]);
  });

  it('같은 이름의 명령·스킬 문서가 둘 다 있으면 명령 쪽에만 센다(두 번 세지 않는다)', () => {
    doc('command', 'dual');
    doc('skill', 'dual');
    slash('dual');
    const rows = rowsNamed('dual');
    expect(rows.find((r) => r.type === 'command')?.invocations).toBe(1);
    expect(rows.find((r) => r.type === 'skill')?.invocations).toBe(0);
  });

  it('카탈로그에 없는 이름은 예전처럼 command 고아 행', () => {
    slash('ghost');
    expect(rowsNamed('ghost')).toEqual([expect.objectContaining({ id: null, type: 'command', invocations: 1 })]);
  });
});
