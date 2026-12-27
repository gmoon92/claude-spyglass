/**
 * hit-rate/events — 규칙 기반 놓침 판정에 쓰는 사건 읽기 (HR2, ADR-009 3)
 *
 * - 프롬프트: 턴마다 원문(훅 payload 의 prompt, 없으면 preview)과 저장된 출처(DF3 컬럼이 있을 때만).
 * - Skill 호출: 이름(tool_detail). pre_tool 행은 활성 필터로 뺀다.
 * - Bash: 앞 80자(tool_detail)와 잘림 여부. 원문·cwd 는 필요한 행만 payload 를 풀어 따로 읽는다.
 * - 기간·프로젝트로 좁힌다. turn_id 없는 행은 묶음에 넣을 수 없어 뺀다.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'bun:test';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase, createSession, createRequest, listHitRateEvents, loadBashCommands, listRuleRoots, listMetaDocNames } from '../index';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰지 않는다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-hit-rate-events-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');
const LONG = `cd /hub/workspace/some/deep/path && bun test ./packages/server && git add -A && git commit -m "x"`;

describe('listHitRateEvents', () => {
  let db: SpyglassDatabase;
  const now = 1_800_000_000_000;
  let seq = 0;
  const req = (p: Record<string, unknown>): void => {
    seq += 1;
    createRequest(db.instance, { id: `r${seq}`, timestamp: now + seq, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
  };
  const hook = (extra: Record<string, unknown>): string => JSON.stringify({ session_id: 's1', cwd: '/hub', ...extra });

  beforeEach(() => {
    seq = 0;
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    createSession(db.instance, { id: 's1', project_name: 'hub', started_at: now - 1000 });
    createSession(db.instance, { id: 's2', project_name: 'other', started_at: now - 1000 });
    req({ session_id: 's1', turn_id: 'T1', type: 'prompt', payload: hook({ prompt: '/commit 해 줘' }), preview: '/commit 해 줘' });
    req({ session_id: 's1', turn_id: 'T1', type: 'tool_call', tool_name: 'Skill', tool_detail: 'commit', event_type: 'tool' });
    req({ session_id: 's1', turn_id: 'T1', type: 'tool_call', tool_name: 'Skill', tool_detail: 'commit', event_type: 'pre_tool' });
    req({ session_id: 's1', turn_id: 'T1', type: 'tool_call', tool_name: 'Bash', tool_detail: LONG.slice(0, 80), event_type: 'tool',
      payload: hook({ tool_name: 'Bash', tool_input: { command: LONG }, cwd: '/hub/workspace' }) });
    req({ session_id: 's1', turn_id: 'T1', type: 'tool_call', tool_name: 'Bash', tool_detail: 'git status', event_type: 'tool',
      payload: hook({ tool_name: 'Bash', tool_input: { command: 'git status' } }) });
    req({ session_id: 's1', turn_id: null, type: 'tool_call', tool_name: 'Bash', tool_detail: 'git push', event_type: 'tool' });
    // preview 만 남은(payload 만료) 프롬프트.
    req({ session_id: 's1', turn_id: 'T2', type: 'prompt', preview: '<task-notification>x' });
    req({ session_id: 's2', turn_id: 'U1', type: 'prompt', payload: JSON.stringify({ prompt: '다른 프로젝트' }) });
  });
  afterEach(() => {
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch { /* 없으면 무시 */ } }
  });

  it('프롬프트 원문(payload → preview 순)과 턴을 준다', () => {
    const ev = listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000 });
    expect(ev.prompts.map((p) => [p.session_id, p.turn_id, p.text])).toEqual([
      ['s1', 'T1', '/commit 해 줘'],
      ['s1', 'T2', '<task-notification>x'],
      ['s2', 'U1', '다른 프로젝트'],
    ]);
    expect(ev.prompts[0].stored_origin).toBeNull(); // 미분류(배경 채우기 전)
  });

  it('저장된 턴 출처(DF3)와 직접 호출 이름을 함께 준다', () => {
    db.instance.query("UPDATE requests SET prompt_origin = 'auto' WHERE turn_id = 'T2' AND type = 'prompt'").run();
    db.instance.query("UPDATE requests SET slash_command = 'commit' WHERE turn_id = 'T1' AND type = 'prompt'").run();
    const ev = listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000 });
    expect(ev.prompts.map((p) => [p.turn_id, p.stored_origin, p.slash_command])).toEqual([
      ['T1', null, 'commit'],
      ['T2', 'auto', null],
      ['U1', null, null],
    ]);
  });

  it('출처가 저장된 프롬프트는 payload 를 풀지 않는다 — 미분류 행만 풀고 그 수를 준다(콜드 응답 시간)', () => {
    const before = listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000 });
    expect(before.decoded_prompts).toBe(3); // 전부 미분류(NULL)
    db.instance.query("UPDATE requests SET prompt_origin = 'human' WHERE turn_id IN ('T1', 'U1') AND type = 'prompt'").run();
    const after = listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000 });
    expect(after.decoded_prompts).toBe(1); // T2 만
    expect(after.prompts.map((p) => [p.turn_id, p.stored_origin, p.text])).toEqual([
      ['T1', 'human', null],
      ['T2', null, '<task-notification>x'],
      ['U1', 'human', null],
    ]);
  });

  it('Skill 호출은 활성 행만, Bash 는 앞 80자와 잘림 여부, turn_id 없는 행은 뺀다', () => {
    const ev = listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000 });
    // timestamp: 지침 적용 중 판정(앞서 부른 뒤 압축이 있었나)에 쓴다.
    expect(ev.skills).toEqual([{ session_id: 's1', turn_id: 'T1', name: 'commit', timestamp: expect.any(Number) }]);
    expect(ev.bash.map((b) => [b.detail, b.truncated])).toEqual([[LONG.slice(0, 80), true], ['git status', false]]);
  });

  it('기간·프로젝트로 좁힌다', () => {
    expect(listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000, project: 'other' }).prompts.map((p) => p.turn_id)).toEqual(['U1']);
    expect(listHitRateEvents(db.instance, { fromTs: now + 2, toTs: now + 1000 }).prompts.map((p) => p.turn_id)).toEqual(['T2', 'U1']);
  });

  it('Bash 원문·cwd 는 고른 행만 풀어 준다(없으면 null)', () => {
    const ev = listHitRateEvents(db.instance, { fromTs: now, toTs: now + 1000 });
    const map = loadBashCommands(db.instance, [ev.bash[0].id, 'missing']);
    expect(map.get(ev.bash[0].id)).toEqual({ command: LONG, cwd: '/hub/workspace' });
    expect(map.has('missing')).toBe(false);
  });
});

describe('listRuleRoots·listMetaDocNames — 규칙 파일을 찾을 뿌리와 카탈로그 이름', () => {
  it('프로젝트·사용자 문서 뿌리만, 지운 행은 뺀다', () => {
    const db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    const ins = db.instance.query('INSERT INTO meta_documents (type, name, source, source_root, deleted_at) VALUES (?, ?, ?, ?, ?)');
    ins.run('skill', 'commit', 'projectSettings', '/hub', null);
    ins.run('agent', 'backend', 'projectSettings', '/hub', null);
    ins.run('skill', 'old', 'projectSettings', '/gone', 123);
    ins.run('skill', 'mine', 'userSettings', '/home/me/.claude', null);
    ins.run('skill', 'p:x', 'plugin', null, null);
    expect(listRuleRoots(db.instance)).toEqual([
      { source: 'projectSettings', root: '/hub' },
      { source: 'userSettings', root: '/home/me/.claude' },
    ]);
    expect([...listMetaDocNames(db.instance)].sort()).toEqual(['backend', 'commit', 'mine', 'p:x']);
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch { /* 없으면 무시 */ } }
  });
});

afterAll(() => {
  rmSync(TEST_DIR, { recursive: true, force: true });
});
