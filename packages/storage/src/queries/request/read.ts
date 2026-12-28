/**
 * Request 조회 (Read) — SELECT 전용 함수 모음.
 *
 * @description
 *   srp-redesign Phase 1A: storage/queries/request.ts(1165줄)를 변경 이유별로 분해한 결과.
 *   이 파일의 변경 이유: "조회 정책 (필터·정렬·페이지네이션) 변경".
 *
 *   같은 모듈로 응집해야 할 동기:
 *   - ACTIVE_REQUEST_FILTER_SQL이 모든 read 함수에서 일관 적용되어야 함
 *   - getRequestsByType / getRequestsWithFilter / getRequestsBySession은 동일 필터 정책 공유
 *
 * 외부 시그니처(`@spyglass/storage` barrel)는 그대로 유지 — 이 파일을 통해 re-export.
 */

import type { Database } from 'bun:sqlite';
import type { Request, RequestType } from '../../schema';
import { decodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { inScope, scopeSql, type ProjectScope } from '../project-scope';
import { queryPartitioned, getArchiveDir, loadArchiveRows, FileArchiveStore, archiveHasRowsInRange, getArchiveIndexRows } from '../../archive';

/**
 * R3: requests.payload를 payload_algo 분기로, preview를 preview_algo 분기로 서버측 복호(평문/암호문 혼재).
 * payload는 클라이언트(web/tui)가 JSON.parse하고 preview는 UI 미리보기로 직렬화되므로, 모든 read
 * 출구에서 평문 string으로 복원해야 한다. payload와 preview는 독립 algo 마커를 가진다(ⓝ1, Migration 057).
 */
type DecodableRequestRow = {
  payload?: string | null;
  payload_algo?: string | null;
  preview?: string | null;
  preview_algo?: string | null;
};
function decodeRequestRow<T extends DecodableRequestRow>(row: T | null): T | null {
  if (row) {
    const key = getActiveKey();
    if (row.payload != null) row.payload = decodeText(row.payload, row.payload_algo, key) ?? row.payload;
    if (row.preview != null) row.preview = decodeText(row.preview, row.preview_algo, key) ?? row.preview;
  }
  return row;
}
/**
 * 모듈 내부 공유 헬퍼 — conversation.ts 등 request 하위 read 모듈이 동일 복호 정책을
 * 재구현하지 않도록 export ("동일 판단 로직은 한 곳에만"). barrel(index.ts)로는 노출하지 않음.
 */
export function decodeRequestRows<T extends DecodableRequestRow>(rows: T[]): T[] {
  const key = getActiveKey();
  for (const row of rows) {
    if (row.payload != null) row.payload = decodeText(row.payload, row.payload_algo, key) ?? row.payload;
    if (row.preview != null) row.preview = decodeText(row.preview, row.preview_algo, key) ?? row.preview;
  }
  return rows;
}

// =============================================================================
// 활성 요청 필터 (SSoT — ADR-003 log-view-unification)
// =============================================================================

/**
 * pre_tool 이벤트는 미완성 레코드(토큰 0, 응답 없음)이므로 사용자에게 노출하지 않는다.
 * 단 tool_name='Agent'는 펼침 트리거 용도로 예외 허용.
 *
 * 조회 정책의 SSoT. aggregate.ts·turn.ts가 이 상수를 import해서 동일 정책을 적용한다.
 * "조회 가시성 정책" 변경 = 이 파일만 수정.
 */
export const ACTIVE_REQUEST_FILTER_SQL =
  "(event_type IS NULL OR event_type != 'pre_tool' OR tool_name = 'Agent')";

/**
 * ACTIVE_REQUEST_FILTER_SQL의 JS 미러 — Archive 병합 시 파일에서 로드한 행에 같은 가시성 정책을
 * 적용한다(SQL은 Hot, JS는 Archive). 두 표현을 같은 파일에 나란히 둬 정책 변경을 한 곳에서 관리.
 */
export function isActiveRequest(row: { event_type?: string | null; tool_name?: string | null }): boolean {
  return row.event_type == null || row.event_type !== 'pre_tool' || row.tool_name === 'Agent';
}

/**
 * Archive된 requests 행 로드(range 내 archive_index → 파일). __payload/__payload_algo(off-row body
 * 인라인 마커) 제거 + isActiveRequest 필터 적용 → Hot raw 행과 동일 형태(decode 전). 병합 후
 * decodeRequestRows가 일괄 복호한다.
 */
function loadRequestArchiveRows(
  db: Database,
  indexRows: { archive_file: string; row_id: string }[],
): RequestQueryResult[] {
  const store = new FileArchiveStore(getArchiveDir(db));
  const rows = loadArchiveRows(store, indexRows as never, 'id');
  const out: RequestQueryResult[] = [];
  for (const row of rows) {
    delete (row as Record<string, unknown>).__payload;
    delete (row as Record<string, unknown>).__payload_algo;
    if (isActiveRequest(row as { event_type?: string | null; tool_name?: string | null })) {
      out.push(row as unknown as RequestQueryResult);
    }
  }
  return out;
}

/**
 * 집계 readers 공용 — 범위/세션에 해당하는 Archive requests 원행을 로드한다(단계2 (1-잔여)).
 *
 * @description
 *   raw `requests`를 직접 SUM/AVG/percentile하던 집계(aggregate-latency·strip·general·metrics)가
 *   이주 후 archive 구간을 누락하지 않도록, 같은 필터를 JS에서 적용해 Hot 집계와 합산할 수 있게
 *   archive 원행을 반환한다. payload decode는 하지 않는다(집계는 스칼라 컬럼만 사용).
 *
 *   이주 비활성/무접촉이면 [] — archiveHasRowsInRange 게이트로 Hot 집계 완전 무변경. 상한 toTs는
 *   Hot SQL의 `timestamp <= toTs`(포함)와 정합하도록 exclusive +1로 변환(archive_index는 `< toTs`).
 *
 * @param opts.fromTs   하한(ms, 포함). null/undefined=무한 과거.
 * @param opts.toTs     상한(ms, 포함). null/undefined=무한 미래.
 * @param opts.sessionId 세션 한정(getRequestStatsBySession). 미지정=전체.
 * @param opts.sessionIds 세션 여러 개로 한정 — 한 파일에 여러 세션이 섞여 있어, 하나씩 부르면 같은 파일을 세션마다 다시 푼다.
 * @returns isActiveRequest 통과한 archive 원행(raw). archive 비면 [].
 */
export function loadArchivedRequestRows(
  db: Database,
  opts: { fromTs?: number | null; toTs?: number | null; sessionId?: string | null; sessionIds?: string[] } = {},
): RequestQueryResult[] {
  const fromTs = opts.fromTs ?? null;
  // Hot의 `<= toTs`(포함)를 archive_index의 `< toTs`(미포함)에 맞추기 위해 +1(ms 정수).
  const toExclusive = opts.toTs == null ? null : opts.toTs + 1;
  if (!archiveHasRowsInRange(db, 'requests', fromTs, toExclusive)) return [];
  const idx = getArchiveIndexRows(db, 'requests', {
    fromTs,
    toTs: toExclusive,
    sessionId: opts.sessionId ?? null,
    sessionIds: opts.sessionIds,
    order: 'ASC',
  });
  return loadRequestArchiveRows(db, idx);
}

// =============================================================================
// 타입
// =============================================================================

/** 요청 조회 결과 */
export interface RequestQueryResult extends Request {}

/** 요청 필터 옵션 */
export interface RequestFilterOptions {
  session_id?: string;
  type?: RequestType;
  timestamp_after?: number;
  timestamp_before?: number;
  min_tokens?: number;
  max_tokens?: number;
  limit?: number;
  offset?: number;
}

// =============================================================================
// 단건 조회
// =============================================================================

/**
 * 요청 단건 조회 (ID 기준)
 */
export function getRequestById(
  db: Database,
  id: string
): RequestQueryResult | null {
  // storage-payload-detach 단계 C(Migration 063): payload 는 request_payloads off-row 테이블에 있다.
  //   단건 상세는 payload 가 필요하므로 LEFT JOIN 으로 회수(p.payload/payload_algo). requests 본체엔
  //   payload 컬럼이 없으므로(DROP) r.* 와 충돌하지 않는다. decodeRequestRow 가 row.payload 를 복호.
  return decodeRequestRow(db.query(
    `SELECT r.*, p.payload, p.payload_algo
       FROM requests r
       LEFT JOIN request_payloads p ON p.request_id = r.id
      WHERE r.id = ?`
  ).get(id) as RequestQueryResult | null);
}

// =============================================================================
// 다건 조회 (활성 필터 적용)
// =============================================================================

/**
 * 모든 요청 조회 (최근순, 날짜 필터 지원)
 */
export function getAllRequests(
  db: Database,
  limit: number = 100,
  fromTs?: number,
  toTs?: number,
  scope?: ProjectScope | null,
): RequestQueryResult[] {
  const conditions: string[] = [ACTIVE_REQUEST_FILTER_SQL];
  const params: (string | number)[] = [];
  if (fromTs) { conditions.push('timestamp >= ?'); params.push(fromTs); }
  if (toTs)   { conditions.push('timestamp <= ?'); params.push(toTs); }
  if (scope) { const sc = scopeSql(scope); conditions.push(sc.sql); params.push(...sc.params); }
  const where = `WHERE ${conditions.join(' AND ')}`;
  // Hot(raw) + Archive(raw) 병합 후 일괄 decode. archive_index 비면 Hot-only(무변경).
  const merged = queryPartitioned<RequestQueryResult>(db, {
    srcTable: 'requests',
    fromTs: fromTs ?? null,
    boundaryTs: toTs ?? null,
    limit,
    order: 'DESC',
    hotQuery: () =>
      db.query(`SELECT * FROM requests ${where} ORDER BY timestamp DESC LIMIT ?`)
        .all(...params, limit) as RequestQueryResult[],
    loadArchive: (idx) => loadRequestArchiveRows(db, idx).filter((r) => inScope(scope, r.session_id)),
    tsOf: (r) => r.timestamp,
  });
  return decodeRequestRows(merged);
}

/**
 * 세션별 요청 조회
 */
export function getRequestsBySession(
  db: Database,
  sessionId: string,
  limit: number = 100
): RequestQueryResult[] {
  // 세션 상세 로그는 payload 가 필요(상세 펼침) → request_payloads LEFT JOIN(단계 C, Migration 063).
  const hot = db.query(
    `SELECT r.*, p.payload, p.payload_algo
       FROM requests r
       LEFT JOIN request_payloads p ON p.request_id = r.id
      WHERE r.session_id = ? AND ${ACTIVE_REQUEST_FILTER_SQL}
      ORDER BY r.timestamp DESC LIMIT ?`
  ).all(sessionId, limit) as RequestQueryResult[];

  // Archive 병합(session 기반). archive 라인의 off-row body(__payload)를 payload로 매핑(상세는 payload 포함).
  let merged = hot;
  if (archiveHasRowsInRange(db, 'requests', null, null)) {
    const idx = getArchiveIndexRows(db, 'requests', { sessionId, order: 'DESC', limit });
    if (idx.length > 0) {
      const store = new FileArchiveStore(getArchiveDir(db));
      const arch: RequestQueryResult[] = [];
      for (const row of loadArchiveRows(store, idx, 'id') as Record<string, unknown>[]) {
        if (!isActiveRequest(row as { event_type?: string | null; tool_name?: string | null })) continue;
        row.payload = row.__payload ?? null;
        row.payload_algo = row.__payload_algo ?? null;
        delete row.__payload;
        delete row.__payload_algo;
        arch.push(row as unknown as RequestQueryResult);
      }
      merged = [...hot, ...arch].sort((a, b) => b.timestamp - a.timestamp).slice(0, limit);
    }
  }
  return decodeRequestRows(merged);
}

/**
 * 타입별 요청 조회
 */
export function getRequestsByType(
  db: Database,
  type: RequestType,
  limit: number = 100,
  offset: number = 0,
  fromTs?: number,
  toTs?: number,
  scope?: ProjectScope | null,
): RequestQueryResult[] {
  const conditions = ["type = ?", ACTIVE_REQUEST_FILTER_SQL];
  const params: (string | number)[] = [type];
  if (fromTs !== undefined) { conditions.push('timestamp >= ?'); params.push(fromTs); }
  if (toTs   !== undefined) { conditions.push('timestamp <= ?'); params.push(toTs); }
  if (scope) { const sc = scopeSql(scope); conditions.push(sc.sql); params.push(...sc.params); }
  // offset은 Hot+Archive 통합 순서 기준 → cap(limit+offset)개를 병합 후 slice(offset). archive_index
  // 비면 merged=hot(cap개) → slice가 기존 LIMIT/OFFSET과 동일(무변경).
  const cap = limit + offset;
  const merged = queryPartitioned<RequestQueryResult>(db, {
    srcTable: 'requests',
    fromTs: fromTs ?? null,
    boundaryTs: toTs ?? null,
    limit: cap,
    order: 'DESC',
    hotQuery: () =>
      db.query(`SELECT * FROM requests WHERE ${conditions.join(' AND ')} ORDER BY timestamp DESC LIMIT ?`)
        .all(...params, cap) as RequestQueryResult[],
    loadArchive: (idx) => loadRequestArchiveRows(db, idx).filter((r) => r.type === type && inScope(scope, r.session_id)),
    tsOf: (r) => r.timestamp,
  });
  return decodeRequestRows(merged.slice(offset, offset + limit));
}

/**
 * 필터링된 요청 조회 (옵션 빌더)
 *
 * 주의: 이 함수는 활성 필터(ACTIVE_REQUEST_FILTER_SQL)를 적용하지 않는다.
 *      옵션 기반 자유 필터링 용도. pre_tool 행도 결과에 포함될 수 있음.
 */
export function getRequestsWithFilter(
  db: Database,
  options: RequestFilterOptions = {}
): RequestQueryResult[] {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (options.session_id) {
    conditions.push('session_id = ?');
    params.push(options.session_id);
  }
  if (options.type) {
    conditions.push('type = ?');
    params.push(options.type);
  }
  if (options.timestamp_after) {
    conditions.push('timestamp >= ?');
    params.push(options.timestamp_after);
  }
  if (options.timestamp_before) {
    conditions.push('timestamp <= ?');
    params.push(options.timestamp_before);
  }
  if (options.min_tokens) {
    conditions.push('tokens_total >= ?');
    params.push(options.min_tokens);
  }
  if (options.max_tokens) {
    conditions.push('tokens_total <= ?');
    params.push(options.max_tokens);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limitClause = options.limit ? `LIMIT ${options.limit}` : 'LIMIT 100';
  const offsetClause = options.offset ? `OFFSET ${options.offset}` : '';

  const sql = `SELECT * FROM requests ${whereClause} ORDER BY timestamp DESC ${limitClause} ${offsetClause}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return decodeRequestRows(db.query(sql).all(...params as any[]) as RequestQueryResult[]);
}

/** getTopTokenRequests 결과 행 — payload 원문(사용자 입력·도구 입출력 전체)은 싣지 않는다. */
export type TopTokenRequest = Omit<RequestQueryResult, 'payload' | 'payload_algo'>;

/** getTopTokenRequests 기간. ms epoch, 둘 다 포함. */
export interface TopTokenRange {
  fromTs?: number;
  toTs?: number;
}

/** payload 를 뺀 requests 컬럼 목록(DB 별 캐시) — 정렬 단계에서 payload 를 읽지 않게 SELECT * 대신 쓴다. */
const topColumnsCache = new WeakMap<Database, string>();
function topColumns(db: Database): string {
  let cols = topColumnsCache.get(db);
  if (!cols) {
    const names = (db.query('PRAGMA table_info(requests)').all() as Array<{ name: string }>)
      .map((c) => c.name)
      .filter((n) => n !== 'payload' && n !== 'payload_algo');
    cols = names.map((n) => `"${n}"`).join(', ');
    topColumnsCache.set(db, cols);
  }
  return cols;
}

/**
 * 토큰이 큰 행부터 이만큼까지 색인 순서로 보며 기간에 맞는 것을 찾는다. 기간의 행을 모두 읽어 정렬하면 24시간에 0.7초가 걸린다
 * (파일 캐시가 빈 3GB 사본). 이 안에서 다 못 찾는 기간은 짧거나 토큰이 작은 때라 기간 색인으로 읽는다.
 */
const TOP_TOKENS_SCAN = 2_000;

/** 토큰 큰 순으로 훑어 조건에 맞는 limit 행. 훑은 범위 안에서 다 찾지 못했으면 null. 토큰이 같으면 최근 것부터. */
function topTokenRowsFromIndex(
  db: Database, limit: number, range: TopTokenRange, scope?: ProjectScope | null,
): TopTokenRequest[] | null {
  const found: TopTokenRequest[] = [];
  let scanned = 0;
  // Bun 1.3 은 도중에 멈춘 iterate 를 정리하지 않는다 — 그 연결은 옛 시점의 기록만 보고, 같은 문장을 또 부르면 오류가 난다.
  //   그래서 연결이 들고 있는 문장(db.query)을 쓰지 않고, 만들어 쓰고 바로 버린다.
  const stmt = db.prepare(`SELECT ${topColumns(db)} FROM requests INDEXED BY idx_requests_tokens ORDER BY tokens_total DESC LIMIT ?`);
  let complete = false;
  try {
    for (const r of stmt.iterate(TOP_TOKENS_SCAN) as IterableIterator<TopTokenRequest>) {
      scanned++;
      // limit 번째와 토큰이 같은 행까지 본 뒤에 멈춰야 같은 값의 순서가 늘 같다.
      if (found.length >= limit && r.tokens_total < found[limit - 1].tokens_total) { complete = true; break; }
      if (range.fromTs != null && r.timestamp < range.fromTs) continue;
      if (range.toTs != null && r.timestamp > range.toTs) continue;
      if (inScope(scope, r.session_id)) found.push(r);
    }
  } finally {
    stmt.finalize();
  }
  if (!complete && scanned === TOP_TOKENS_SCAN) return null;
  return found.sort((a, b) => b.tokens_total - a.tokens_total || b.timestamp - a.timestamp).slice(0, limit);
}

/**
 * 토큰 사용량 상위 요청 조회 (Hot 테이블만 — Archive 로 옮겨진 오래된 요청은 대상이 아니다).
 *
 * payload 는 빼고 돌려준다(GET /api/requests/top 이 원문을 내보내지 않게). preview 는 복호화해 싣는다.
 */
export function getTopTokenRequests(
  db: Database,
  limit: number = 10,
  sessionId?: string,
  range: TopTokenRange = {},
  scope?: ProjectScope | null,
): TopTokenRequest[] {
  if (!sessionId) {
    const rows = topTokenRowsFromIndex(db, limit, range, scope);
    if (rows) return decodeRequestRows(rows);
  }
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (sessionId) { where.push('session_id = ?'); params.push(sessionId); }
  if (scope) { const sc = scopeSql(scope); where.push(sc.sql); params.push(...sc.params); }
  if (range.fromTs != null) { where.push('timestamp >= ?'); params.push(range.fromTs); }
  if (range.toTs != null) { where.push('timestamp <= ?'); params.push(range.toTs); }

  const sql = `SELECT ${topColumns(db)} FROM requests${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`
    + ' ORDER BY tokens_total DESC, timestamp DESC LIMIT ?';
  return decodeRequestRows(db.query(sql).all(...params, limit) as TopTokenRequest[]);
}

// =============================================================================
// 부모-자식 도구 호출 조회 (Agent sub-transcript)
// =============================================================================

/**
 * 부모 Agent tool_use_id에 해당하는 자식 도구 호출 조회 (서브에이전트 transcript에서 수집된 행)
 *
 * UI에서 Agent 행을 펼칠 때 사용. 시간순 오름차순 정렬.
 *
 * @see Migration 017
 */
export function getChildRequestsByParentToolUseId(
  db: Database,
  parentToolUseId: string
): RequestQueryResult[] {
  // Agent sub-transcript 펼침은 payload 가 필요 → request_payloads LEFT JOIN(단계 C).
  return decodeRequestRows(db.query(
    `SELECT r.*, p.payload, p.payload_algo
       FROM requests r
       LEFT JOIN request_payloads p ON p.request_id = r.id
      WHERE r.parent_tool_use_id = ?
      ORDER BY r.timestamp ASC`
  ).all(parentToolUseId) as RequestQueryResult[]);
}

/**
 * 여러 부모 tool_use_id에 대한 자식 호출들을 한번에 조회 (N+1 방지)
 *
 * 반환 형식: { [parentToolUseId]: RequestQueryResult[] }
 */
export function getChildRequestsByParents(
  db: Database,
  parentToolUseIds: string[]
): Record<string, RequestQueryResult[]> {
  if (parentToolUseIds.length === 0) return {};
  const placeholders = parentToolUseIds.map(() => '?').join(',');
  // 배치 sub-transcript 회수도 payload 필요 → request_payloads LEFT JOIN(단계 C).
  const rows = decodeRequestRows(db.query(
    `SELECT r.*, p.payload, p.payload_algo
       FROM requests r
       LEFT JOIN request_payloads p ON p.request_id = r.id
      WHERE r.parent_tool_use_id IN (${placeholders})
      ORDER BY r.timestamp ASC`
  ).all(...parentToolUseIds) as RequestQueryResult[]);

  const grouped: Record<string, RequestQueryResult[]> = {};
  for (const row of rows) {
    const key = row.parent_tool_use_id ?? '';
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(row);
  }
  return grouped;
}
