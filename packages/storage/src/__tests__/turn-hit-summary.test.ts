/**
 * turn-hit-summary.test.ts — 턴 단위 히트 요약 365일 보존(5.1 E4, Migration 080).
 * 원본(30일 정리) 뒤에도 히트율 근거(묶음 × 규칙 문서 판정)가 남아야 한다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, closeDatabase, listTurnHitSummary, pruneSummaryTables, upsertTurnHitSummary } from '../index';

const TEST_DB_PATH = join(mkdtempSync(join(tmpdir(), 'spyglass-turn-hit-')), 'test.db');
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
let db: SpyglassDatabase;
const row = (over: Record<string, unknown> = {}) => ({
  session_id: 's1', turn_id: 'T1', turn_at: NOW - DAY, origin: 'human' as const, doc: 'commit', kind: 'skill' as const,
  verdict: 'manual' as const, excerpt: 'git commit -m a', ...over,
});

beforeEach(() => { db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true }); });
afterEach(() => { closeDatabase(); for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch { /* 없으면 무시 */ } } });

describe('turn_hit_summary', () => {
  it('같은 묶음 × 문서는 한 행(멱등) — 다시 넣으면 판정을 갱신한다', () => {
    upsertTurnHitSummary(db.instance, [row()], NOW);
    upsertTurnHitSummary(db.instance, [row({ verdict: 'guided', excerpt: null })], NOW + 1);
    const rows = listTurnHitSummary(db.instance, { fromTs: NOW - 2 * DAY, toTs: NOW });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ verdict: 'guided', excerpt: null, doc: 'commit' });
  });

  it('규칙과 엮이지 않은 묶음 행은 그 묶음에 문서 판정이 생기면 사라진다(다른 묶음 것은 남는다)', () => {
    const unruled = { origin: 'unknown' as const, doc: '', kind: '', verdict: 'held' as const, excerpt: null };
    upsertTurnHitSummary(db.instance, [row(unruled), row({ ...unruled, turn_id: 'T2' })], NOW);
    upsertTurnHitSummary(db.instance, [row({ origin: 'unknown', verdict: 'held', excerpt: null })], NOW + 1);
    expect(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW }).map((r) => [r.turn_id, r.doc])).toEqual([['T1', 'commit'], ['T2', '']]);
  });

  it('발췌는 120자 조각만 저장한다(원문 재저장 금지 CON-031)', () => {
    upsertTurnHitSummary(db.instance, [row({ excerpt: 'x'.repeat(500) })], NOW);
    const [r] = listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW });
    expect(r.excerpt!.length).toBe(120);
  });

  it('요약 보존 기간(365일)이 지난 행은 정리된다', () => {
    upsertTurnHitSummary(db.instance, [row({ turn_id: 'old', turn_at: NOW - 400 * DAY }), row({ turn_id: 'new' })], NOW);
    const out = pruneSummaryTables(db.instance, NOW, 365);
    expect(out.turn_hit_summary).toBe(1);
    expect(listTurnHitSummary(db.instance, { fromTs: 0, toTs: NOW }).map((r) => r.turn_id)).toEqual(['new']);
  });
});
