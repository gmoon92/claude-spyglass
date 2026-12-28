/**
 * 곧 지우거나 고칠 행과 그 색인 자리를 쓰기 잠금 밖에서 미리 읽는다.
 *
 * 왜: 지울 때가 된 행은 대개 파일 캐시에 없다. 지우는 트랜잭션이 디스크를 읽으면 그동안 잠금을 쥐고 있어 훅 저장과 프록시 중계가
 *   기다린다(3.4GB DB, 500행에 가운데 값 0.9초). 읽기는 저장을 막지 않는다.
 * 값은 쓰지 않는다 — 페이지를 메모리에 올리는 것이 목적이다. 빠뜨린 것이 있어도 지우기가 느려질 뿐이다.
 *
 * 호출: retention.ts readRowsBefore, archive/archive-proxy-bodies.ts
 */
import type { Database } from 'bun:sqlite';

/** 지우는 표와 시각 칸 — tool_calls 는 requests 의 트리거가 지운다. */
const TABLES = [['requests', 'timestamp'], ['proxy_requests', 'timestamp'], ['claude_events', 'timestamp'], ['tool_calls', 'timestamp'], ['api_calls', 'ts']] as const;

/** 본문이 여러 페이지에 걸친 칸도 끝까지 읽게 한다 — LENGTH 만으로는 BLOB 의 길이를 머리에서 읽고 끝낸다. */
const readAll = (columns: string[]): string => `SUM(${columns.map((c) => `LENGTH(COALESCE(${c}, '') || '')`).join(' + ')})`;

/** 조건에 맞는 행이 표의 색인마다 놓인 자리를 찾아가는 SQL. */
function indexLookups(db: Database, table: string, where: string): string[] {
  const indexes = db.query('SELECT l.name, l.partial, m.sql FROM pragma_index_list(?) l LEFT JOIN sqlite_master m ON m.name = l.name')
    .all(table) as Array<{ name: string; partial: number; sql: string | null }>;
  return indexes.flatMap(({ name, partial, sql }) => {
    const columns = db.query('SELECT cid, name FROM pragma_index_xinfo(?)').all(name) as Array<{ cid: number; name: string | null }>;
    if (columns.some((c) => c.cid === -2)) return []; // 식으로 만든 칸은 이름으로 찾을 수 없다
    const names = columns.map((c) => c.name ?? 'rowid');
    const only = partial ? `(${sql!.slice(sql!.search(/\sWHERE\s/i) + 7)}) AND ` : '';
    return [`SELECT COUNT(*) FROM (SELECT ${names.map((c, i) => `${c} AS k${i}`).join(', ')} FROM ${table} WHERE ${where})
      CROSS JOIN ${table} INDEXED BY ${name} WHERE ${only}${names.map((c, i) => `${table}.${c} IS k${i}`).join(' AND ')}`];
  });
}

function rowsBefore(db: Database, artifactRefs: string): string[] {
  return [
    ...TABLES.map(([table, time]) => {
      const columns = (db.query('SELECT name FROM pragma_table_info(?)').all(table) as Array<{ name: string }>).map((c) => c.name);
      return `SELECT ${readAll(columns)} FROM ${table} WHERE ${time} < ?1`;
    }),
    `SELECT ${readAll(['payload'])} FROM request_payloads WHERE request_id IN (SELECT id FROM requests WHERE timestamp < ?1)`,
    `SELECT ${readAll(['a.stored_bytes'])} FROM (${artifactRefs}) g JOIN artifacts a ON a.id = g.id`,
    ...TABLES.flatMap(([table, time]) => indexLookups(db, table, `${time} < ?1`)),
    ...indexLookups(db, 'artifacts', `id IN (SELECT id FROM (${artifactRefs}))`),
  ];
}

const prepared = new WeakMap<Database, Map<string, string[]>>();

function readWith(db: Database, key: string, make: () => string[], param: string | number): void {
  let known = prepared.get(db);
  if (!known) prepared.set(db, known = new Map());
  let sqls = known.get(key);
  if (!sqls) known.set(key, sqls = make());
  for (const sql of sqls) db.query(sql).get(param);
}

/** artifactRefs: 지울 프록시 요청이 쓰는 조각(id, n)을 고르는 SQL. 시각은 ?1 이다. */
export function readAhead(db: Database, beforeTimestamp: number, artifactRefs: string): void {
  readWith(db, 'before', () => rowsBefore(db, artifactRefs), beforeTimestamp);
}

/** 조건(값은 ?1)에 맞는 행의 색인 자리만 읽는다 — 행은 부른 쪽이 이미 읽었을 때. */
export function readIndexes(db: Database, table: string, where: string, param: string | number): void {
  readWith(db, `${table}|${where}`, () => indexLookups(db, table, where), param);
}
