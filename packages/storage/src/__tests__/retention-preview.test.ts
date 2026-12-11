/**
 * 오래된 기록 정리 미리보기(5.1 B1) — 미리보기 수와 실제 삭제 수가 같다는 계약 + 경계 한 시간 재집계.
 *
 * 화면은 미리보기의 "세션 n개 지우기" 를 단추에 쓰고, 정리 뒤 "세션 n개 지움" 을 보인다. 두 수가 어긋나면
 * 사용자가 정리를 믿지 않는다. 그래서 같은 픽스처에 미리보기 → deleteOldData 를 돌려 수를 맞춘다.
 *
 * @see packages/storage/src/queries/session/retention-preview.ts, retention.ts
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createSession } from '../queries/session/write';
import { createRequest } from '../queries/request/write';
import { createProxyRequest } from '../queries/proxy';
import { storeProxyPayloadChunks, MANIFEST_CHUNKS } from '../queries/proxy-payload';
import { splitConversation } from '../artifacts';
import { deleteOldData } from '../queries/session/retention';
import { previewRetention } from '../queries/session/retention-preview';
import { archiveOldData } from '../archive/migrate-to-archive';
import { FileArchiveStore, getArchiveDir } from '../archive';
import { rebuildStatsHourly } from '../queries/stats/build-aggregate';

const DAY = 86_400_000;
let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-preview-'));
  db = new Database(join(dir, 'test.db'));
  runMigrations(db);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function req(id: string, session: string, ts: number, extra: Record<string, unknown> = {}): void {
  createRequest(db, {
    id, session_id: session, timestamp: ts, type: 'tool_call', tool_name: 'Read', event_type: 'tool',
    tokens_input: 10, tokens_output: 5, tokens_total: 15, ...extra,
  });
}

function casRow(id: string, session: string, ts: number, messages: unknown[]): void {
  const body = JSON.stringify({ system: '공통', messages, tools: [{ name: 'Read' }], model: 'claude' });
  db.transaction(() => {
    createProxyRequest(db, { id, timestamp: ts, method: 'POST', path: '/v1/messages', session_id: session, payload_manifest_algo: MANIFEST_CHUNKS });
    storeProxyPayloadChunks(db, id, splitConversation(body)!.chunks, ts);
  })();
}

const count = (sql: string): number => (db.query(sql).get() as { c: number }).c;

describe('미리보기 = 실제 삭제', () => {
  test('끝난 옛 세션만 지울 수로 세고, 기준 뒤에도 기록이 있는 세션은 남는 수로 센다', () => {
    const cutoff = 30 * DAY;
    createSession(db, { id: 'old-done', project_name: 'p', started_at: 5 * DAY });
    req('r1', 'old-done', 6 * DAY);
    createSession(db, { id: 'old-alive', project_name: 'p', started_at: 5 * DAY }); // 이어서 쓴 세션
    req('r2', 'old-alive', 6 * DAY);
    req('r3', 'old-alive', 31 * DAY);
    createSession(db, { id: 'old-archived', project_name: 'p', started_at: 5 * DAY }); // 보관 자식이 모두 만료
    req('r4', 'old-archived', 7 * DAY);
    archiveOldData(db, { safeArchiveTs: 10 * DAY, store: new FileArchiveStore(getArchiveDir(db)) });
    createSession(db, { id: 'new', project_name: 'p', started_at: 31 * DAY });
    req('r5', 'new', 31 * DAY);

    const p = previewRetention(db, cutoff);
    expect(p.sessions).toBe(2);
    expect(p.kept_sessions).toBe(1);
    expect(p.rows.requests).toBe(0); // r1·r2·r4 는 보관으로 옮겨져 Hot 에 없다 — 지울 것은 만료 보관 파일 둘
    expect(p.oldest_at).toBe(6 * DAY); // 보관 행도 지울 기록이다
    expect(p.expired_archive_files.length).toBe(2); // 6일(r1·r2)·7일(r4) 파일 — 둘 다 모든 행이 기준 전

    expect(deleteOldData(db, cutoff)).toBe(p.sessions);
    expect(count("SELECT COUNT(*) AS c FROM sessions WHERE id IN ('old-alive','new')")).toBe(2);
  });

  test('지울 것이 없으면 0 · null', () => {
    createSession(db, { id: 'new', project_name: 'p', started_at: 31 * DAY });
    req('r1', 'new', 31 * DAY);
    const p = previewRetention(db, 30 * DAY);
    expect(p).toMatchObject({ sessions: 0, kept_sessions: 0, oldest_at: null, estimated_bytes: 0, expired_archive_files: [] });
  });

  test('줄어들 바이트는 지울 요청만 참조하던 조각을 세고, 살아 있는 요청과 함께 쓰는 조각은 세지 않는다', () => {
    const shared = { role: 'user', content: '공유 메시지'.repeat(200) };
    createSession(db, { id: 's', project_name: 'p', started_at: 1 * DAY });
    casRow('old', 's', 2 * DAY, [shared, { role: 'assistant', content: '옛 고유'.repeat(200) }]);
    casRow('new', 's', 40 * DAY, [shared, { role: 'assistant', content: '새 고유'.repeat(200) }]);

    const withShared = previewRetention(db, 30 * DAY).estimated_bytes;
    const exclusiveArtifacts = count(`
      SELECT COALESCE(SUM(LENGTH(stored_bytes)), 0) AS c FROM artifacts
       WHERE ref_count = 1 AND id IN (SELECT CAST(j.value AS INTEGER) FROM proxy_requests p, json_each('[' || p.payload_manifest || ']') j WHERE p.id = 'old')`);
    const sharedArtifact = count(`SELECT COALESCE(MAX(LENGTH(stored_bytes)), 0) AS c FROM artifacts WHERE ref_count = 2`);
    expect(exclusiveArtifacts).toBeGreaterThan(0);
    expect(withShared).toBeGreaterThanOrEqual(exclusiveArtifacts);
    // 공유 조각이 들어갔다면 그 크기만큼 더 커진다 — 들어가지 않았는지 위쪽 경계로 본다.
    const rowBytes = withShared - exclusiveArtifacts;
    expect(rowBytes).toBeLessThan(sharedArtifact + 4096);

    const before = count('SELECT COUNT(*) AS c FROM artifacts');
    deleteOldData(db, 30 * DAY);
    expect(count('SELECT COUNT(*) AS c FROM artifacts')).toBeLessThan(before);
    expect(count('SELECT COUNT(*) AS c FROM artifacts WHERE ref_count = 1')).toBeGreaterThan(0); // 공유 조각은 남음
  });
});

describe('경계 한 시간만 다시 집계(statsRebuild boundary)', () => {
  test('지운 뒤 stats_hourly 가 전체 재집계 결과와 같다', () => {
    const hour = 3_600_000;
    const cutoff = 100 * hour + 30 * 60_000; // 100시 30분 — 그 시간 버킷이 반만 지워진다
    createSession(db, { id: 's', project_name: 'p', started_at: 90 * hour });
    for (let h = 95; h <= 105; h += 1) {
      req(`a${h}`, 's', h * hour + 10 * 60_000);
      req(`b${h}`, 's', h * hour + 50 * 60_000);
    }

    // id·updated_at 은 행을 다시 넣으면 바뀌는 값이라 집계 값만 비교한다.
    const stats = () => db.query(`SELECT hour_ts, model, type, event_type, request_count, tokens_input, tokens_output, tokens_total,
                                         duration_ms_sum, duration_ms_count, tokens_high_count
                                    FROM stats_hourly ORDER BY hour_ts, model, type, event_type`).all();
    deleteOldData(db, cutoff, { statsRebuild: 'boundary' });
    const after = stats();
    rebuildStatsHourly(db, { truncate: true });
    const full = stats();
    expect(after).toEqual(full);
    expect(after.length).toBeGreaterThan(0);
  });
});
