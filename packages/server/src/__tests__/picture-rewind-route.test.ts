/** GET /api/picture/rewind — 5분 칸을 더하면 하루 그림이고, 내 부탁의 수는 「오늘」과 같다. 값은 모두 지어냈다. */
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createRequest, createSession, getUsageToday, runMigrations } from '@spyglass/storage';
import type { DayRewindAnswer } from '@spyglass/types';
import { apiRouter } from '../api';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = new Date(2026, 8, 20, 15, 32).getTime();
const MIDNIGHT = new Date(2026, 8, 20).getTime();
const dayAgo = (days: number, hour: number) => new Date(2026, 8, 20 - days, hour).getTime();
let db: Database;
let n = 0;

const session = (id: string, project = '가나') => createSession(db, { id, project_name: project, started_at: 1 });
const call = (s: string, at: number, input: number) => createRequest(db, {
  id: `c${n}`, session_id: s, timestamp: at, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', api_request_id: `msg-${n++}`, model: 'claude-opus-5-6',
  tokens_input: input, tokens_output: 0, tokens_total: input,
});
const prompt = (s: string, at: number, text: string, origin: 'human' | 'auto' = 'human') => createRequest(db, {
  id: `p${n}`, session_id: s, timestamp: at, type: 'prompt', event_type: 'prompt', turn_id: `t${n++}`, preview: text, prompt_origin: origin,
} as Parameters<typeof createRequest>[1]);
const read = async (query = '') => ((await (await apiRouter(new Request(`http://x/api/picture/rewind${query}`), db))!.json()) as { data: DayRewindAnswer }).data;
const sum = (rows: Record<string, number>[], key: string) => rows.reduce((a, r) => a + (r[key] ?? 0), 0);

beforeEach(() => {
  setSystemTime(new Date(NOW));
  db = new Database(':memory:');
  runMigrations(db);
  for (const id of ['a', 'b']) session(id);
  session('c', '다라');
});
afterEach(() => { db.close(); setSystemTime(); });

describe('되감을 값', () => {
  it('5분 칸을 더하면 하루 그림의 시각마다와 같다. 다섯 밖의 대화는 rest 에 든다', async () => {
    for (const s of ['d', 'e', 'f']) session(s);
    [['a', 50], ['b', 40], ['c', 30], ['d', 20], ['e', 10], ['f', 1]].forEach(([s, w]) => { call(s as string, NOW - 3 * HOUR, w as number); call(s as string, NOW - 2 * MIN, w as number); });
    call('a', NOW - 3 * HOUR + 4 * MIN, 7);
    const { day, steps } = await read();
    expect(day.talks).toEqual(['a', 'b', 'c', 'd', 'e']);
    for (const h of day.hours) {
      const inHour = steps.filter((s) => s.at >= h.hour_ts && s.at < h.hour_ts + HOUR);
      for (const key of [...day.talks, 'rest']) expect(sum(inHour, key)).toBe((h as Record<string, number>)[key] ?? 0);
    }
    expect(steps.map((s) => (s.at - MIDNIGHT) % (5 * MIN))).toEqual(steps.map(() => 0));
  });

  it('어제 자정부터 준다', async () => {
    call('a', dayAgo(1, 0), 5);
    call('a', dayAgo(1, 0) - 1, 9);
    const { from, steps } = await read();
    expect(from).toBe(dayAgo(1, 0));
    expect(steps).toEqual([{ at: dayAgo(1, 0), rest: 5 }]);
  });

  it('내 부탁만, 비밀번호를 가려서 준다. 자정부터의 수가 그림의 부탁 수와 같다', async () => {
    prompt('a', dayAgo(1, 9), '어제의 부탁');
    prompt('a', MIDNIGHT + HOUR, '표를 나눠 줘. password=hunter2secret');
    prompt('a', MIDNIGHT + 2 * HOUR, '저절로 온 말', 'auto');
    db.run("UPDATE sessions SET hub_role = 'worker' WHERE id = 'b'");
    prompt('b', MIDNIGHT + 3 * HOUR, '맡긴 말');
    const { asks, day } = await read();
    expect(asks.map((a) => [a.talkId, a.at])).toEqual([['a', dayAgo(1, 9)], ['a', MIDNIGHT + HOUR]]);
    expect(asks[1]!.text).toContain('표를 나눠 줘');
    expect(asks[1]!.text).not.toContain('hunter2secret');
    expect(asks.filter((a) => a.at >= MIDNIGHT).length).toBe(day.used.asks!);
  });

  it('프로젝트를 고르면 그 프로젝트의 것만이다', async () => {
    for (const s of ['a', 'c']) { call(s, NOW - HOUR, 10); prompt(s, NOW - HOUR, '부탁'); }
    const { steps, asks } = await read('?project=%EB%8B%A4%EB%9D%BC');
    expect(steps.map(({ at: _, ...used }) => used)).toEqual([{ rest: 0, c: 10 }]);
    expect(asks.map((a) => a.talkId)).toEqual(['c']);
  });
});

describe('평소', () => {
  const at = (hour: number, min = 0) => hour * 12 + min / 5;
  it('쓴 날마다 그 시각까지 더한 것의 가운뎃값이고, 오늘은 넣지 않는다', async () => {
    for (let d = 1; d <= 7; d++) { call('a', dayAgo(d, 9) + MIN, d * 10); call('a', dayAgo(d, 20), 100); }
    call('a', MIDNIGHT + HOUR, 9_999);
    const today = (await read()).usual.today!;
    expect(today).toHaveLength(289);
    expect([at(0), at(9), at(9, 5), at(20), at(20, 5), at(24)].map((i) => today[i])).toEqual([0, 0, 40, 40, 140, 140]);
  });
  it('어제의 평소는 어제의 앞 14일이다. 어제 자신은 들지 않고, 그때 본 평소와 같다', async () => {
    for (let d = 2; d <= 15; d++) call('a', dayAgo(d, 9) + 12 * MIN, d * 10);
    call('a', dayAgo(1, 9), 1);
    const then = dayAgo(1, 9) + 40 * MIN;
    const { usual } = await read();
    expect(usual.yesterday![at(9, 40)]).toBe(85);
    expect(usual.yesterday![at(9, 40)]).toBe(getUsageToday(db, then).typical_weight!);
    expect(usual.today![at(9, 40)]).toBe(75);
    expect(usual.today![at(9, 40)]).toBe(getUsageToday(db, MIDNIGHT + 9 * HOUR + 40 * MIN).typical_weight!);
  });
  it('쓴 날이 이레가 안 되면 모른다', async () => {
    for (let d = 1; d <= 6; d++) call('a', dayAgo(d, 9), 10);
    expect((await read()).usual).toEqual({ yesterday: null, today: null });
  });
});
