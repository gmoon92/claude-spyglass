/**
 * archiveProxyBodies — proxy 본문 조각만 Archive 로 옮기는 기본 경로 회귀 가드.
 *
 *  1) 옮긴 뒤에도 원문 재조립 결과가 원본과 같다(같은 날 파일에 추가한 뒤에도)
 *  2) Hot 요청이 함께 쓰는 조각은 DB 에 남고 ref_count 가 정확하다 / 옮긴 요청만 쓰던 조각은 지워진다
 *  3) 보존 기간 정리가 옮긴 행의 참조를 다시 빼지 않는다(공유 조각 보존)
 *  4) 암호화 키가 있으면 Archive 파일에 평문이 없다
 *  5) 재실행 멱등
 *  6) 보존 기간이 지나면 파일·인덱스가 함께 정리된다
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../migrator';
import { createProxyRequest } from '../queries/proxy';
import { reconstructProxyPayloadText, MANIFEST_CHUNKS } from '../queries/proxy-payload';
import { deleteOldData } from '../queries/session/retention';
import { joinConversation, splitConversation, SqliteArtifactStore } from '../artifacts';
import { archiveProxyBodies, loadArchivedProxyChunks, MANIFEST_ARCHIVED } from '../archive/archive-proxy-bodies';
import { FileArchiveStore } from '../archive/archive-store';
import { deleteExpiredArchive } from '../archive/archive-retention';
import { generateKey } from '../crypto';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 1, 12); // 오래된 요청
const T1 = T0 + 10 * DAY;             // 최근 요청

let dir: string;
let db: Database;
let store: FileArchiveStore;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-archive-bodies-'));
  db = new Database(join(dir, 'spyglass.db'));
  runMigrations(db);
  store = new FileArchiveStore(join(dir, 'archive'));
});
afterEach(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

function body(turns: number, tag = ''): string {
  const messages = Array.from({ length: turns }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${tag}턴 ${i} 본문` }));
  return JSON.stringify({ model: 'claude-opus-5-5', system: [{ type: 'text', text: 'You are Claude Code' }], messages, tools: [{ name: 'Read' }] });
}
function seed(id: string, ts: number, text: string, key: Buffer | null = null): void {
  createProxyRequest(db, { id, timestamp: ts, method: 'POST', path: '/v1/messages', session_id: 's1', payload_manifest_algo: MANIFEST_CHUNKS });
  const sp = splitConversation(text)!;
  const art = new SqliteArtifactStore(db, ts, { key });
  const ids = sp.chunks.map((c) => art.store(new TextEncoder().encode(c)).id);
  db.run("UPDATE proxy_requests SET payload_manifest = ?, payload_manifest_algo = 'chunks/v2' WHERE id = ?", [ids.join(','), id]);
}
const row = (id: string) => db.query('SELECT * FROM proxy_requests WHERE id = ?').get(id) as never;
const text = (id: string) => reconstructProxyPayloadText(db, row(id));
const artifacts = () => (db.query('SELECT COUNT(*) AS n FROM artifacts').get() as { n: number }).n;

describe('archiveProxyBodies', () => {
  test('옮긴 요청도 원문이 같고, 공유 조각은 남고, 옮긴 요청만 쓰던 조각은 지워진다', () => {
    seed('old', T0, body(4, 'old-'));       // 오래된 요청만 쓰는 조각 다수
    seed('new', T1, body(6));               // 최근 요청
    seed('old2', T0 + 1000, body(6));       // 최근 요청과 조각 공유
    const before = artifacts();

    const r = archiveProxyBodies(db, { beforeTs: T0 + DAY, store });
    expect(r.requests).toBe(2);
    expect((row('old') as { payload_manifest_algo: string }).payload_manifest_algo).toBe(MANIFEST_ARCHIVED);

    expect(JSON.parse(text('old').text!)).toEqual(JSON.parse(body(4, 'old-')));
    expect(JSON.parse(text('old2').text!)).toEqual(JSON.parse(body(6)));
    expect(JSON.parse(text('new').text!)).toEqual(JSON.parse(body(6)));
    expect(artifacts()).toBeLessThan(before);
    // 남은 조각의 ref_count 는 Hot 요청('new')의 참조만 남는다
    expect(db.query('SELECT MIN(ref_count) AS lo, MAX(ref_count) AS hi FROM artifacts').get()).toEqual({ lo: 1, hi: 1 });
  });

  test('보존 기간 정리가 옮긴 행의 참조를 다시 빼지 않는다', () => {
    seed('old', T0, body(6));
    seed('new', T1, body(6)); // 같은 조각 공유
    archiveProxyBodies(db, { beforeTs: T0 + DAY, store });
    deleteOldData(db, T0 + DAY); // 'old' 행 삭제 — 참조는 이미 옮길 때 뺐다
    expect(JSON.parse(text('new').text!)).toEqual(JSON.parse(body(6)));
    expect(db.query('SELECT MIN(ref_count) AS lo FROM artifacts').get()).toEqual({ lo: 1 });
  });

  test('같은 날 파일에 나중에 더 옮겨도 앞서 옮긴 요청을 읽을 수 있다(읽기 핸들 갱신)', () => {
    seed('a', T0, body(3, 'a-'));
    archiveProxyBodies(db, { beforeTs: T0 + 1, store });
    expect(JSON.parse(text('a').text!)).toEqual(JSON.parse(body(3, 'a-')));
    seed('b', T0 + 1000, body(3, 'b-'));
    archiveProxyBodies(db, { beforeTs: T0 + DAY, store });
    expect(JSON.parse(text('b').text!)).toEqual(JSON.parse(body(3, 'b-')));
    expect(JSON.parse(text('a').text!)).toEqual(JSON.parse(body(3, 'a-')));
    expect(readdirSync(join(dir, 'archive'))).toHaveLength(1);
  });

  test('암호화 키가 있으면 Archive 파일에 평문이 없다', () => {
    const key = generateKey();
    seed('enc', T0, body(4, '비밀문구-'), key);
    archiveProxyBodies(db, { beforeTs: T0 + DAY, store });
    const file = readdirSync(join(dir, 'archive'))[0];
    expect(file.endsWith('.proxy_bodies.db')).toBe(true);
    const raw = readFileSync(join(dir, 'archive', file)).toString('latin1');
    expect(raw).not.toContain(Buffer.from('비밀문구').toString('latin1'));
    // 같은 키로는 원문이 그대로 복원된다
    const chunks = loadArchivedProxyChunks(db, store, 'enc', key).map((b) => new TextDecoder().decode(b));
    expect(JSON.parse(joinConversation(chunks))).toEqual(JSON.parse(body(4, '비밀문구-')));
  });

  test('재실행 멱등 — 이미 옮긴 행은 대상이 아니다', () => {
    seed('old', T0, body(4));
    archiveProxyBodies(db, { beforeTs: T0 + DAY, store });
    expect(archiveProxyBodies(db, { beforeTs: T0 + DAY, store })).toEqual({ requests: 0, chunksWritten: 0, chunksFreed: 0 });
  });

  test('보존 기간이 지나면 파일과 인덱스가 함께 정리된다', () => {
    seed('old', T0, body(4));
    archiveProxyBodies(db, { beforeTs: T0 + DAY, store });
    expect(readdirSync(join(dir, 'archive'))).toHaveLength(1);
    // 일일 정리(deleteOldData)가 행 삭제와 함께 같은 폴더의 만료 Archive 파일·인덱스도 지운다.
    deleteOldData(db, T0 + DAY);
    expect(readdirSync(join(dir, 'archive'))).toHaveLength(0);
    expect(deleteExpiredArchive(db, T0 + DAY, store).filesDeleted).toBe(0); // 남은 것 없음
    expect(db.query('SELECT COUNT(*) AS n FROM archive_index').get()).toEqual({ n: 0 });
  });
});
