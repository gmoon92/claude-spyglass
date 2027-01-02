/**
 * 첫 화면의 조회가 쓰는 색인. 마이그레이션으로 만들지 않는다 — 켜기 전에 만들면 큰 DB 에서는 그동안 온 훅 기록이 빠진다.
 * 서버가 켜진 뒤 server runtime/index-build.ts 가 하나씩 만든다. 그래서 없거나 일부만 있을 때도 있다:
 * 조회는 색인이 있는지 보고 가리킨다(indexedBy).
 */
import type { Database } from 'bun:sqlite';
import { getMetadata } from './metadata';

export interface FirstScreenIndex {
  name: string;
  table: string;
  columns: string[];
  where?: string;
}

/** 만드는 차례 — 같은 표끼리 붙여 두어 한 번 읽어 둔 표로 이어 만든다. 가장 커서 메모리에 안 남기 쉬운 proxy_requests 는 맨 뒤다. */
export const FIRST_SCREEN_INDEXES: readonly FirstScreenIndex[] = [
  // 하루 그림의 부탁과 도구
  { name: 'idx_requests_human_prompts', table: 'requests', columns: ['timestamp', 'session_id'], where: "type = 'prompt' AND prompt_origin = 'human'" },
  { name: 'idx_requests_prompts', table: 'requests', columns: ['session_id', 'timestamp', 'id', 'prompt_origin', 'turn_id'], where: "type = 'prompt'" },
  { name: 'idx_requests_tool_runs', table: 'requests', columns: ['session_id', 'tool_name', 'timestamp', 'agent_id', 'event_type', 'source', 'duration_ms', 'id'], where: "type = 'tool_call'" },
  { name: 'idx_requests_session_time_type', table: 'requests', columns: ['session_id', 'timestamp', 'type'] },
  // 하루 그림의 막힘과 끝난 부탁, 지금
  { name: 'idx_events_tool_batch', table: 'claude_events', columns: ['session_id', 'agent_id', 'timestamp'], where: "event_type = 'PostToolBatch'" },
  { name: 'idx_events_main_stop', table: 'claude_events', columns: ['timestamp', 'session_id'], where: "event_type = 'Stop' AND agent_id IS NULL" },
  { name: 'idx_events_session_recent', table: 'claude_events', columns: ['session_id', 'timestamp', 'id', 'event_type', 'notification_type', 'agent_id'] },
  // 상태와 한도. rate_limit_json 은 행의 맨 끝 칸이라 색인이 없으면 앞의 큰 칸을 지나가야 닿는다
  { name: 'idx_proxy_requests_limits', table: 'proxy_requests', columns: ['timestamp', 'anthropic_org_id', 'response_time_ms', 'rate_limit_json'], where: 'rate_limit_json IS NOT NULL' },
];

export function hasIndex(db: Database, name: string): boolean {
  return db.query("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(name) !== null;
}

/** 그 색인이 섰으면 그것을, 아직 없으면 마이그레이션이 만든 otherwise 를 가리키는 SQL 조각 — 없는 색인을 가리키면 조회가 실패한다. */
export function indexedBy(db: Database, name: string, otherwise: string): string {
  return `INDEXED BY ${hasIndex(db, name) ? name : otherwise}`;
}

/** 색인을 다 만들지 못한 까닭(metadata). 다 만들면 빈 글이다. */
export const FIRST_SCREEN_LEFT_KEY = 'first_screen_indexes_left';
export type FirstScreenLeft = 'memory' | 'disk' | 'busy' | 'error';

/** 몇 개가 섰고, 다 서지 않았으면 왜인가. left 가 null 인데 made 가 모자라면 아직 만드는 중이다. */
export function getFirstScreenIndexState(db: Database): { made: number; of: number; left: FirstScreenLeft | null } {
  const of = FIRST_SCREEN_INDEXES.length;
  const made = FIRST_SCREEN_INDEXES.filter((index) => hasIndex(db, index.name)).length;
  return { made, of, left: made === of ? null : ((getMetadata(db, FIRST_SCREEN_LEFT_KEY) || null) as FirstScreenLeft | null) };
}

/** 색인에 담을 칸을 표에서 모두 읽어 메모리에 올린다. 읽기라 저장을 막지 않는다. */
export function readForIndex(db: Database, { table, columns }: FirstScreenIndex): void {
  db.query(`SELECT COUNT(*), ${columns.map((c) => `MAX(${c})`).join(', ')} FROM ${table} NOT INDEXED`).get();
}

/** 만드는 동안 다른 연결의 저장이 기다린다. readForIndex 로 표를 읽어 둔 뒤에 부른다. */
export function createIndex(db: Database, { name, table, columns, where }: FirstScreenIndex): void {
  db.run(`CREATE INDEX IF NOT EXISTS ${name} ON ${table}(${columns.join(', ')})${where ? ` WHERE ${where}` : ''}`);
}
