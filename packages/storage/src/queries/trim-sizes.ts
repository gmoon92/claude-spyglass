/**
 * 「다듬기」의 크기와 흔적 — 대화를 시작할 때 읽는 양, 처음 보낸 글, 실린 서버, 없어진 뒤 다시 찾은 것.
 *
 * 호출자: server trim/docs.ts, trim/records.ts
 */
import type { Database } from 'bun:sqlite';
import { localDay } from './find';
import { canonicalProjectNameExpr } from './project-alias';
import { getProxyRequestById, MAIN_THREAD_CONDITION, type ProxyRequest } from './proxy';

const DAY_MS = 86_400_000;
/** 이보다 긴 첫 호출은 이어서 연 대화의 것이라 시작할 때 읽는 양이 아니다. */
const FIRST_MESSAGES_MAX = 3;
/** 프로젝트마다 본문이 남은 것을 찾을 때까지 이만큼만 본다. */
const LOOK_TALKS = 5;

/** 그 사이에 시작한 대화마다 첫 본체 호출의 입력 토큰, 그 가운데 값. 워커의 대화는 뺀다. 잰 대화가 없으면 null. */
export function tokensAtStart(db: Database, from: number, to: number): number | null {
  const first = db.query(`SELECT COALESCE(tokens_input, 0) + COALESCE(cache_creation_tokens, 0) + COALESCE(cache_read_tokens, 0) AS tokens, messages_count AS messages
    FROM proxy_requests WHERE session_id = ? AND ${MAIN_THREAD_CONDITION} ORDER BY timestamp LIMIT 1`);
  const sizes = (db.query("SELECT id FROM sessions WHERE started_at >= ? AND started_at < ? AND hub_role IS NOT 'worker'").all(from, to) as Array<{ id: string }>)
    .flatMap(({ id }) => {
      const call = first.get(id) as { tokens: number; messages: number | null } | null;
      return call && call.tokens > 0 && (call.messages ?? 0) <= FIRST_MESSAGES_MAX ? [call.tokens] : [];
    }).sort((a, b) => a - b);
  return sizes.length === 0 ? null : sizes[sizes.length >> 1]!;
}

/** 프로젝트(대표 이름)마다, 본문이 아직 남은 가장 새 대화의 첫 본체 호출. 스킬과 에이전트의 설명이 거기에 실린다. */
export function firstCallsByProject(db: Database, from: number): Map<string, ProxyRequest> {
  const talks = db.query(`SELECT id, COALESCE(${canonicalProjectNameExpr(db, 'project_name')}, '') AS project FROM sessions WHERE started_at >= ? ORDER BY started_at DESC`)
    .all(from) as Array<{ id: string; project: string }>;
  const first = db.query(`SELECT id FROM proxy_requests WHERE session_id = ? AND payload_manifest IS NOT NULL AND ${MAIN_THREAD_CONDITION} ORDER BY timestamp LIMIT 1`);
  const out = new Map<string, ProxyRequest>();
  for (const [project, own] of Map.groupBy(talks, (t) => t.project)) {
    for (const { id } of own.slice(0, LOOK_TALKS)) {
      const call = first.get(id) as { id: string } | null;
      const row = call && getProxyRequestById(db, call.id);
      if (!row) continue;
      out.set(project, row);
      break;
    }
  }
  return out;
}

/** 기록이 시작된 날. 시간마다의 합계는 원본보다 오래 남는다. 기록이 없으면 오늘. */
export function recordedSince(db: Database, now: number): string {
  const { at } = db.query(`SELECT MIN(at) AS at FROM (SELECT MIN(hour) AS at FROM usage_by_session_hour UNION ALL SELECT MIN(hour) FROM tool_runs_by_hour
    UNION ALL SELECT MIN(started_at) FROM sessions)`).get() as { at: number | null };
  return localDay(at ?? now);
}

/** 지침 문서가 함께 실린 대화. 파일 → 대화의 번호. */
export function talksByInstruction(db: Database, from: number): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { path, talk } of db.query("SELECT DISTINCT file_path AS path, session_id AS talk FROM doc_loads WHERE source = 'instructions' AND loaded_at >= ?").all(from) as Array<{ path: string; talk: string }>) {
    out.set(path, (out.get(path) ?? new Set()).add(talk));
  }
  return out;
}

// ── 문서의 자리 ──────────────────────────────────────────────────────────────

/** 목록에 있는 문서의 파일. */
export const listDocFiles = (db: Database): Array<{ id: number; source: string; source_root: string | null; file_path: string }> =>
  db.query('SELECT id, source, source_root, file_path FROM meta_documents WHERE deleted_at IS NULL AND file_path IS NOT NULL').all() as Array<{ id: number; source: string; source_root: string | null; file_path: string }>;

/** 목록이 이 파일이 없어진 것을 본 때. 본 적이 없으면 null. 이름이 같은 사본의 것을 가져오지 않게 자리로 찾는다. */
export const docDeletedAt = (db: Database, path: string): number | null =>
  (db.query('SELECT MAX(deleted_at) AS at FROM meta_documents WHERE file_path = ?').get(path) as { at: number | null }).at;

