/**
 * 도구 실행의 시간 합계(tool_runs_by_hour, Migration 096) — 원본에서 센 값과 늘 같은가.
 *
 * 행이 들어오고, 끝나고, 고쳐지고, 지워지는 것을 여러 시간에 걸쳐 섞고, 다시 세기 전·도중·뒤에 견준다.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createEvent } from '../queries/event';
import { getStripStats } from '../queries/request/aggregate-strip';
import { getProjectToolStats } from '../queries/request/aggregate-tool';
import { getToolFailures, toolLabel } from '../queries/request/tool-failure';
import { TOOL_CALLS_COVERED_KEY } from '../queries/request/tool-calls';
import { TOOL_HOURS_RECOUNT } from '../queries/request/tool-hours';
import { drainRecountQueue } from '../queries/usage/recount-queue';
import { deleteOldData, deleteOldestRows } from '../queries/session/retention';

const MIN = 60_000;
const HOUR = 60 * MIN;
const HOURS = 6;
/** 모두 끝난 시간이면서 하루를 넘지 않게 — 하루 넘은 행의 삭제는 정리로 본다. */
const BASE = Math.floor(Date.now() / HOUR) * HOUR - 20 * HOUR;

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'p', 1), ('s2', 'q', 1)`);
});
afterEach(() => db.close());

function rng(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

function fail(id: string, session: string, ts: number, tool: string, input: Record<string, unknown> = {}, interrupted = false): void {
  createEvent(db, { event_id: id, event_type: 'PostToolUseFailure', session_id: session, timestamp: ts,
    payload: JSON.stringify({ tool_name: tool, tool_input: input, is_interrupt: interrupted }) });
}

/** 운영에서 생기는 쓰기. 한 응답의 행은 50분 안에 있고 정각을 넘기도 한다. long 이면 여러 시간에 걸친 응답도 섞는다. */
function churn(rand: (n: number) => number, n: number, tag: string, long = true): void {
  for (let i = 0; i < n; i++) {
    const total = (db.query('SELECT COUNT(*) AS n FROM requests').get() as { n: number }).n;
    const id = (db.query('SELECT id FROM requests ORDER BY id LIMIT 1 OFFSET ?').get(rand(Math.max(1, total))) as { id: string } | null)?.id;
    const op = rand(10);
    if (op === 8) {
      fail(`${tag}${i}`, `s${1 + rand(2)}`, BASE + rand(HOURS * 60) * MIN, ['Bash', 'Agent', 'Skill', 'OnlyFails'][rand(4)],
        { subagent_type: ['a', 'z', ''][rand(3)], skill: 'b' }, rand(4) === 0);
    } else if (op === 9) {
      if (rand(3) === 0) db.run('DELETE FROM claude_events WHERE id = (SELECT id FROM claude_events ORDER BY id LIMIT 1 OFFSET ?)', [rand(5)]);
    } else if (op < 5) {
      const at = rand(HOURS * 60);
      const response = long && rand(5) === 0 ? 99 : Math.floor(at / 50);
      db.run(
        `INSERT INTO requests (id, session_id, timestamp, type, tool_name, tool_detail, event_type, duration_ms, tokens_confidence,
           api_request_id, tokens_input, tokens_output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [`${tag}${i}`, `s${1 + rand(2)}`, BASE + at * MIN, 'tool_call', [null, 'Bash', 'Agent', 'Skill'][rand(4)], [null, 'a', 'b'][rand(3)],
          [null, 'tool', 'pre_tool'][rand(3)], [null, 0, 100, 250, 900][rand(5)], ['high', 'high', 'low', 'error'][rand(4)],
          [null, `r${response}`][rand(2)], response * 10 + rand(2), rand(2)],
      );
    } else if (!id) {
      continue;
    } else if (op === 5) {
      db.run(`UPDATE requests SET event_type = 'tool', duration_ms = ? WHERE id = ?`, [rand(900), id]);
    } else if (op === 6) {
      db.run(`UPDATE requests SET tool_detail = ?, session_id = ? WHERE id = ?`, [['a', 'c'][rand(2)], `s${1 + rand(2)}`, id]);
    } else {
      db.run(`DELETE FROM requests WHERE id = ?`, [id]);
    }
  }
}

