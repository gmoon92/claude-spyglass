/**
 * turn-snapshot.test.ts — 원본 정리 전에 턴 단위 히트 요약을 찍어 365일 남긴다(5.1 E4).
 *  - 첫 실행은 보존 기간 전체(백필), 그 뒤로는 최근 2일만 다시 판정(멱등 upsert).
 *  - 원본(requests)이 정리돼도 요약은 남는다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, deleteOldData, getMetadata, listTurnHitSummary } from '@spyglass/storage';
import { snapshotTurnHits, TURN_SNAPSHOT_BACKFILL_KEY } from '../docs-health/turn-snapshot';

const DAY = 86_400_000;
const NOW = Date.now();
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-turn-snap-')));
const ROOT = join(TMP, 'hub');
let db: SpyglassDatabase;
let seq = 0;
const req = (turn: string, at: number, p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, { id: `r${seq}`, session_id: 's1', turn_id: turn, timestamp: at, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
};
const prompt = (turn: string, at: number) => req(turn, at, { type: 'prompt', payload: JSON.stringify({ prompt: '커밋', cwd: ROOT }) });
const bash = (turn: string, at: number, command: string) => req(turn, at + 10, {
  type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
  payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }),
});

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  db.instance.query('INSERT INTO meta_documents (type, name, source, source_root) VALUES (?, ?, ?, ?)').run('skill', 'commit', 'projectSettings', ROOT);
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 20 * DAY });
  prompt('OLD', NOW - 10 * DAY); bash('OLD', NOW - 10 * DAY, 'git commit -m old');  // 2일보다 오래됨
  prompt('NEW', NOW - DAY); bash('NEW', NOW - DAY, 'git commit -m new');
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

  it('다음 실행은 최근 2일만 다시 판정한다(같은 묶음은 한 행 — 멱등)', async () => {
    const r = await snapshotTurnHits(db.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
    expect(r).toMatchObject({ backfill: false, rows: 1 });
    expect(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW })).toHaveLength(2);
  });

  it('원본이 정리돼도 요약은 남는다', () => {
    deleteOldData(db.instance, NOW + DAY);
    expect(db.instance.query('SELECT COUNT(*) n FROM requests').get()).toEqual({ n: 0 });
    expect(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW })).toHaveLength(2);
  });
});