// ── 서버 ────────────────────────────────────────────────────────────────────

const prefixOf = (server: string): string => `mcp__${server}__`;
/** 앞글자가 같은 것을 고르는 범위의 끝. */
const after = (prefix: string): string => `${prefix.slice(0, -1)}${String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)}`;

/** 서버마다 1년 안에 그 도구를 쓴 날(오래된 것부터). 실패한 호출도 쓴 것이다. */
export function serverUseDays(db: Database, server: string): string[] {
  const hours = db.query('SELECT DISTINCT hour FROM tool_runs_by_hour WHERE tool_name >= ? AND tool_name < ? ORDER BY hour').all(prefixOf(server), after(prefixOf(server))) as Array<{ hour: number }>;
  return [...new Set(hours.map((h) => localDay(h.hour)))];
}

/** 이 서버의 도구가 실린 대화. 마지막 요청에 실린 것이다(talk_tools). */
export function talksWithServer(db: Database, server: string): Array<{ id: string; at: number; project: string | null }> {
  return db.query(`SELECT t.session_id AS id, t.at, s.project_name AS project FROM talk_tools t LEFT JOIN sessions s ON s.id = t.session_id
    WHERE instr(t.tools, ?) > 0 ORDER BY t.at DESC`).all(`"${prefixOf(server)}`) as Array<{ id: string; at: number; project: string | null }>;
}

/**
 * 서버를 끈 것이 확실한 때. 아니거나 모르면 null.
 * 전에 실리던 프로젝트에서 그 뒤에 시작한 대화가 MIN 개 있고, 보낸 도구의 이름 어디에도 없어야 한다.
 * 미뤄 두고 불러오지 않은 도구도 그 이름의 목록에는 있다. 목록이 없는 대화는 모르는 것이다.
 */
export function serverGoneSince(db: Database, server: string, min: number): number | null {
  const loaded = talksWithServer(db, server);
  const last = loaded[0];
  const projects = [...new Set(loaded.flatMap((t) => (t.project === null ? [] : [t.project])))];
  if (!last || projects.length === 0) return null;
  const later = db.query(`SELECT s.started_at AS at, (SELECT p.tool_names FROM proxy_requests p WHERE p.session_id = s.id AND ${MAIN_THREAD_CONDITION} ORDER BY p.timestamp DESC LIMIT 1) AS names
    FROM sessions s WHERE s.started_at > ? AND s.project_name IN (SELECT value FROM json_each(?)) ORDER BY s.started_at`).all(last.at, JSON.stringify(projects)) as Array<{ at: number; names: string | null }>;
  const known = later.filter((t): t is { at: number; names: string } => t.names !== null);
  return known.length >= min && known.every((t) => !t.names.includes(`"${prefixOf(server)}`)) ? known[0]!.at : null;
}

// ── 다시 찾음 ───────────────────────────────────────────────────────────────

export interface Wanted { at: number; talks: number }

/**
 * 없어진 뒤 days 일 안에 그 이름으로 부르거나(실패해도) 원래 자리의 파일을 열려고 한 것.
 * 없어진 뒤에 시작한 요청만 본다 — 옮긴 그 요청이 이름과 경로를 다루는 것은 다시 찾은 것이 아니다.
 */
export function wantedAgain(db: Database, gone: number, days: number, what: { names: readonly string[]; place: string | null } | { server: string }): Wanted | null {
  const until = gone + days * DAY_MS;
  const asked = (at: string, talk: string): string => `(SELECT MAX(p.timestamp) FROM requests p WHERE p.session_id = ${talk} AND p.type = 'prompt' AND p.timestamp <= ${at}) > ?1`;
  const found = ('server' in what
    ? db.query(`SELECT r.timestamp AS at, r.session_id AS talk FROM requests r WHERE r.timestamp > ?1 AND r.timestamp < ?2 AND r.type = 'tool_call'
        AND r.tool_name >= ?3 AND r.tool_name < ?4 AND ${asked('r.timestamp', 'r.session_id')}`).all(gone, until, prefixOf(what.server), after(prefixOf(what.server)))
    : db.query(`SELECT r.timestamp AS at, r.session_id AS talk FROM requests r WHERE r.timestamp > ?1 AND r.timestamp < ?2 AND r.type = 'tool_call'
        AND ((r.tool_name IN ('Skill', 'Agent') AND r.tool_detail IN (SELECT value FROM json_each(?3))) OR (r.tool_name = 'Read' AND r.tool_detail = ?4)) AND ${asked('r.timestamp', 'r.session_id')}
        UNION ALL SELECT d.loaded_at, d.session_id FROM doc_loads d WHERE d.source = 'bash' AND d.file_path = ?4 AND d.loaded_at > ?1 AND d.loaded_at < ?2 AND ${asked('d.loaded_at', 'd.session_id')}`)
      .all(gone, until, JSON.stringify(what.names), what.place)) as Array<{ at: number; talk: string }>;
  return found.length === 0 ? null : { at: Math.min(...found.map((f) => f.at)), talks: new Set(found.map((f) => f.talk)).size };
}
