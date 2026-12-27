/**
 * 도구 행의 좁은 사본(tool_calls, Migration 092) — requests 에서 센 값과 늘 같은가.
 *
 * 행이 들어오고, 끝나고, 나중에 고쳐지고, 정리로 지워지는 것을 섞어 가며, 채우기 전·도중·뒤에 견준다.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getAvgPromptDurationMs, getP95DurationMs } from '../queries/request/aggregate-latency';
import { getStripStats } from '../queries/request/aggregate-strip';
import { getProjectToolStats, getToolStats } from '../queries/request/aggregate-tool';
import { backfillToolCalls, checkToolCalls, toolCallSource, TOOL_CALLS_COVERED_KEY } from '../queries/request/tool-calls';
import { getToolCategoryRawCounts } from '../queries/metrics/activity';
import { getMetadata } from '../queries/metadata';
import { resolveProjectScope } from '../queries/project-scope';
import { deleteOldData } from '../queries/session/retention';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'p', 1), ('s2', 'q', 1)`);
});
afterEach(() => db.close());

/** 092 이전 DB 로 되돌린다 — 지난 행이 쌓인 뒤 업데이트한 사용자. */
function dropCopy(): void {
  db.exec(`DROP TABLE tool_calls;
    DROP TRIGGER trg_tool_calls_after_request_insert;
    DROP TRIGGER trg_tool_calls_after_request_update;
    DROP TRIGGER trg_tool_calls_after_request_delete;
    DELETE FROM metadata WHERE key = '${TOOL_CALLS_COVERED_KEY}';
    DELETE FROM _migrations WHERE version = 92;`);
}

/** 화면이 읽는 값 전부. 호출 수가 같은 도구의 순서는 정해져 있지 않아 이름순으로 맞춘다. */
function read(): unknown[] {
  const out: unknown[] = [];
  out.push(getToolCategoryRawCounts(db), getToolCategoryRawCounts(db, 250), getToolCategoryRawCounts(db, 250, 700));
  for (const project of [null, 'p']) {
    out.push(getProjectToolStats(db, project), getProjectToolStats(db, project, 250), getProjectToolStats(db, project, 250, 700));
  }
  for (const scope of [null, resolveProjectScope(db, 'p')]) {
    for (const [from, to] of [[undefined, undefined], [250, undefined], [700, undefined], [250, 700]] as const) {
      out.push(
        getToolStats(db, 100, from, to, scope).sort((a, b) => a.tool_name.localeCompare(b.tool_name)),
        getAvgPromptDurationMs(db, from, to, scope), getP95DurationMs(db, from, to, scope), getStripStats(db, from, to, scope),
      );
    }
  }
  return out;
}

/** 사본을 쓰지 않고 requests 에서 센 값. */
function readFromRequests(): unknown[] {
  const covered = getMetadata(db, TOOL_CALLS_COVERED_KEY);
  db.run(`DELETE FROM metadata WHERE key = ?`, [TOOL_CALLS_COVERED_KEY]);
  const out = read();
  if (covered !== null) db.run(`INSERT INTO metadata (key, value) VALUES (?, ?)`, [TOOL_CALLS_COVERED_KEY, covered]);
  return out;
}

