/**
 * turn-snapshot.test.ts — 원본 정리 전에 턴 단위 히트 요약을 찍어 365일 남긴다(5.1 E4).
 *  - 첫 실행은 보존 기간 전체(백필), 그 뒤로는 마지막 스냅숏 끝에서 하루 겹쳐 다시 판정(멱등 upsert).
 *  - 원본(requests)이 정리돼도 요약은 남는다.
 *  - 규칙 파일을 읽지 못한 실행은 표지를 옮기지 않아 다음 실행이 같은 구간을 바로잡는다.
 *  - 유지보수가 며칠 못 돌아도(앱·서버 꺼짐) 마지막 스냅숏 이후 묶음을 빠뜨리지 않는다.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, deleteOldData, getMetadata, listTurnHitSummary, setMetadata, upsertTurnHitSummary, type TurnHitSummaryRow } from '@spyglass/storage';
import { judgeAgainIfDropped, snapshotTurnHits, TURN_SNAPSHOT_BACKFILL_KEY, TURN_SNAPSHOT_TO_KEY } from '../docs-health/turn-snapshot';

const DAY = 86_400_000;
const NOW = Date.now();
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-turn-snap-')));
const ROOT = join(TMP, 'hub');
let db: SpyglassDatabase;
let seq = 0;
const req = (turn: string, at: number, p: Record<string, unknown>, target = db): void => {
  seq += 1;
  createRequest(target.instance, { id: `r${seq}`, session_id: 's1', turn_id: turn, timestamp: at, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
};
const prompt = (turn: string, at: number, target = db) => req(turn, at, { type: 'prompt', payload: JSON.stringify({ prompt: '커밋', cwd: ROOT }) }, target);
const bash = (turn: string, at: number, command: string, target = db) => req(turn, at + 10, {
  type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
  payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }),
}, target);
const openDb = (name: string): SpyglassDatabase => {
  const d = new SpyglassDatabase({ dbPath: join(TMP, name), autoInit: true });
  d.instance.query('INSERT INTO meta_documents (type, name, source, source_root) VALUES (?, ?, ?, ?)').run('skill', 'commit', 'projectSettings', ROOT);
  createSession(d.instance, { id: 's1', project_name: 'hub', started_at: NOW - 20 * DAY });
  return d;
};

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  db = openDb('test.db');
  prompt('OLD', NOW - 10 * DAY); bash('OLD', NOW - 10 * DAY, 'git commit -m old');  // 겹침(하루)보다 오래됨
  prompt('NEW', NOW - DAY / 2); bash('NEW', NOW - DAY / 2, 'git commit -m new');
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('snapshotTurnHits', () => {
  it('첫 실행은 보존 기간 전체를 판정해 넣고 백필 완료를 남긴다', async () => {
    const r = await snapshotTurnHits(db.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
    expect(r.backfill).toBe(true);
    const rows = listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW });
    expect(rows.map((x) => [x.turn_id, x.verdict, x.doc])).toEqual([['OLD', 'manual', 'commit'], ['NEW', 'manual', 'commit']]);
    expect(getMetadata(db.instance, TURN_SNAPSHOT_BACKFILL_KEY)).not.toBeNull();
  });

  it('다음 실행은 마지막 스냅숏 끝에서 하루 겹쳐 다시 판정한다(같은 묶음은 한 행 — 멱등)', async () => {
    const r = await snapshotTurnHits(db.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
    expect(r).toMatchObject({ backfill: false, rows: 1 });
    expect(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW })).toHaveLength(2);
  });

  it('요약 발췌는 규칙에 맞은 명령 조각뿐이다 — 프롬프트에 붙은 도구 알림이 들어가지 않는다(5.1 조건 1)', async () => {
    const d = openDb('notice.db');
    try {
      const at = NOW - DAY / 3;
      req('N1', at, {
        type: 'prompt',
        payload: JSON.stringify({ prompt: '커밋해 줘 You have 1 orchestration message. Run `orca orchestration check --terminal t`.', cwd: ROOT }),
      }, d);
      bash('N1', at, 'git commit -m notice', d);
      await snapshotTurnHits(d.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
      const rows = listTurnHitSummary(d.instance, { fromTs: 0, toTs: NOW });
      expect(rows.map((x) => [x.turn_id, x.verdict, x.excerpt])).toEqual([['N1', 'manual', 'git commit -m notice']]);
    } finally {
      d.close();
    }
  });

  it('원본이 정리돼도 요약은 남는다', () => {
    deleteOldData(db.instance, NOW + DAY);
    expect(db.instance.query('SELECT COUNT(*) n FROM requests').get()).toEqual({ n: 0 });
    expect(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW })).toHaveLength(2);
  });

  it('유지보수가 3일 넘게 못 돌아도 마지막 스냅숏 이후 묶음을 찍는다', async () => {
    // 백필 T0 → 앱 꺼짐 → 5일 뒤 다시 돎. 그 사이(T0+1일) 묶음은 옛 '최근 2일 고정' 범위 밖이지만 원본은 아직 남아 있다.
    const gap = openDb('gap.db');
    const t0 = NOW - 5 * DAY;
    try {
      prompt('BEFORE', t0 - DAY, gap); bash('BEFORE', t0 - DAY, 'git commit -m before', gap);
      await snapshotTurnHits(gap.instance, { now: t0, retentionCutoff: t0 - 30 * DAY });
      prompt('GAP', t0 + DAY, gap); bash('GAP', t0 + DAY, 'git commit -m gap', gap);
      await snapshotTurnHits(gap.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
      expect(listTurnHitSummary(gap.instance, { fromTs: 0, toTs: NOW }).map((x) => x.turn_id)).toEqual(['BEFORE', 'GAP']);
    } finally {
      gap.close();
    }
  });

  it('다시 판정하는 범위는 보존 경계 아래로 내려가지 않는다', async () => {
    // 마지막 스냅숏이 보존 기간보다 오래전이면 경계부터(이미 정리된 구간을 다시 읽지 않는다).
    const old = openDb('old.db');
    try {
      await snapshotTurnHits(old.instance, { now: NOW - 60 * DAY, retentionCutoff: NOW - 90 * DAY });
      prompt('IN', NOW - 10 * DAY, old); bash('IN', NOW - 10 * DAY, 'git commit -m in', old);
      const r = await snapshotTurnHits(old.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
      expect(r.from).toBe(NOW - 30 * DAY);
      expect(listTurnHitSummary(old.instance, { fromTs: 0, toTs: NOW }).map((x) => x.turn_id)).toEqual(['IN']);
    } finally {
      old.close();
    }
  });

  it('읽지 못한 규칙이 있으면 저장만 하고 표지를 옮기지 않아, 다음 실행이 같은 구간을 다시 판정해 모두 바로잡는다', async () => {
    const root = join(TMP, 'unread');
    const file = join(root, 'CLAUDE.md');
    mkdirSync(join(root, '.git'), { recursive: true });
    mkdirSync(join(root, '.claude/rules'), { recursive: true });
    writeFileSync(file, '- 배포는 `Skill("ship")` 로 합니다. `fly deploy` 를 직접 실행하지 않습니다.\n- 커밋은 `Skill("commit")` 로 합니다. `git push` 를 직접 실행하지 않습니다.\n');
    writeFileSync(join(root, '.claude/rules/a.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
    const at = NOW - 10 * DAY; // 겹침(하루)보다 오래됨
    const open = (name: string): SpyglassDatabase => {
      const d = openDb(name);
      d.instance.query('UPDATE meta_documents SET source_root = ?').run(root);
      d.instance.query('INSERT INTO meta_documents (type, name, source, source_root) VALUES (?, ?, ?, ?)').run('skill', 'ship', 'projectSettings', root);
      const turn = (id: string, t: number, origin: string, ...commands: Array<[string, string | undefined]>) => {
        req(id, t, { type: 'prompt', prompt_origin: origin, payload: JSON.stringify({ prompt: '해 줘', cwd: root }) }, d);
        commands.forEach(([command, cwd], i) => req(id, t + 10 + i, {
          type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command, payload: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }),
        }, d));
      };
      turn('MISS', at, 'human', ['fly deploy', root]);                                  // 새로 생길 놓침
      turn('CHANGE', at + 1000, 'human', ['git commit -m x', undefined], ['git push', root]); // 보류 → 놓침
      turn('HELD', at + 2000, 'unknown', ['fly deploy', root]);                         // 규칙과 엮이지 않은 묶음 → 문서 보류
      return d;
    };
    const rowsOf = (d: SpyglassDatabase) => listTurnHitSummary(d.instance, { fromTs: 0, toTs: NOW }).map((r) => [r.turn_id, r.doc, r.verdict, r.excerpt]);
    const marks = (d: SpyglassDatabase) => [TURN_SNAPSHOT_BACKFILL_KEY, TURN_SNAPSHOT_TO_KEY].map((k) => getMetadata(d.instance, k));
    const snap = (d: SpyglassDatabase, now: number) => snapshotTurnHits(d.instance, { now, retentionCutoff: now - 30 * DAY });
    const FULL = [['MISS', 'ship', 'manual', 'fly deploy'], ['CHANGE', 'commit', 'manual', 'git push'], ['HELD', 'ship', 'held', null]];
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const first = open('unread.db');
    const later = open('unread-later.db');
    const T0 = NOW - 20 * DAY;
    setMetadata(later.instance, TURN_SNAPSHOT_BACKFILL_KEY, String(T0));
    setMetadata(later.instance, TURN_SNAPSHOT_TO_KEY, String(T0));
    chmodSync(file, 0);
    try {
      for (const d of [first, later]) {
        const before = marks(d);
        warn.mockClear();
        await snap(d, NOW - DAY);
        expect(rowsOf(d)).toEqual([['CHANGE', 'commit', 'held', null], ['HELD', '', 'held', null]]);
        expect(marks(d)).toEqual(before);
        expect(warn.mock.calls.filter(([m]) => String(m).includes('turn hit summary'))).toHaveLength(1);
      }
      expect(marks(first)).toEqual([null, null]);
      chmodSync(file, 0o644);
      warn.mockClear();
      expect(await snap(first, NOW)).toMatchObject({ backfill: true, from: NOW - 30 * DAY });
      expect(await snap(later, NOW)).toMatchObject({ backfill: false, from: T0 - DAY });
      for (const d of [first, later]) expect(rowsOf(d)).toEqual(FULL);
      expect(marks(first)).toEqual([String(NOW), String(NOW)]);
      expect(marks(later)).toEqual([String(T0), String(NOW)]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      chmodSync(file, 0o644);
      warn.mockRestore();
      first.close();
      later.close();
    }
  });
});

describe('세는 규칙이 바뀐 뒤(Migration 105)', () => {
  // 원본은 30일까지만 남아 그보다 오래된 판정은 다시 할 수 없다. 저장된 줄만으로 맞춘다.
  const OLD = NOW - 60 * DAY;
  const line = (session_id: string, turn_id: string, day: number, verdict: TurnHitSummaryRow['verdict'], doc = 'commit'): TurnHitSummaryRow =>
    ({ session_id, turn_id, turn_at: OLD + day * DAY, origin: 'human', doc, kind: 'skill', verdict, excerpt: verdict === 'manual' ? 'git commit' : null });
  const stored = (d: SpyglassDatabase): Record<string, string> => Object.fromEntries(listTurnHitSummary(d.instance, { fromTs: 0, toTs: NOW }).map((r) => [r.turn_id, r.held_why ?? r.verdict]));
  /** 명령 조각은 원본이 지워지면 여기에만 남는다. */
  const excerpts = (d: SpyglassDatabase) => listTurnHitSummary(d.instance, { fromTs: 0, toTs: NOW }).filter((r) => r.excerpt !== null).map((r) => r.turn_id).sort();
  const missedByDay = (d: SpyglassDatabase) => (d.instance.query("SELECT docs_missed AS n FROM day_totals WHERE project_name = ? ORDER BY day").all('') as Array<{ n: number }>).map((r) => r.n);
  const WANT = { A1: 'called', A2: 'compacted', A3: 'guided', A4: 'compacted', B1: 'manual', B2: 'called', B3: 'compacted', C1: 'manual', D1: 'broad' };

  /** 옛 규칙으로 찍어 둔 DB. 날마다의 수도 그때 것이다. */
  const before = (name: string): SpyglassDatabase => {
    const d = openDb(name);
    createSession(d.instance, { id: 's2', project_name: 'hub', started_at: OLD });
    upsertTurnHitSummary(d.instance, [
      line('s1', 'A1', 0, 'called'), line('s1', 'A2', 1, 'manual'), line('s1', 'A3', 2, 'guided'), line('s1', 'A4', 3, 'manual'),
      line('s2', 'B1', 0, 'manual'), line('s2', 'B2', 1, 'called'), line('s2', 'B3', 2, 'manual'),
      line('s3', 'C1', 1, 'manual'), // 다른 대화에서 부른 것은 부른 것이 아니다
      line('s3', 'D1', 3, 'manual', 'notify'), // 명령 이름 하나뿐인 규칙
    ], OLD);
    const insert = d.instance.query("INSERT INTO day_totals (day, project_name, weight, weight_mine, weight_worker, models, talks, talks_mine, talks_worker, docs_missed, tz, updated_at) VALUES (?, ?, 1, 1, 0, '{}', 1, 1, 0, ?, 'x', 0)");
    const day = (n: number) => { const t = new Date(OLD + n * DAY); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
    [1, 2, 1, 2].forEach((n, i) => { insert.run(day(i), '', n); insert.run(day(i), 'hub', n); });
    return d;
  };

  beforeAll(() => writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n- 알림은 `Skill("notify")` 로만 하고 `curl` 을 직접 부르지 않습니다.\n'));

  it('앞서 부른 적이 있는 놓침은 보류로, 넓은 규칙의 것도 보류로 바꾸고, 날마다의 수도 맞춘다. 줄은 지우지 않고 두 번 해도 같다', async () => {
    const d = before('again.db');
    const kept = excerpts(d);
    try {
      await judgeAgainIfDropped(d.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
      expect(stored(d)).toEqual(WANT);
      expect(excerpts(d)).toEqual(kept);
      expect(missedByDay(d)).toEqual([1, 1, 0, 0]);
      expect(d.instance.query("SELECT SUM(docs_missed) n FROM day_totals WHERE project_name = 'hub'").get()).toEqual({ n: 1 });
      const at = getMetadata(d.instance, TURN_SNAPSHOT_TO_KEY);
      await judgeAgainIfDropped(d.instance, { now: NOW + 1, retentionCutoff: NOW - 30 * DAY });
      expect(getMetadata(d.instance, TURN_SNAPSHOT_TO_KEY)).toBe(at);
      d.instance.query("DELETE FROM metadata WHERE key LIKE 'turn_hit_summary.%'").run();
      await judgeAgainIfDropped(d.instance, { now: NOW + 2, retentionCutoff: NOW - 30 * DAY });
      expect([stored(d), missedByDay(d), excerpts(d)]).toEqual([WANT, [1, 1, 0, 0], kept]);
    } finally {
      d.close();
    }
  });

  it('도중에 끊기면 표지가 없어 다음에 처음부터 다시 한다', async () => {
    const d = before('cut.db');
    try {
      d.instance.run("CREATE TRIGGER cut BEFORE INSERT ON metadata WHEN NEW.key = 'turn_hit_summary.snapshot_to' BEGIN SELECT RAISE(ABORT, 'cut'); END");
      await expect(judgeAgainIfDropped(d.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY })).rejects.toThrow('cut');
      expect(getMetadata(d.instance, TURN_SNAPSHOT_BACKFILL_KEY)).toBeNull();
      expect(missedByDay(d)).toEqual([1, 2, 1, 2]);
      d.instance.run('DROP TRIGGER cut');
      await judgeAgainIfDropped(d.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
      expect([stored(d), missedByDay(d)]).toEqual([WANT, [1, 1, 0, 0]]);
    } finally {
      d.close();
    }
  });

  it('저장된 판정이 없거나 표지가 있으면 아무것도 하지 않는다. 함께 부르면 한 번만 돈다', async () => {
    const d = openDb('fresh.db');
    try {
      await judgeAgainIfDropped(d.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
      expect(getMetadata(d.instance, TURN_SNAPSHOT_TO_KEY)).toBeNull();
      const opts = { now: NOW, retentionCutoff: NOW - 30 * DAY };
      const first = snapshotTurnHits(d.instance, opts);
      expect(snapshotTurnHits(d.instance, opts)).toBe(first);
      await first;
      const next = snapshotTurnHits(d.instance, opts);
      expect(next).not.toBe(first);
      await next;
    } finally {
      d.close();
    }
  });
});
