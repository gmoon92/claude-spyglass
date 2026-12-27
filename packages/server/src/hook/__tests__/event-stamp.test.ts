/**
 * 훅 발생 시각·식별자 — 서버가 밀려 늦게 처리한 이벤트도 난 시각으로 저장하고, 같은 이벤트는 한 번만 저장한다.
 *
 *  - 헤더가 없으면(옛 훅) 전과 같다: 받은 시각, 새 id.
 *  - 시계가 어긋난 값(미래, 하루 넘은 과거)·숫자가 아닌 값이면 받은 시각.
 *  - 같은 식별자가 두 번 오면 /collect·/events 모두 한 번만 저장하고, 뒤따르는 처리(응답 저장·실패 집계)도 한 번이다.
 *  - 거의 동시에 난 프롬프트와 확장은 발생 시각이 처리 순서와 뒤집혀도 이어진다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createSession, upsertMetaDocument } from '@spyglass/storage';
import { eventsCollectHandler } from '../../events';
import { readEventStamp } from '../event-stamp';
import { handleHookHttpRequest } from '../http-entry';

const dir = mkdtempSync(join(tmpdir(), 'spyglass-stamp-'));
const HOUR = 3_600_000;
const SETUP_MS = 60_000; // 마이그레이션 전체를 읽는다 — 바쁜 기계에서 5초를 넘는다
let db: SpyglassDatabase;
let sid = '';

beforeAll(() => { db = new SpyglassDatabase({ dbPath: join(dir, 't.db'), autoInit: true }); }, SETUP_MS);
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  sid = `st-${crypto.randomUUID()}`;
  createSession(db.instance, { id: sid, project_name: 'p', started_at: Date.now() - 2 * HOUR });
});

const stamp = (at: number | string, id?: string): Record<string, string> => ({
  'X-Spyglass-Event-Time': String(at), ...(id ? { 'X-Spyglass-Event-Id': id } : {}),
});
const req = (path: string, body: Record<string, unknown>, headers: Record<string, string>) =>
  new Request(`http://localhost${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ session_id: sid, ...body }) });
const collect = async (body: Record<string, unknown>, headers: Record<string, string> = {}) => {
  expect((await handleHookHttpRequest(req('/collect', body, headers), db)).status).toBe(200);
};
const events = async (body: Record<string, unknown>, headers: Record<string, string> = {}) => {
  expect((await eventsCollectHandler(req('/events', body, headers), db.instance)).status).toBe(200);
};
const rows = (table: 'requests' | 'claude_events') =>
  db.instance.query(`SELECT * FROM ${table} WHERE session_id = ? ORDER BY timestamp`).all(sid) as Array<Record<string, unknown> & { timestamp: number }>;

describe('readEventStamp', () => {
  const now = 1_798_000_000_000;
  const at = (v: string) => readEventStamp(new Headers({ 'X-Spyglass-Event-Time': v }), now).at;

  it('하루 안의 과거는 그대로, 미래·하루 넘은 과거·형식이 틀린 값은 받은 시각', () => {
    expect(at(String(now - 555_000))).toBe(now - 555_000);
    expect(at(String(now - 24 * HOUR))).toBe(now - 24 * HOUR);
    for (const bad of [now + 1, now - 24 * HOUR - 1, 0, 'abc', '', '1798000000', '-1798000000000']) expect(at(String(bad))).toBe(now);
  });

  it('식별자는 형식이 맞을 때만, 헤더가 없으면 둘 다 전과 같다', () => {
    const id = (v: string) => readEventStamp(new Headers({ 'X-Spyglass-Event-Id': v }), now).eventId;
    expect(id('1798000000000-123-456')).toBe('1798000000000-123-456');
    for (const bad of ['short', 'has space in it', "quote'--injected", 'x'.repeat(65)]) expect(id(bad)).toBeNull();
    expect(readEventStamp(new Headers(), now)).toEqual({ at: now, eventId: null });
  });
});

describe('저장 시각', () => {
  it('늦게 처리해도 발생 시각으로 저장한다 — /collect·/events', async () => {
    const at = Date.now() - 555_000;
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }, stamp(at));
    await events({ hook_event_name: 'Notification' }, stamp(at + 5));
    expect(rows('requests')[0]!.timestamp).toBe(at);
    expect(rows('claude_events')[0]!.timestamp).toBe(at + 5);
  });

  it('헤더가 없거나 미래면 받은 시각', async () => {
    const before = Date.now();
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: 'x' });
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: 'y' }, stamp(before + HOUR));
    await events({ hook_event_name: 'Notification' });
    const all = [...rows('requests'), ...rows('claude_events')];
    expect(all).toHaveLength(3);
    for (const r of all) { expect(r.timestamp).toBeGreaterThanOrEqual(before); expect(r.timestamp).toBeLessThanOrEqual(Date.now()); }
  });

  it('늦게 처리된 Stop 의 응답은 다음 프롬프트가 아니라 제 턴에 붙는다', async () => {
    const t = Date.now() - 60_000;
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: 'one' }, stamp(t));
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: 'two' }, stamp(t + 20_000));
    await events({ hook_event_name: 'Stop', last_assistant_message: 'answer one' }, stamp(t + 10_000));
    expect(rows('requests').map((r) => [r.type, r.turn_id])).toEqual([['prompt', `${sid}-T1`], ['response', `${sid}-T1`], ['prompt', `${sid}-T2`]]);
  });

  it('도구 걸린 시간은 두 발생 시각의 차이이고 음수가 되지 않는다', async () => {
    const t = Date.now() - 60_000;
    const tool = (name: string, id: string) => ({ hook_event_name: name, tool_name: 'Bash', tool_use_id: `${sid}-${id}`, tool_input: { command: 'ls' } });
    await collect(tool('PreToolUse', 'a'), stamp(t));
    await collect(tool('PostToolUse', 'a'), stamp(t + 1_234));
    await collect(tool('PreToolUse', 'b')); // 옛 훅 — 받은 시각
    await collect(tool('PostToolUse', 'b'), stamp(t));
    expect(rows('requests').map((r) => r.duration_ms)).toEqual([1_234, 0]);
  });
});

describe('같은 식별자는 한 번만 저장한다', () => {
  const twice = async (send: () => Promise<void>) => { await send(); await send(); };

  it('/collect 의 프롬프트 — 턴 번호도 늘지 않는다', async () => {
    const h = stamp(Date.now() - 1_000, `${Date.now()}-1-${sid.slice(3, 11)}`); // 다음 프롬프트와 시각이 겹치지 않게
    await twice(() => collect({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }, h));
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }); // 식별자 없는 같은 글은 새 프롬프트다
    expect(rows('requests').map((r) => r.turn_id)).toEqual([`${sid}-T1`, `${sid}-T2`]);
  });

  it('받은 시각으로 바뀐 이벤트도 식별자로 막는다', async () => {
    const h = stamp(Date.now() + HOUR, `${Date.now()}-2-${sid.slice(3, 11)}`);
    await twice(() => collect({ hook_event_name: 'UserPromptSubmit', prompt: 'x' }, h));
    expect(rows('requests')).toHaveLength(1);
  });

  it('/events 의 Stop·도구 실패 — 응답 행과 실패 집계도 한 번', async () => {
    const t = Date.now();
    const failed = { hook_event_name: 'PostToolUseFailure', tool_name: 'Skill', tool_input: { skill: `s-${sid}` }, tool_use_id: `f-${sid}`, error: 'boom' };
    await twice(() => events({ hook_event_name: 'Stop', last_assistant_message: 'done' }, stamp(t, `${t}-3-${sid.slice(3, 11)}`)));
    await twice(() => events(failed, stamp(t, `${t}-4-${sid.slice(3, 11)}`)));
    expect(rows('claude_events')).toHaveLength(2);
    expect(rows('requests')).toHaveLength(1);
    const { n } = db.instance.query('SELECT SUM(failures) AS n FROM stats_meta_usage_hourly WHERE name = ?').get(`s-${sid}`) as { n: number };
    expect(n).toBe(1);
  });
});

describe('거의 동시에 난 프롬프트와 확장 — 발생 시각이 처리 순서와 뒤집혀도 잇는다', () => {
  const EXPANSION = { hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'plug:deploy', command_args: 'now', prompt: '/plug:deploy now' };
  beforeAll(() => {
    upsertMetaDocument(db.instance, {
      type: 'skill', name: 'plug:deploy', source: 'projectSettings', source_root: '/repo', file_path: '/repo/x',
      description: null, user_invocable: true, frontmatter_json: null, seen_at: Date.now(),
    });
  });

  it('프롬프트를 먼저 처리했는데 확장의 시각이 더 이르다', async () => {
    const t = Date.now() - 5_000;
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: '/deploy now' }, stamp(t + 40));
    await events(EXPANSION, stamp(t));
    expect(rows('requests')[0]!.slash_command).toBe('plug:deploy');
  });

  it('확장을 먼저 처리했는데 프롬프트의 시각이 더 이르다', async () => {
    const t = Date.now() - 5_000;
    await events(EXPANSION, stamp(t + 40));
    await collect({ hook_event_name: 'UserPromptSubmit', prompt: '/deploy now' }, stamp(t));
    expect(rows('requests')[0]!.slash_command).toBe('plug:deploy');
  });
});