/** 같은 순서를 되풀이하는 난수(mulberry32). */
function rng(seed: number): (n: number) => number {
  let a = seed;
  return (n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
}

/** 운영에서 생기는 쓰기를 섞어 n 번 한다. */
function churn(rand: (n: number) => number, n: number, tag: string): void {
  const pick = (): string | undefined =>
    (db.query('SELECT id FROM requests ORDER BY id LIMIT 1 OFFSET ?').get(rand(Math.max(1, count()))) as { id: string } | null)?.id;
  const count = (): number => (db.query('SELECT COUNT(*) AS n FROM requests').get() as { n: number }).n;
  for (let i = 0; i < n; i++) {
    const id = pick();
    switch (rand(8)) {
      case 0: case 1: case 2: case 3: // 시각이 겹치는 행이 많게 한다 — 채우기 걸음의 경계에 걸리는 경우
        db.run(
          `INSERT INTO requests (id, session_id, timestamp, type, tool_name, tool_detail, event_type, duration_ms, tokens_confidence,
             api_request_id, tokens_input, tokens_output) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [`${tag}${i}`, `s${1 + rand(2)}`, 1 + rand(100) * 10, ['tool_call', 'tool_call', 'tool_call', 'prompt'][rand(4)],
            [null, 'Bash', 'Read', 'Skill'][rand(4)], [null, 'a', 'b'][rand(3)], [null, 'tool', 'pre_tool', 'pre_tool'][rand(4)], rand(5) * 100,
            ['high', 'high', 'low', 'error'][rand(4)], [null, 'r1', 'r2'][rand(3)], rand(3), rand(3)],
        );
        break;
      case 4: case 5: // 도구가 끝남
        if (id) db.run(`UPDATE requests SET event_type = 'tool', duration_ms = ?, tokens_input = ? WHERE id = ? AND type = 'tool_call'`, [rand(900), rand(9), id]);
        break;
      case 6: // 이름이 나중에 고쳐지고 프록시 응답 id 가 나중에 붙음
        if (id) db.run(`UPDATE requests SET api_request_id = ?, tool_detail = ? WHERE id = ?`, [`r${rand(4)}`, ['a', 'c'][rand(2)], id]);
        break;
      default:
        if (id) db.run(`DELETE FROM requests WHERE id = ?`, [id]);
    }
  }
}

describe('tool_calls — requests 에서 센 값과 같다', () => {
  it('새 DB 는 처음부터 사본을 읽는다', () => {
    churn(rng(1), 400, 'a');
    expect(toolCallSource(db).table).toBe('tool_calls');
    expect((read()[0] as unknown[]).length).toBe(3);
    expect(read()).toEqual(readFromRequests());
    // 도구가 아닌 행이 없으면 도구 탭의 전체 토큰도 사본에서 센다.
    db.run(`DELETE FROM requests WHERE type = 'prompt'`);
    expect(read()).toEqual(readFromRequests());
  });

  it('지난 행을 채우기 전·도중·뒤에, 행이 계속 바뀌어도 같다', () => {
    for (const seed of [2, 3, 4]) {
      const rand = rng(seed);
      dropCopy();
      churn(rand, 400, `old${seed}-`);
      runMigrations(db);
      expect(toolCallSource(db, 999).table).toBe('requests');

      let steps = 0;
      const tables = new Set<string>();
      for (let done = false; !done; steps++) {
        churn(rand, 15, `new${seed}-${steps}-`);
        expect(read()).toEqual(readFromRequests());
        tables.add(`${toolCallSource(db, 700).table} ${toolCallSource(db).table}`);
        done = backfillToolCalls(db, 20);
      }
      expect(steps).toBeGreaterThan(5);
      // 최근 기간은 사본, 전체 기간은 requests 인 때를 지났다.
      expect(tables).toContain('tool_calls requests');
      expect(toolCallSource(db).table).toBe('tool_calls');
      churn(rand, 100, `after${seed}-`);
      expect(read()).toEqual(readFromRequests());
      db.run('DELETE FROM requests');
    }
  });

  it('보존 정리가 지운 행은 사본에서도 사라진다', () => {
    churn(rng(5), 400, 'a');
    deleteOldData(db, 500);
    expect(db.query('SELECT MIN(timestamp) >= 500 AS ok FROM tool_calls').get()).toEqual({ ok: 1 });
    expect(read()).toEqual(readFromRequests());
  });

  it('행의 시각이나 종류가 바뀌어도 옛 사본이 남지 않는다', () => {
    db.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type, duration_ms) VALUES ('x', 's1', 10, 'tool_call', 'Bash', 'tool', 5)`);
    db.run(`UPDATE requests SET timestamp = 20 WHERE id = 'x'`);
    expect(db.query('SELECT timestamp, id FROM tool_calls').all()).toEqual([{ timestamp: 20, id: 'x' }]);
    db.run(`UPDATE requests SET type = 'prompt' WHERE id = 'x'`);
    expect(db.query('SELECT COUNT(*) AS n FROM tool_calls').get()).toEqual({ n: 0 });
  });

  it('092 를 다시 돌려도 채운 범위와 행이 그대로다', () => {
    churn(rng(6), 100, 'a');
    const before = read();
    db.run('DELETE FROM _migrations WHERE version = 92');
    runMigrations(db);
    expect(toolCallSource(db).table).toBe('tool_calls');
    expect(read()).toEqual(before);
  });
});

describe('checkToolCalls', () => {
  /** [0, 끝) 을 끝까지 견준다. */
  function checkAll(): number {
    let n = 0;
    for (let upper = 2_000; upper > 0;) {
      const r = checkToolCalls(db, 0, upper, 20);
      n += r.mismatched;
      upper = r.next;
    }
    return n;
  }

  it('트리거가 맞춘 사본은 다른 행이 없다', () => {
    churn(rng(7), 600, 'a');
    expect(checkAll()).toBe(0);
  });

  it('빠진 행, 값이 다른 행, 원본에 없는 행을 세고 고친다', () => {
    churn(rng(8), 600, 'a');
    const ids = (db.query('SELECT id FROM tool_calls ORDER BY timestamp, id').all() as Array<{ id: string }>).map((r) => r.id);
    db.run('DELETE FROM tool_calls WHERE id IN (?, ?)', [ids[0], ids[ids.length - 1]]);
    db.run('UPDATE tool_calls SET tokens_input = NULL WHERE id = ?', [ids[5]]);
    db.run(`INSERT INTO tool_calls (timestamp, id) VALUES (505, 'ghost')`);
    expect(read()).not.toEqual(readFromRequests());
    expect(checkAll()).toBe(4);
    expect(read()).toEqual(readFromRequests());
    expect(checkAll()).toBe(0);
  });
});

describe('도구 탭의 전체 토큰', () => {
  it('도구가 아닌 행이 없으면 사본만 읽고, 옛 기록에 있으면 그 토큰도 센다', () => {
    const ins = (id: string, type: string, tool: string | null, tokens: number): void => {
      db.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, tool_detail, tokens_confidence, tokens_input, api_request_id)
              VALUES (?, 's1', 10, ?, ?, '/secret/path', 'high', ?, ?)`, [id, type, tool, tokens, id]);
    };
    const pct = (): number[] => getProjectToolStats(db, null).map((r) => r.pct_of_total_tokens);
    ins('t', 'tool_call', 'Read', 30);
    expect(pct()).toEqual([100]);
    // 경로는 사본에 남기지 않는다.
    expect(db.query('SELECT tool_detail FROM tool_calls').all()).toEqual([{ tool_detail: null }]);
    ins('p', 'prompt', null, 70);
    expect(pct()).toEqual([30]);
  });
});
