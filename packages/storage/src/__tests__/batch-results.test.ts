/**
 * 묶음 이벤트의 큰 결과 빼기 — 훅 원문이 저장돼 있고 글자까지 같을 때만 빼고, 읽을 때 처음과 같은 글로 채운다.
 * 원문이 없거나 늦거나 다르면 묶음 쪽을 그대로 둔다(하나라도 어긋나면 결과가 사라진다).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import {
  createEvent, createRequest, createSession, decodeText, deleteOldData, getEventsBySession, getEventsByType, getHookBlockStats,
  getRecentEvents, getToolResultStats, runMigrations,
} from '../index';
import { generateKey } from '../crypto';
import { getActiveKey, resetEncryptionRuntime } from '../runtime/encryption';
import { OMIT_MIN_CHARS } from '../queries/batch-results';

const T = 1_700_000_000_000;
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A'.repeat(OMIT_MIN_CHARS) } };
const BIG = [{ type: 'text', text: '화면 사진 1장' }, image];
const call = (id: string, tool_response: unknown) => ({ tool_name: 'browser', tool_input: { q: 1 }, tool_use_id: id, tool_response });

let db: Database;
let seq = 0;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  for (const id of ['s', 'other']) createSession(db, { id, project_name: 'p', started_at: T });
});
afterEach(() => {
  delete process.env.SPYGLASS_ENCRYPTION;
  delete process.env.SPYGLASS_ENCRYPTION_KEY;
  resetEncryptionRuntime();
  db.close();
});

/** 도구 호출의 훅 원문을 저장한다. */
const hook = (id: string, tool_response: unknown, over: object = {}) => createRequest(db, {
  id: `r-${id}`, session_id: 's', timestamp: T, type: 'tool_call', event_type: 'tool', tool_name: 'browser', tool_use_id: id,
  payload: JSON.stringify({ hook_event_name: 'PostToolUse', tool_response, duration_ms: 3 }), ...over,
} as never);
/** 묶음 이벤트를 저장하고 처음 글을 돌려준다. */
const batch = (calls: object[], timestamp = T + 10): string => {
  const payload = JSON.stringify({ hook_event_name: 'PostToolBatch', tool_calls: calls, cwd: '/w' });
  createEvent(db, { event_id: `e${++seq}`, event_type: 'PostToolBatch', session_id: 's', cwd: '/w', timestamp, payload });
  return payload;
};
/** DB 에 실제로 저장된 글(채우지 않은 것). */
const stored = (): string => {
  const r = db.query("SELECT payload, payload_algo FROM claude_events WHERE event_type = 'PostToolBatch' ORDER BY id DESC LIMIT 1").get() as { payload: string; payload_algo: string | null };
  return decodeText(r.payload, r.payload_algo as never, getActiveKey())!;
};
const read = () => getEventsByType(db, 'PostToolBatch', 1)[0].payload;
const sizes = () => getToolResultStats(db, { from: T, to: T + 1000, cwdBy: 'event' }).tools
  .map((t) => [t.name, t.calls, t.result_bytes, t.max_result_bytes, t.media_blocks]);

describe('훅 원문과 똑같은 큰 결과', () => {
  it('빼고 크기만 남긴다 — 읽는 세 길은 처음과 같은 글을 주고, 허브의 결과 크기도 같다', () => {
    const calls = [call('a', BIG), call('b', '짧다')];
    const before = batch(calls); // 원문보다 먼저 온 묶음은 그대로 저장된다
    expect(stored()).toBe(before);
    const whole = sizes();
    db.run('DELETE FROM claude_events');

    hook('a', BIG);
    hook('b', '짧다');
    const payload = batch(calls);
    expect(stored().length).toBeLessThan(1_000);
    expect(JSON.parse(stored()).tool_calls[0]).toMatchObject({ tool_use_id: 'a', tool_response_omitted: { bytes: 18, media: 1, chars: JSON.stringify(BIG).length } });
    expect(JSON.parse(stored()).tool_calls[1]).toEqual(call('b', '짧다'));
    for (const rows of [getEventsByType(db, 'PostToolBatch', 1), getEventsBySession(db, 's', 1), getRecentEvents(db, 1)]) expect(rows[0].payload).toBe(payload);
    expect(sizes()).toEqual(whole);
    expect(whole).toEqual([['browser', 2, 24, 18, 1]]);
  });

  it('암호화를 켜도 같다', () => {
    process.env.SPYGLASS_ENCRYPTION = '1';
    process.env.SPYGLASS_ENCRYPTION_KEY = generateKey().toString('base64');
    resetEncryptionRuntime();
    hook('a', BIG);
    const payload = batch([call('a', BIG)]);
    expect((db.query('SELECT length(payload) n FROM claude_events').get() as { n: number }).n).toBeLessThan(2_000);
    expect(read()).toBe(payload);
  });
});

