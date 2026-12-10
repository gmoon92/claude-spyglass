/**
 * Migration 074(조각 목록 → payload_manifest) · 075(system_reminder → CAS) 회귀 가드.
 *
 * 고정하는 것:
 *  - 074: 예전 형식(proxy_request_chunks + 'chunks/v1')을 v2 manifest 로 옮겨도 재조립 결과가 원본과 같다
 *  - 074 재실행(버전이 뒤로 밀린 DB 복구 경로)이 id·manifest 를 바꾸지 않는다 — 데이터 손상 방지
 *  - artifact id 는 GC 로 지워진 값도 재사용하지 않는다(캐시·manifest 오염 방지)
 *  - 075: reminder 는 CAS 에 한 번만, 원문 컬럼은 비어 있고 읽을 때 원문이 돌아온다
 *  - 기존 평문 reminder 이관은 1회만, 같은 내용은 같은 artifact 를 쓴다
 *  - retention 이 manifest·reminder 참조를 모두 차감해 고아 artifact 를 지운다
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createProxyRequest, getProxyRequestById } from '../queries/proxy';
import { reconstructProxyPayloadText, storeProxyPayloadChunks, MANIFEST_CHUNKS } from '../queries/proxy-payload';
import { migrateSystemRemindersToCas } from '../queries/system-reminder';
import { deleteOldData } from '../queries/session/retention';
import { SqliteArtifactStore, splitConversation } from '../artifacts';

const enc = new TextEncoder();
const BODY = JSON.stringify({
  model: 'claude-opus-5-5',
  system: [{ type: 'text', text: 'You are Claude Code' }],
  messages: [{ role: 'user', content: '안녕' }, { role: 'assistant', content: '반가워' }, { role: 'user', content: '다시' }],
  tools: [{ name: 'Read' }],
});
const REMINDER = '<system-reminder>\n규칙 '.repeat(300) + '\n</system-reminder>';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

const row = (id: string) => db.query('SELECT * FROM proxy_requests WHERE id = ?').get(id) as never;
// 074 이전 상태로 되돌린다 — migrator 는 `_migrations` 적용 목록으로 판정하므로 user_version 과 함께
//   74 이상 행도 지운다(실제 DB 에서 둘은 같은 트랜잭션으로 움직인다).
const rewindTo73 = () => {
  db.run('DELETE FROM _migrations WHERE version > 73');
  db.run('PRAGMA user_version = 73');
};

function seedV2(id: string, ts = 1000): void {
  createProxyRequest(db, { id, timestamp: ts, method: 'POST', path: '/v1/messages', payload_manifest_algo: MANIFEST_CHUNKS });
  storeProxyPayloadChunks(db, id, splitConversation(BODY)!.chunks, ts);
}

describe('Migration 074 — 조각 목록 이관', () => {
  test('예전 형식(chunks/v1) 데이터를 v2 로 옮겨도 재조립 결과가 같다', () => {
    // 074 이전 상태를 손으로 만든다: 조각은 artifacts 에, 목록은 proxy_request_chunks 에, id 는 비어 있다.
    const store = new SqliteArtifactStore(db, 1000, { key: null });
    const hashes = splitConversation(BODY)!.chunks.map((t) => store.store(enc.encode(t)).hash);
    createProxyRequest(db, { id: 'old', timestamp: 1000, method: 'POST', path: '/v1/messages', payload_manifest_algo: 'chunks/v1' });
    db.run('CREATE TABLE proxy_request_chunks (request_id TEXT NOT NULL, seq INTEGER NOT NULL, chunk_hash TEXT NOT NULL, PRIMARY KEY (request_id, seq))');
    hashes.forEach((h, seq) => db.run('INSERT INTO proxy_request_chunks VALUES (?, ?, ?)', ['old', seq, h]));
    db.run('UPDATE artifacts SET id = NULL');
    rewindTo73();
    runMigrations(db);

    const r = reconstructProxyPayloadText(db, row('old'));
    expect(r.error).toBeNull();
    expect(JSON.parse(r.text!)).toEqual(JSON.parse(BODY));
    expect((row('old') as { payload_manifest_algo: string }).payload_manifest_algo).toBe('chunks/v2');
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'proxy_request_chunks'").get()).toBeNull();
  });

  test('074 재실행이 id·manifest 를 바꾸지 않는다(버전 후퇴 복구 경로)', () => {
    seedV2('a');
    const before = { m: (row('a') as { payload_manifest: string }).payload_manifest, ids: db.query('SELECT id, hash FROM artifacts ORDER BY id').all() };
    rewindTo73();
    runMigrations(db);
    expect((row('a') as { payload_manifest: string }).payload_manifest).toBe(before.m);
    expect(db.query('SELECT id, hash FROM artifacts ORDER BY id').all()).toEqual(before.ids);
    expect(JSON.parse(reconstructProxyPayloadText(db, row('a')).text!)).toEqual(JSON.parse(BODY));
  });

  test('GC 로 지워진 id 는 다시 발급되지 않는다', () => {
    const store = new SqliteArtifactStore(db, 1, { key: null });
    store.store(enc.encode('a'));
    const b = store.store(enc.encode('b'));
    db.run('DELETE FROM artifacts WHERE id = ?', [b.id]);
    const c = store.store(enc.encode('c'));
    expect(c.id).toBeGreaterThan(b.id);
  });

  test('같은 조각은 참조만 늘고 id 가 같다', () => {
    const store = new SqliteArtifactStore(db, 1, { key: null });
    const x = store.store(enc.encode('same'));
    const y = store.store(enc.encode('same'));
    expect(y.id).toBe(x.id);
    expect(db.query('SELECT ref_count FROM artifacts WHERE id = ?').get(x.id)).toEqual({ ref_count: 2 });
  });
});

describe('Migration 075 — system_reminder CAS', () => {
  test('새 행: reminder 는 CAS 에 한 번만, 원문 컬럼은 비고 읽을 때 원문이 돌아온다', () => {
    createProxyRequest(db, { id: 'r1', timestamp: 1, method: 'POST', path: '/v1/messages', system_reminder: REMINDER });
    createProxyRequest(db, { id: 'r2', timestamp: 2, method: 'POST', path: '/v1/messages', system_reminder: REMINDER });
    const raw = db.query('SELECT system_reminder, system_reminder_ref, system_reminder_bytes FROM proxy_requests ORDER BY id').all() as Array<{
      system_reminder: string | null; system_reminder_ref: number; system_reminder_bytes: number;
    }>;
    expect(raw.every((r) => r.system_reminder === null)).toBe(true);
    expect(raw[0].system_reminder_ref).toBe(raw[1].system_reminder_ref);
    expect(raw[0].system_reminder_bytes).toBe(Buffer.byteLength(REMINDER));
    expect(db.query('SELECT ref_count FROM artifacts WHERE id = ?').get(raw[0].system_reminder_ref)).toEqual({ ref_count: 2 });
    expect(getProxyRequestById(db, 'r1')!.system_reminder).toBe(REMINDER);
  });

  test('기존 평문 행 이관은 1회만, 같은 내용은 같은 artifact', () => {
    for (const id of ['p1', 'p2']) {
      db.run("INSERT INTO proxy_requests (id, timestamp, method, path, system_reminder) VALUES (?, 1, 'POST', '/v1/messages', ?)", [id, REMINDER]);
    }
    expect(migrateSystemRemindersToCas(db)).toBe(2);
    expect(migrateSystemRemindersToCas(db)).toBeNull();
    const refs = db.query('SELECT DISTINCT system_reminder_ref AS r FROM proxy_requests').all();
    expect(refs).toHaveLength(1);
    expect(db.query('SELECT COUNT(*) AS n FROM proxy_requests WHERE system_reminder IS NOT NULL').get()).toEqual({ n: 0 });
    expect(getProxyRequestById(db, 'p2')!.system_reminder).toBe(REMINDER);
  });
});

describe('retention — manifest·reminder 참조 차감', () => {
  test('오래된 요청을 지우면 그 요청만 쓰던 조각·reminder artifact 도 사라지고, 공유 조각은 남는다', () => {
    seedV2('old', 1000);
    createProxyRequest(db, { id: 'oldr', timestamp: 1000, method: 'POST', path: '/v1/messages', system_reminder: REMINDER });
    seedV2('new', 5000); // 같은 BODY — 조각 공유
    const before = (db.query('SELECT COUNT(*) AS n FROM artifacts').get() as { n: number }).n;

    deleteOldData(db, 3000);

    expect(getProxyRequestById(db, 'old')).toBeNull();
    const after = (db.query('SELECT COUNT(*) AS n FROM artifacts').get() as { n: number }).n;
    expect(after).toBe(before - 1); // reminder artifact 1개만 사라짐(조각은 'new' 가 공유)
    expect(JSON.parse(reconstructProxyPayloadText(db, row('new')).text!)).toEqual(JSON.parse(BODY));
    expect(db.query('SELECT MIN(ref_count) AS m FROM artifacts').get()).toEqual({ m: 1 });
  });
});