const WINDOWS: Array<[number | undefined, number | undefined]> = [
  [undefined, undefined], [BASE, undefined], [BASE + HOUR, undefined], [BASE + 30 * MIN, undefined], [BASE + 85 * MIN, BASE + 290 * MIN],
  [undefined, BASE + 3 * HOUR], [BASE + 2 * HOUR, BASE + 5 * HOUR - 1], [BASE + 70 * MIN, BASE + 80 * MIN],
];

function read(): unknown[] {
  return [null, 'p', 'none'].flatMap((project) => WINDOWS.map(([from, to]) =>
    getProjectToolStats(db, project, from, to).sort((a, b) => a.tool_name.localeCompare(b.tool_name))));
}

/** 화면이 보이는 실패 수와, 실패 이벤트를 하나하나 센 수. */
function failures(): { shown: unknown[]; counted: unknown[] } {
  const shown: unknown[] = [], counted: unknown[] = [];
  for (const project of [null, 'p', 'none']) for (const [fromTs, toTs] of WINDOWS) {
    const list = getToolFailures(db, { fromTs, toTs, projectName: project });
    const byLabel: Record<string, number> = {};
    for (const f of list) byLabel[toolLabel(f.tool_name, f.tool_detail)] = (byLabel[toolLabel(f.tool_name, f.tool_detail)] ?? 0) + 1;
    counted.push(byLabel);
    shown.push(Object.fromEntries(getProjectToolStats(db, project, fromTs, toTs).filter((r) => r.error_count > 0).map((r) => [r.tool_name, r.error_count])));
    if (project !== null) continue;
    const done = db.query(`SELECT COUNT(*) AS n FROM requests WHERE type = 'tool_call' AND event_type = 'tool' AND timestamp BETWEEN ? AND ?`)
      .get(fromTs ?? 0, toTs ?? Number.MAX_SAFE_INTEGER) as { n: number };
    counted.push(list.length === 0 ? 0 : Math.round((list.length / (done.n + list.length)) * 10_000) / 10_000);
    shown.push(getStripStats(db, fromTs, toTs).error_rate);
  }
  return { shown, counted };
}
const expectFailuresMatch = (): void => { const f = failures(); expect(f.shown).toEqual(f.counted); };

/** 합계도 사본도 쓰지 않고 requests 에서 센 값. */
function readFromRequests(): unknown[] {
  db.run('UPDATE metadata SET key = ? WHERE key = ?', ['off', TOOL_CALLS_COVERED_KEY]);
  const out = read();
  db.run('UPDATE metadata SET key = ? WHERE key = ?', [TOOL_CALLS_COVERED_KEY, 'off']);
  return out;
}

const marks = (): number => (db.query(`SELECT COUNT(*) AS n FROM recount_queue WHERE kind = 'tools'`).get() as { n: number }).n;
const drain = (): void => { while (drainRecountQueue(db, [TOOL_HOURS_RECOUNT]) > 0); };
const table = (): unknown[] => db.query('SELECT * FROM tool_runs_by_hour ORDER BY hour, session_id, tool_name, tool_detail').all();