describe('빼지 않는 때 — 결과를 그대로 저장한다', () => {
  const kept = (calls: object[]) => {
    const payload = batch(calls);
    expect(stored()).toBe(payload);
    expect(read()).toBe(payload);
  };

  it('훅 원문이 없거나, 아직 오지 않았거나, 저장이 되돌아갔다', () => {
    kept([call('a', BIG)]);
    hook('a', BIG); // 늦게 온 원문
    expect(JSON.parse(stored()).tool_calls[0].tool_response).toEqual(BIG);
    expect(() => db.transaction(() => { hook('b', BIG); throw new Error('disk'); })()).toThrow('disk');
    kept([call('b', BIG)]);
  });

  it('원문의 결과가 한 글자 다르거나, 길이만 같다', () => {
    hook('a', [{ type: 'text', text: '화면 사진 2장' }, image]);
    kept([call('a', BIG)]);
  });

  it('끝나지 않은 호출(pre_tool)이거나 다른 세션의 같은 번호다', () => {
    hook('a', BIG, { event_type: 'pre_tool' });
    hook('b', BIG, { session_id: 'other' });
    kept([call('a', BIG), call('b', BIG)]);
  });

  it('원문을 풀지 못한다', () => {
    hook('a', BIG);
    db.run("UPDATE request_payloads SET payload = 'broken'");
    kept([call('a', BIG)]);
  });

  it('호출 번호가 없거나, 결과가 기준보다 짧거나, 훅이 막은 호출이다', () => {
    const short = 'x'.repeat(OMIT_MIN_CHARS - 3); // 따옴표 둘을 더해도 기준보다 한 글자 짧다
    const blocked = `PreToolUse:browser hook error: [bash /h/guard.sh]: ${'긴 이유 '.repeat(OMIT_MIN_CHARS)}`;
    hook('short', short);
    hook('blocked', blocked);
    kept([call('short', short), call('blocked', blocked), { tool_name: 'browser', tool_response: BIG }]);
    expect(getHookBlockStats(db, { from: T, to: T + 1000, cwdBy: 'event' }).by_hook).toMatchObject([{ hook: 'guard.sh', blocks: 1 }]);
  });
});

describe('뺀 뒤 원문이 없어지거나 달라진 때', () => {
  it('지워졌으면 뺐다는 표시와 크기를 준다 — 허브의 결과 크기는 그대로다', () => {
    hook('a', BIG);
    batch([call('a', BIG)]);
    const before = sizes();
    db.run('DELETE FROM request_payloads');
    expect(JSON.parse(read()).tool_calls[0]).toMatchObject({ tool_use_id: 'a', tool_input: { q: 1 }, tool_response_omitted: { bytes: 18, media: 1 } });
    expect(sizes()).toEqual(before);
  });

  it('달라졌으면 다른 결과로 채우지 않는다', () => {
    hook('a', BIG);
    batch([call('a', BIG)]);
    db.run('UPDATE request_payloads SET payload = ?, payload_algo = NULL', [JSON.stringify({ tool_response: 'changed' })]);
    expect(JSON.parse(read()).tool_calls[0].tool_response).toBeUndefined();
    expect(JSON.parse(read()).tool_calls[0].tool_response_omitted.bytes).toBe(18);
  });

  it('보존 기간 정리는 둘을 함께 지운다 — 기준 시각에 걸친 호출만 원문이 먼저 지워지고 표시가 남는다', () => {
    hook('a', BIG);
    batch([call('a', BIG)]);
    deleteOldData(db, T + 5);
    expect(JSON.parse(read()).tool_calls[0].tool_response_omitted.chars).toBe(JSON.stringify(BIG).length);
    deleteOldData(db, T + 11);
    expect(getEventsByType(db, 'PostToolBatch', 1)).toEqual([]);
  });
});
