/**
 * queries/request/mcp-detail.ts — 예전에 쌓인 MCP 도구의 이름표를 내보낼 때 원문에서 다시 만든다
 *
 * 5.8.0 앞에는 이름표를 비밀 칸에서 고르기도 했다. 값만 남아 있어 뒤의 가리기는 그것이 비밀인 줄 모른다.
 * 기록은 고치지 않는다. 원문이 없거나 커서 읽기 무거우면 이름표를 비우고, 화면은 도구 이름을 보인다.
 * 원문을 풀고 읽는 일이 무거워(MCP 를 천 번 가까이 부른 대화에서 0.1초) 한 번 만든 이름표는 번호로 기억한다.
 * 이름표를 새 규칙으로 적기 시작한 시각(ensureMcpDetailSince)이 있으면 그 뒤의 줄은 그대로 둔다.
 *
 * 의존성: metadata, payload-codec.
 * 호출 흐름: server runtime/lifecycle.ts(부팅) → ensureMcpDetailSince, read.ts · turn.ts · usage/tool-calls.ts · now.ts → 나머지
 */
import type { Database } from 'bun:sqlite';
import { mcpDetail } from '@spyglass/types';
import { decodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { getMetadata, setMetadata } from '../metadata';

const SINCE_KEY = 'mcp_detail_since';
/** 이보다 큰 원문(화면 그림이 든 답)은 목록을 읽는 동안 풀지 않는다. */
const BODY_MAX_BYTES = 200_000;
/** 기억하는 이름표의 수. 넘으면 먼저 기억한 것부터 버린다. */
const REMEMBER_MAX = 20_000;
/** 기록 파일마다 번호 → 새 이름표. 원문이 없던 줄은 나중에 들어올 수 있어 기억하지 않는다. */
const made = new WeakMap<Database, Map<string, string | null>>();

export function ensureMcpDetailSince(db: Database, now: number): void {
  if (getMetadata(db, SINCE_KEY) === null) setMetadata(db, SINCE_KEY, String(now));
}

interface Call {
  id: string;
  at: number;
  tool: string | null | undefined;
  detail: string | null | undefined;
  /** 이미 읽어 푼 원문. 안 읽었으면 undefined */
  body?: string | null;
}

/** 다시 만들 줄의 번호와 새 이름표. 그대로 둘 줄은 들어 있지 않다. */
function oldMcpDetails(db: Database, calls: Iterable<Call>): Map<string, string | null> {
  const mcp = [...calls].filter((c) => c.detail != null && c.tool?.startsWith('mcp__'));
  if (mcp.length === 0) return new Map();
  const since = Number(getMetadata(db, SINCE_KEY) ?? Infinity);
  const old = mcp.filter((c) => c.at < since);
  const known = made.get(db) ?? new Map<string, string | null>();
  made.set(db, known);
  const bodies = readBodies(db, old.filter((c) => c.body === undefined && !known.has(c.id)).map((c) => c.id));
  const details = new Map<string, string | null>();
  for (const c of old) {
    const body = c.body ?? bodies.get(c.id);
    const detail = known.has(c.id) ? known.get(c.id)! : detailOf(body);
    if (body) known.set(c.id, detail);
    details.set(c.id, detail);
  }
  for (const id of known.keys()) { if (known.size <= REMEMBER_MAX) break; known.delete(id); }
  return details;
}

/** ToolCall 의 이름표를 바꾼다. */
export function refreshCallDetails<T extends { id: string; at: number; tool: string; detail: string | null }>(db: Database, calls: T[]): T[] {
  const details = oldMcpDetails(db, calls);
  return details.size === 0 ? calls : calls.map((c) => (details.has(c.id) ? { ...c, detail: details.get(c.id)! } : c));
}

/** requests 에서 읽은 줄의 이름표를 바꾼다. 원문을 함께 읽었으면 푼 뒤에 부른다. */
export function refreshMcpDetails<T extends { id: string; timestamp: number; tool_name?: string | null; tool_detail?: string | null; payload?: string | null }>(db: Database, rows: T[]): T[] {
  const details = oldMcpDetails(db, rows.map((r) => ({ id: r.id, at: r.timestamp, tool: r.tool_name, detail: r.tool_detail, body: r.payload })));
  if (details.size > 0) for (const row of rows) if (details.has(row.id)) row.tool_detail = details.get(row.id)!;
  return rows;
}

function readBodies(db: Database, ids: string[]): Map<string, string | null> {
  if (ids.length === 0) return new Map();
  const key = getActiveKey();
  const rows = db.query(`SELECT request_id AS id, payload, payload_algo AS algo FROM request_payloads
    WHERE request_id IN (SELECT value FROM json_each(?)) AND OCTET_LENGTH(payload) <= ?`).all(JSON.stringify(ids), BODY_MAX_BYTES) as Array<{ id: string; payload: string | null; algo: string | null }>;
  return new Map(rows.map((r) => [r.id, decodeText(r.payload, r.algo, key)]));
}

function detailOf(body: string | null | undefined): string | null {
  if (!body || body.length > BODY_MAX_BYTES) return null;
  try {
    const input = (JSON.parse(body) as { tool_input?: unknown } | null)?.tool_input;
    return input !== null && typeof input === 'object' ? mcpDetail(input as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
