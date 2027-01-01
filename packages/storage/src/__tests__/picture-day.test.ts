/** 하루 그림(queries/picture-day.ts) — 층을 더하면 쓴 양이고, 평소의 선이 알림과 같고, 표시가 맞는 대화에 선다. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { DayDay, DayHour } from '@spyglass/types';
import { runMigrations } from '../migrator';
import { getDayDays, getDayHours, namedTalks, scaleOf } from '../queries/picture-day';
import { backfillDayTotals } from '../queries/day-totals';
import { upsertProjectAlias } from '../queries/project-alias';
import { resolveProjectScope } from '../queries/project-scope';
import { getTopUsageSessions, getTypicalDay, getUsageToday } from '../queries/request/token-usage';
import { RECOUNT_KINDS } from '../queries/usage/recount-kinds';
import { drainRecountQueue } from '../queries/usage/recount-queue';

const HOUR = 3_600_000;
const NOW = new Date(2026, 8, 20, 15, 30).getTime();
const ago = (days: number, hour: number): number => new Date(2026, 8, 20 - days, hour, 10).getTime();
let db: Database;
let n = 0;

const session = (id: string, project = '가나', role: string | null = null) =>
  db.run('INSERT INTO sessions (id, project_name, started_at, hub_role) VALUES (?, ?, 1, ?)', [id, project, role]);
const call = (s: string | null, ts: number, input: number) => db.run(
  `INSERT INTO proxy_requests (id, session_id, timestamp, method, path, model, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens)
   VALUES (?, ?, ?, 'POST', '/v1/messages', 'claude-opus-5-6', ?, 0, 0, 0)`, [`p${n++}`, s, ts, input]);
const fail = (s: string, ts: number) => db.run(
  "INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload) VALUES (?, 'PostToolUseFailure', ?, ?, ?)",
  [`e${n++}`, s, ts, JSON.stringify({ tool_name: 'Bash', error: 'Exit code 2\nno such thing' })]);
const ask = (s: string, ts: number, origin = 'human') => db.run(
  "INSERT INTO requests (id, session_id, timestamp, type, turn_id, prompt_origin) VALUES (?, ?, ?, 'prompt', ?, ?)", [`r${n++}`, s, ts, `t${n}`, origin]);
const layers = (row: DayHour | DayDay, talks: string[]) => talks.reduce((sum, t) => sum + (row[t] ?? 0), row.rest);

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

describe('getDayHours', () => {
  it('많이 쓴 다섯이 층이 되고 나머지와 세션 없는 호출은 rest 에 든다', () => {
    for (const [i, id] of ['a', 'b', 'c', 'd', 'e', 'f'].entries()) {
      session(id);
      call(id, NOW - HOUR, 100 - i * 10);
    }
    call(null, NOW - HOUR, 7);
    call('a', NOW, 5);
    call('a', NOW - 24 * HOUR, 999);
    const p = getDayHours(db, NOW);
    expect(p.talks).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect<unknown>(p.hours.map((h) => [h.a, h.f, h.rest])).toEqual([[100, undefined, 57], [5, undefined, 0]]);
    expect(p.hours[1]!.hour_ts).toBe(new Date(2026, 8, 20, 15).getTime());
    expect(p.scale!.max).toBe(457);
    expect(p.typical).toBeNull();
  });

  it('대화마다 프로젝트를 준다 — 묶은 이름은 대표 이름이고, 세션 행이 지워졌으면 합계에 남은 이름이다', () => {
    session('a', '옛이름');
    session('b', '옛이름');
    for (const id of ['a', 'b', 'c']) call(id, NOW - HOUR, 10);
    while (drainRecountQueue(db, RECOUNT_KINDS) > 0);
    db.run("DELETE FROM sessions WHERE id = 'b'");
    upsertProjectAlias(db, { alias: '옛이름', project_name: '가나' });
    expect(getDayHours(db, NOW).projects).toEqual({ a: '가나', b: '가나', c: null });
    expect(getTopUsageSessions(db).map((t) => t.project_name)).toEqual([undefined, '가나', undefined]);
  });

  it('내가 한 부탁과 토큰의 종류는 자정부터 센다', () => {
    session('a');
    session('w', '가나', 'worker');
    ask('a', ago(0, 9));
    ask('a', ago(0, 10));
    ask('a', ago(0, 11), 'auto');
    ask('w', ago(0, 11));
    ask('a', ago(1, 20));
    call('a', ago(0, 9), 100);
    call('a', ago(1, 20), 900);
    expect(getDayHours(db, NOW).used).toEqual({ from: new Date(2026, 8, 20).getTime(), asks: 2, tokens: { input: 100, cache_write: 0, cache_read: 0, output: 0 } });
  });

  it('비었으면 눈금이 없다', () => {
    expect(getDayHours(db, NOW)).toMatchObject({ talks: [], hours: [], scale: null, marks: [] });
  });

  it('네 번 잇달아 실패한 대화에만 거듭 막힘이 선다', () => {
    session('a');
    session('b');
    for (let i = 0; i < 4; i++) fail('a', NOW - 5 * HOUR + i * 1000);
    for (let i = 0; i < 3; i++) fail('b', NOW - 4 * HOUR + i * 1000);
    expect(getDayHours(db, NOW).marks).toMatchObject([{ kind: 'stuck', talkId: 'a', at: NOW - 5 * HOUR + 3000 }]);
  });

  it('표시가 선 대화는 많이 쓴 다섯에 들지 않아도 가렸을 때의 번호를 준다', () => {
    session('a');
    session('z');
    db.run("UPDATE sessions SET alias_no = CASE id WHEN 'a' THEN 1 ELSE 2 END");
    call('a', NOW - HOUR, 10);
    for (let i = 0; i < 4; i++) fail('z', NOW - 5 * HOUR + i * 1000);
    for (const p of [getDayHours(db, NOW), getDayDays(db, NOW, 'week')]) {
      expect(p.talks).toEqual(['a']);
      expect(p.alias_no).toEqual({ a: 1, z: 2 });
      expect(namedTalks(p.talks, p.marks)).toEqual(['a', 'z']);
    }
  });

  it('거듭 막힘은 처음 막힌 요청을 함께 준다. 모르면 null 이다', () => {
    session('a');
    session('b');
    db.run("INSERT INTO requests (id, session_id, timestamp, type, turn_id, prompt_origin) VALUES ('p1', 'a', ?, 'prompt', 'first', 'human'), ('p2', 'a', ?, 'prompt', 'later', 'human')", [NOW - 5 * HOUR - 1, NOW - 5 * HOUR + 1500]);
    for (const s of ['a', 'b']) for (let i = 0; i < 4; i++) fail(s, NOW - 5 * HOUR + i * 1000 + (s === 'b' ? 1 : 0));
    expect(getDayHours(db, NOW).marks).toMatchObject([{ talkId: 'a', turnId: 'first' }, { talkId: 'b', turnId: null }]);
  });

  it('프로젝트를 고르면 그 대화의 것만 센다', () => {
    session('a');
    session('b', '다라');
    call('a', NOW, 10);
    call('b', NOW, 20);
    for (let i = 0; i < 4; i++) fail('b', NOW - HOUR + i * 1000);
    const p = getDayHours(db, NOW, resolveProjectScope(db, '가나'));
    expect(p).toMatchObject({ talks: ['a'], marks: [] });
    expect(p.hours).toMatchObject([{ a: 10, rest: 0 }]);
  });
});

describe('getDayDays', () => {
  it('끝난 날의 부탁은 하루의 합계에서, 그 뒤는 원본에서 센다', () => {
    session('a');
    session('b', '다라');
    for (const d of [6, 2, 1, 0]) ask('a', ago(d, 9));
    ask('b', ago(1, 10));
    for (const d of [6, 2, 1, 0]) call('a', ago(d, 9), 10);
    const asks = (project?: string) => getDayDays(db, NOW, 'week', resolveProjectScope(db, project)).used.asks;
    const before = [asks(), asks('가나'), asks('다라')];
    expect(before).toEqual([5, 4, 1]);
    while (drainRecountQueue(db, RECOUNT_KINDS) > 0);
    while (!backfillDayTotals(db, ago(1, 12)));
    expect(db.query("SELECT COUNT(*) AS n FROM day_totals WHERE project_name = ''").get()).toEqual({ n: 2 });
    db.run('DELETE FROM requests WHERE timestamp < ?', [ago(1, 0)]);
    expect([asks(), asks('가나'), asks('다라')]).toEqual(before);
    db.run("UPDATE day_totals SET asks_mine = NULL WHERE day = '2026-09-14'");
    expect(asks()).toBeNull();
  });

  it('안 쓴 날도 0 으로 있고, 층의 합이 그날 쓴 양이며 오늘은 「오늘 쓴 양」과 같다', () => {
    session('a');
    call('a', ago(6, 9), 40);
    call('a', ago(0, 9), 10);
    call(null, ago(0, 10), 3);
    const p = getDayDays(db, NOW, 'week');
    expect(p.days.map((d) => d.weight)).toEqual([40, 0, 0, 0, 0, 0, 13]);
    for (const d of p.days) expect(layers(d, p.talks)).toBe(d.weight);
    expect(p.days[6]).toMatchObject({ weight: getUsageToday(db, NOW).weight, sessions: 1 });
  });

  it('평소의 선은 앞 14일 가운데 쓴 날이 이레가 되어야 서고, 알림이 쓰는 평소 하루와 같다', () => {
    session('a');
    for (let d = 1; d <= 6; d++) call('a', ago(d, 9), d * 10);
    expect(getDayDays(db, NOW, 'week').typical).toBeNull();
    call('a', ago(15, 9), 1000);
    expect(getDayDays(db, NOW, 'week').typical).toBeNull();
    call('a', ago(14, 9), 1000);
    expect(getDayDays(db, NOW, 'week').typical).toBe(40);
    expect(getDayDays(db, NOW, 'month').typical).toBe(getTypicalDay(db, NOW).typical_day);
  });
});

describe('scaleOf', () => {
  it.each([[655_075_954, [200_000_000, 400_000_000]], [84_463, [25_000, 50_000]], [412_000, [100_000, 250_000]], [24_641, [8_000, 15_000]]])(
    '%d 의 눈금은 읽기 쉬운 수다', (max, ticks) => expect(scaleOf(max)).toEqual({ max, ticks: ticks as [number, number] }));
});