describe('tool_runs_by_hour — 원본에서 센 값과 같다', () => {
  it('다시 세기 전·도중·뒤에 행이 계속 바뀌어도 같다', () => {
    for (const seed of [1, 2, 3]) {
      const rand = rng(seed);
      churn(rand, 300, `a${seed}-`);
      expect(marks()).toBe(HOURS);
      expect(read()).toEqual(readFromRequests());
      for (let i = 0; i < 6; i++) {
        drainRecountQueue(db, [TOOL_HOURS_RECOUNT], 2);
        expect(read()).toEqual(readFromRequests());
        expectFailuresMatch();
        churn(rand, 3, `b${seed}-${i}-`);
        expect(read()).toEqual(readFromRequests());
      }
      drain();
      expect(marks()).toBe(0);
      expect(read()).toEqual(readFromRequests());
      expect(db.query('SELECT COUNT(*) AS n FROM claude_events').get()).not.toEqual({ n: 0 });
      expectFailuresMatch();
      db.run('DELETE FROM requests');
      expectFailuresMatch();
      db.run('DELETE FROM claude_events');
      drain();
      expect(table()).toEqual([]);
    }
  });

  it('몇 시간에 걸친 응답의 토큰을 한 번만 더한다 — 기간이 그 가운데서 시작해도', () => {
    const add = (id: string, at: number, tool: string, api: string | null): unknown => db.run(
      `INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type, tokens_confidence, api_request_id, tokens_input)
       VALUES (?, 's1', ?, 'tool_call', ?, 'tool', 'high', ?, 100)`, [id, BASE + at * MIN, tool, api]);
    // 번호 있는 응답은 10분·250분, 번호 없는 응답(네 값으로 묶음)은 20분·200분·310분.
    add('a1', 10, 'Bash', 'r1'); add('a2', 250, 'Bash', 'r1'); add('a3', 251, 'Read', 'r1');
    add('b1', 20, 'Bash', null); add('b2', 200, 'Bash', null); add('b3', 310, 'Bash', null);
    const tokens = (from?: number): Record<string, number> => Object.fromEntries(
      getProjectToolStats(db, null, from === undefined ? undefined : BASE + from * MIN).map((r) => [r.tool_name, r.total_tokens]));
    for (const drained of [false, true]) {
      if (drained) drain();
      expect(tokens()).toEqual({ Bash: 200, Read: 100 });
      expect(tokens(15)).toEqual({ Bash: 200, Read: 100 });
      expect(tokens(60)).toEqual({ Bash: 200, Read: 100 });
      expect(tokens(240)).toEqual({ Bash: 200, Read: 100 });
      expect(tokens(300)).toEqual({ Bash: 100 });
    }
    // 앞 시간의 행이 지워지면 뒤 시간도 다시 센다.
    db.run(`DELETE FROM requests WHERE id IN ('a1', 'b1', 'b2')`);
    drain();
    expect(tokens()).toEqual({ Bash: 200, Read: 100 });
    expect(db.query('SELECT COUNT(*) AS n FROM tool_runs_by_hour WHERE carried IS NOT NULL').get()).toEqual({ n: 0 });
  });

  it('다 센 시간은 합계에서 읽는다', () => {
    churn(rng(4), 300, 'a');
    drain();
    const before = getProjectToolStats(db, null).reduce((n, r) => n + r.call_count, 0);
    db.run('UPDATE tool_runs_by_hour SET runs = runs + 1');
    expect(getProjectToolStats(db, null).reduce((n, r) => n + r.call_count, 0)).toBeGreaterThan(before);
  });

  it('조금씩 여러 번 센 표가 처음부터 만든 표와 같다', () => {
    const rand = rng(5);
    for (let i = 0; i < 20; i++) {
      churn(rand, 30, `c${i}-`);
      drainRecountQueue(db, [TOOL_HOURS_RECOUNT], 1 + rand(3));
    }
    drain();
    const grown = table();
    expect(grown.length).toBeGreaterThan(10);
    // 096 이전 DB 를 업데이트한 것과 같다 — 마이그레이션이 있는 시간을 모두 적는다.
    db.exec(`DELETE FROM tool_runs_by_hour; DELETE FROM _migrations WHERE version = 96;`);
    runMigrations(db);
    expect(marks()).toBe(HOURS);
    drain();
    expect(table()).toEqual(grown);
  });

  describe('보존 정리가 원본을 지운 뒤', () => {
    const CUT = BASE + 2 * HOUR + 20 * MIN;
    const old: [number, number] = [BASE, BASE + 4 * HOUR - 1];
    const stats = (project: string | null): unknown[] => getProjectToolStats(db, project, ...old).sort((a, b) => a.tool_name.localeCompare(b.tool_name));

    for (const drained of [true, false]) {
      it(`지운 기간의 값이 그대로 남는다 (${drained ? '모두 센 뒤' : '세지 않은 시간이 남았을 때'} 정리)`, () => {
        churn(rng(6), 300, 'a', drained);
        if (drained) drain();
        const before = [stats(null), stats('p')];
        while (deleteOldestRows(db, CUT, 20) !== null);
        deleteOldData(db, CUT);
        expect([stats(null), stats('p')]).toEqual(before);
        drain();
        expect([stats(null), stats('p')]).toEqual(before);
      });
    }

    it('지운 시간의 행이 뒤늦게 들어와도 남은 합계를 다시 세지 않는다', () => {
      churn(rng(7), 300, 'a');
      drain();
      const before = stats(null);
      deleteOldData(db, CUT);
      db.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type) VALUES ('late', 's1', ?, 'tool_call', 'Bash', 'tool')`, [BASE + 5]);
      expect(stats(null)).toEqual(before);
      drain();
      expect(marks()).toBe(0);
      expect(stats(null)).toEqual(before);
    });

    it('세션 행이 지워져도 프로젝트로 찾는다', () => {
      churn(rng(8), 300, 'a');
      drain();
      const before = stats('p');
      deleteOldData(db, BASE + HOURS * HOUR);
      expect(db.query('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
      expect(before.length).toBeGreaterThan(0);
      expect(stats('p')).toEqual(before);
    });

    it('경계를 적지 않는 5.3.3 이 지운 날도 다시 올렸을 때 남아 있다', () => {
      const day = BASE - 72 * HOUR;
      const add = (id: string, ts: number): unknown => db.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type, duration_ms)
        VALUES (?, 's1', ?, 'tool_call', 'Bash', 'tool', 7)`, [id, ts]);
      for (let i = 0; i < 6; i++) add(`d${i}`, day + i * 30 * MIN);
      drain();
      db.run('DELETE FROM requests WHERE timestamp < ?', [day + 75 * MIN]);
      add('new', BASE);
      drain();
      expect(getProjectToolStats(db, null, day, BASE - 1)[0]).toMatchObject({ call_count: 6, p50_duration_ms: 7 });
      expect(getProjectToolStats(db, null)[0]).toMatchObject({ call_count: 4 });
    });

    it('지운 기간의 실패는 도구 탭에 남고, 완료 수를 원본에서 세는 오류율에는 들지 않는다', () => {
      for (const [i, hour] of [0, 1, 4].entries()) {
        db.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type) VALUES (?, 's1', ?, 'tool_call', 'Bash', 'tool')`, [`r${i}`, BASE + hour * HOUR]);
        fail(`f${i}`, 's1', BASE + hour * HOUR + MIN, 'Bash');
      }
      fail('f3', 's1', BASE + 4 * HOUR + MIN, 'Bash');
      drain();
      deleteOldData(db, CUT);
      drain();
      expect(getProjectToolStats(db, null, BASE)[0]).toMatchObject({ call_count: 3, error_count: 4 });
      expect(getProjectToolStats(db, null)[0]).toMatchObject({ call_count: 1, error_count: 2 });
      expect(getStripStats(db, BASE).error_rate).toBeCloseTo(2 / 3, 4);
      expect(getStripStats(db).error_rate).toBeCloseTo(2 / 3, 4);
    });

    it('시작이 없으면 원본이 남은 기간만 센다', () => {
      churn(rng(9), 300, 'a');
      drain();
      deleteOldData(db, CUT);
      drain();
      const all = (): unknown[] => getProjectToolStats(db, null).sort((a, b) => a.tool_name.localeCompare(b.tool_name));
      const summed = all();
      db.run('UPDATE metadata SET key = ? WHERE key = ?', ['off', TOOL_CALLS_COVERED_KEY]);
      expect(all()).toEqual(summed);
    });
  });

  it('세션의 프로젝트가 바뀌면 센 시간도 바뀐 프로젝트에만 든다', () => {
    churn(rng(10), 300, 'a');
    drain();
    db.run(`UPDATE sessions SET project_name = 'moved' WHERE id = 's1'`);
    expect(getProjectToolStats(db, 'p')).toEqual([]);
    expect(getProjectToolStats(db, 'moved').length).toBeGreaterThan(0);
  });

  it('끝나지 않은 지금 시간은 세지 않고 남겨 둔다', () => {
    const now = Date.now();
    db.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type, duration_ms) VALUES ('x', 's1', ?, 'tool_call', 'Bash', 'tool', 5)`, [now]);
    expect(drainRecountQueue(db, [TOOL_HOURS_RECOUNT])).toBe(0);
    expect(marks()).toBe(1);
    expect(getProjectToolStats(db, null)[0]).toMatchObject({ tool_name: 'Bash', call_count: 1, p95_duration_ms: 5 });
  });
});
