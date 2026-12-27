#!/usr/bin/env bun
/**
 * 오래된 데이터 삭제 스크립트
 * 사용: bun run scripts/delete-old-data.ts [days]
 * 기본값: 30일 전 데이터 삭제
 */

import { resolve } from 'node:path';
import { Database } from 'bun:sqlite';
import { getDefaultDbPath } from '../packages/storage/src/connection';
import { assertLiveDataAllowed } from '../packages/storage/src/runtime/live-data-guard';

const DAYS = parseInt(process.argv[2] || '30', 10);
const beforeTs = Date.now() - DAYS * 24 * 60 * 60 * 1000;
const beforeDate = new Date(beforeTs).toISOString();

console.log(`🗑️  Deleting data older than ${DAYS} days`);
console.log(`   Cutoff: ${beforeDate}`);
console.log(`   Cutoff timestamp: ${beforeTs}`);

const dbPath = getDefaultDbPath();
console.log(`\n📁 Database: ${dbPath}`);

assertLiveDataAllowed(dbPath, resolve(import.meta.dir, '../packages/storage'));
const db = new Database(dbPath);

// 현재 데이터 수 확인
const sessionCount = db.query('SELECT COUNT(*) as count FROM sessions').get() as { count: number };
const requestCount = db.query('SELECT COUNT(*) as count FROM requests').get() as { count: number };
console.log(`\n📊 Current data:`);
console.log(`   sessions: ${sessionCount.count.toLocaleString()}`);
console.log(`   requests: ${requestCount.count.toLocaleString()}`);

// 삭제 대상 확인
const oldSessions = db.query('SELECT COUNT(*) as count FROM sessions WHERE started_at < ?').get(beforeTs) as { count: number };
const oldRequests = db.query('SELECT COUNT(*) as count FROM requests WHERE timestamp < ?').get(beforeTs) as { count: number };
console.log(`\n🎯 To delete (older than ${DAYS} days):`);
console.log(`   sessions: ${oldSessions.count.toLocaleString()}`);
console.log(`   requests: ${oldRequests.count.toLocaleString()}`);

if (oldSessions.count === 0 && oldRequests.count === 0) {
  console.log('\n✅ Nothing to delete.');
  db.close();
  process.exit(0);
}

// 삭제 실행 (외래키 CASCADE로 인해 sessions 삭제 시 연결된 requests도 삭제됨)
console.log('\n⚠️  Starting deletion...');

const deleteSessionsResult = db.run('DELETE FROM sessions WHERE started_at < ?', [beforeTs]);
console.log(`   ✅ Sessions deleted: ${deleteSessionsResult.changes.toLocaleString()}`);

// requests는 세션과 연결되지 않은 고아 데이터만 별도 삭제
const deleteRequestsResult = db.run('DELETE FROM requests WHERE timestamp < ?', [beforeTs]);
console.log(`   ✅ Requests deleted: ${deleteRequestsResult.changes.toLocaleString()}`);

// 삭제 후 데이터 수 확인
const remainingSessions = db.query('SELECT COUNT(*) as count FROM sessions').get() as { count: number };
const remainingRequests = db.query('SELECT COUNT(*) as count FROM requests').get() as { count: number };
console.log(`\n📊 Remaining:`);
console.log(`   sessions: ${remainingSessions.count.toLocaleString()}`);
console.log(`   requests: ${remainingRequests.count.toLocaleString()}`);

// WAL 체크포인트
db.run('PRAGMA wal_checkpoint(TRUNCATE);');

db.close();
console.log('\n✨ Done!');
