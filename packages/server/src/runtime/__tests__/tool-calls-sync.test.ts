/** 좁은 사본(tool_calls) 채우기와 하루 한 번 대조 — 끝까지 가고, 잠겨 있으면 풀린 뒤 이어 하고, 서버가 멈추면 그친다. */

import { describe, it, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { SpyglassDatabase } from '@spyglass/storage';
import { checkRanges, startToolCallsSync } from '../tool-calls-sync';

let dir: string;
let db: SpyglassDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tool-calls-'));
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db') });
  db.instance.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s', 'p', 1)`);
  for (let i = 1; i <= 50; i++) {
    db.instance.run(`INSERT INTO requests (id, session_id, timestamp, type, tool_name, event_type) VALUES (?, 's', ?, 'tool_call', 'Bash', 'tool')`, [`r${i}`, i]);
  }
  db.instance.exec(`DELETE FROM tool_calls; DELETE FROM metadata WHERE key = 'tool_calls_covered_from'; PRAGMA busy_timeout = 0`);
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const copied = (): number => (db.instance.query('SELECT COUNT(*) AS n FROM tool_calls').get() as { n: number }).n;
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !ok(); i++) await Bun.sleep(5);
  expect(ok()).toBe(true);
};
const covered = (): unknown => db.instance.query(`SELECT value FROM metadata WHERE key = 'tool_calls_covered_from'`).get();

describe('startToolCallsSync — 채우기', () => {
  it('부른 자리에서는 아무것도 하지 않고, 뒤에서 끝까지 채운다', async () => {
    startToolCallsSync(db.instance, () => true, { stepMs: 1, stepRows: 7 });
    expect(copied()).toBe(0);
    await until(() => copied() === 50);
    await until(() => JSON.stringify(covered()) === '{"value":"0"}');
  });

  it('다른 연결이 쓰기 잠금을 잡고 있으면 한 번만 알리고, 풀린 뒤 이어 채운다', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const other = new Database(join(dir, 'a.db'));
    try {
      other.exec('BEGIN IMMEDIATE');
      startToolCallsSync(db.instance, () => true, { stepMs: 1, retryMs: 5, stepRows: 7 });
      await Bun.sleep(60);
      expect(copied()).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      other.exec('COMMIT');
      await until(() => copied() === 50);
    } finally { other.close(); warn.mockRestore(); }
  });

  it('서버가 멈추면 그친다', async () => {
    let current = true;
    startToolCallsSync(db.instance, () => current, { stepMs: 1, stepRows: 1 });
    await until(() => copied() > 0);
    current = false;
    const n = copied();
    await Bun.sleep(40);
    expect(copied()).toBe(n);
    expect(n).toBeLessThan(50);
  });
});

describe('startToolCallsSync — 하루 한 번 대조', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const opts = { stepMs: 1, stepRows: 7, firstCheckMs: 1, checkEveryMs: 5 };
  const checked = (): { day: string; mismatched: number } | null => {
    const r = db.instance.query(`SELECT value FROM metadata WHERE key = 'tool_calls_checked'`).get() as { value: string } | null;
    return r && JSON.parse(r.value);
  };
  /** 행을 최근 하루 안으로 옮긴다. */
  const makeRecent = (): void => {
    db.instance.run('UPDATE requests SET timestamp = timestamp + ?', [Date.now() - 60_000]);
  };

  it('트리거를 거치지 않고 어긋난 행을 고치고 몇 건인지 남긴다. 그날은 다시 보지 않는다', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      makeRecent();
      db.instance.run(`DELETE FROM metadata WHERE key = 'tool_calls_covered_from'`);
      startToolCallsSync(db.instance, () => true, { ...opts, firstCheckMs: 60 });
      // 행 수로 기다리지 않는다 — makeRecent 의 UPDATE 가 트리거로 이미 50행을 넣어, 채우기가 도는 중에 아래를 망가뜨리면 채우기가 지운 행을 되살린다.
      await until(() => JSON.stringify(covered()) === '{"value":"0"}');
      db.instance.run(`DELETE FROM tool_calls WHERE id IN ('r3', 'r40')`);
      db.instance.run(`UPDATE tool_calls SET duration_ms = 999 WHERE id = 'r10'`);
      db.instance.run(`INSERT INTO tool_calls (timestamp, id) VALUES (?, 'ghost')`, [Date.now() - 1000]);
      await until(() => checked() !== null);
      expect(checked()).toMatchObject({ day: new Date().toISOString().slice(0, 10), mismatched: 4 });
      expect(copied()).toBe(50);
      expect(db.instance.query(`SELECT COUNT(*) AS n FROM tool_calls WHERE duration_ms = 999 OR id = 'ghost'`).get()).toEqual({ n: 0 });
      expect(warn).toHaveBeenCalledTimes(1);

      db.instance.run(`DELETE FROM tool_calls WHERE id = 'r3'`);
      await Bun.sleep(40);
      expect(copied()).toBe(49);
      // 날이 바뀌면 다시 본다.
      db.instance.run(`UPDATE metadata SET value = '{"day":"2000-01-01"}' WHERE key = 'tool_calls_checked'`);
      await until(() => copied() === 50);
    } finally { warn.mockRestore(); }
  });

  it('최근 하루와, 날마다 돌아가며 지난 하루를 본다. 기록이 있는 날을 모두 거친다', () => {
    const now = 1_000 * DAY;
    db.instance.run('UPDATE requests SET timestamp = ?', [now - 5 * DAY]);
    expect(checkRanges(db.instance, now)).toEqual([{ from: now - DAY, to: now }]);
    // 기록이 5일 전부터면, 닷새 동안 0~4일 전을 한 번씩 본다(기록도 하루씩 따라 옮긴다).
    const seen: number[] = [];
    for (let d = 0; d < 5; d++) {
      const at = now + d * DAY;
      db.instance.run('UPDATE requests SET timestamp = ?', [at - 5 * DAY]);
      const last = checkRanges(db.instance, at).at(-1)!;
      seen.push((at - last.to) / DAY);
    }
    expect(seen.sort()).toEqual([0, 1, 2, 3, 4]);
    db.instance.run('DELETE FROM requests');
    expect(checkRanges(db.instance, now)).toEqual([]);
  });
});
