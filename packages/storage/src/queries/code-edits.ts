/**
 * 코드 한 줄을 찾을 지문을 모은다(code_edits, Migration 103).
 *
 * 호출 흐름: server runtime/usage-sync.ts(쓰기 Worker) → collectCodeEdits / queries/code-history.ts → linesOf·markOf
 */
import { createHash, createHmac } from 'node:crypto';
import type { Database } from 'bun:sqlite';
import { codeLine, isTellingLine } from '@spyglass/types';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { getEventsByTypesInRange } from './event';
import { getMetadata, setMetadata } from './metadata';

/** 이 시각부터는 모두 봤다. 0 이면 처음부터다. */
const FROM_KEY = 'code_edits_from';
/** 이 시각까지 봤다. */
const TO_KEY = 'code_edits_to';
/** 조금 늦게 들어오는 기록이 있어 이만큼은 겹쳐 본다. */
const OVERLAP_MS = 600_000;
/** 이보다 오래 끝나지 않은 호출은 끝난 기록이 오지 않는다(막혔거나 사람이 멈췄다). */
const OPEN_MAX_MS = 24 * 3_600_000;
export const MARK_BYTES = 6;

/** 한 줄뿐인 명령은 코드를 쓴 것이 아니다. 줄바꿈이 있는지는 눌러 담지 않은 것만 SQL 로 안다. */
const CANDIDATE = `r.type = 'tool_call' AND (r.tool_name IN ('Write', 'Edit', 'MultiEdit')
  OR (r.tool_name = 'Bash' AND (r.tool_command IS NULL OR r.tool_command_algo IS NOT NULL OR instr(r.tool_command, char(10)) > 0)))`;

export interface EditBody {
  cwd?: unknown;
  tool_input?: { file_path?: unknown; content?: unknown; command?: unknown; description?: unknown };
  tool_response?: { type?: unknown; content?: unknown; originalFile?: unknown; structuredPatch?: Array<{ lines?: unknown }> } | null;
}

const isText = (v: unknown): v is string => typeof v === 'string';
const split = (text: string): string[] => text.split('\n');

/** 새로 만든 파일이면 그 내용, 아니면 null. */
export function createdText({ tool_input, tool_response }: EditBody): string | null {
  if (tool_response?.type !== 'create') return null;
  return [tool_response.content, tool_input?.content].find(isText) ?? null;
}
export const hunksOf = ({ tool_response }: EditBody): string[][] =>
  (Array.isArray(tool_response?.structuredPatch) ? tool_response.structuredPatch : []).map(({ lines }) => (Array.isArray(lines) ? lines.filter(isText) : []));
export const commandOf = ({ tool_input }: EditBody): string | null => (isText(tool_input?.command) && tool_input.command.includes('\n') ? tool_input.command : null);

/**
 * 이 기록에서 찾을 줄.
 * 고침은 정말 더한 줄만이다. 바꾸기 전 파일에 있던 줄은 둘레로 딸려 왔거나 자리를 옮긴 것이라 이 대화가 쓴 줄이 아니다.
 */
export function linesOf(kind: 'edit' | 'command', body: EditBody): Set<string> {
  const keep = (lines: string[]): Set<string> => new Set(lines.map(codeLine).filter(isTellingLine));
  if (kind === 'command') return keep(split(commandOf(body) ?? ''));
  const created = createdText(body);
  if (created !== null) return keep(split(created));
  const changed = hunksOf(body).flat();
  const before = body.tool_response?.originalFile;
  const had = new Set((isText(before) ? split(before) : changed.filter((l) => l.startsWith('-')).map((l) => l.slice(1))).map(codeLine));
  return new Set([...keep(changed.filter((l) => l.startsWith('+')).map((l) => l.slice(1)))].filter((l) => !had.has(l)));
}

/** 줄의 지문. 원본이 암호문이면 열쇠 없이는 어떤 줄인지 짐작해 맞춰 볼 수도 없게 한다. */
export const markOf = (line: string, key: Buffer | null): Buffer =>
  (key ? createHmac('sha256', key) : createHash('sha256')).update(line).digest().subarray(0, MARK_BYTES);

interface Call { sessionId: string; useId: string | null; at: number }
interface Source extends Call { id: string; tool: string; event: string | null; payload: string | null; algo: string | null }
interface Counted { id: string; kind: 'edit' | 'command'; at: number; failed: boolean; marks: Buffer | null }

const SOURCE = `SELECT r.id, r.timestamp AS at, r.session_id AS sessionId, r.tool_use_id AS useId, r.tool_name AS tool, r.event_type AS event, p.payload, p.payload_algo AS algo
  FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id`;
const isSealed = (algo: string | null): boolean => algo?.includes('aes') ?? false;

/** 돌다가 오류로 끝났나. 그런 호출은 requests 에 끝난 기록이 없다(request/tool-failure.ts). */
function hasFailed(db: Database, { sessionId, useId, at }: Call): boolean {
  return useId !== null && getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], sessionId, fromTs: at, toTs: at + OPEN_MAX_MS, rareInSession: true, limit: 1_000 })
    .some(({ payload }) => {
      if (!payload.includes(useId)) return false;
      try { return (JSON.parse(payload) as { is_interrupt?: unknown }).is_interrupt !== true; } catch { return false; }
    });
}

function count(db: Database, source: Source): Counted {
  const { id, at, tool, event, payload, algo } = source;
  const kind = tool === 'Bash' ? 'command' : 'edit';
  const key = getActiveKey();
  const failed = event === 'pre_tool' && kind === 'command' && hasFailed(db, source);
  const row = { id, kind, at, failed } as const;
  if ((event === 'pre_tool' && !failed) || (isSealed(algo) && !key)) return { ...row, marks: null };
  try {
    const body = JSON.parse(decodeText(payload, algo, key) ?? '{}') as EditBody;
    return { ...row, marks: Buffer.concat([...linesOf(kind, body)].map((l) => markOf(l, isSealed(algo) ? key : null))) };
  } catch {
    return { ...row, marks: Buffer.alloc(0) }; // 깨진 기록 하나에 매달리지 않는다
  }
}

function put(db: Database, counted: Counted[]): void {
  const insert = db.query('INSERT OR REPLACE INTO code_edits (request_id, kind, at, failed, marks) VALUES (?, ?, ?, ?, ?)');
  for (const c of counted) insert.run(c.id, c.kind, c.at, c.failed, c.marks);
}

/** 마지막으로 본 기록. 그대로면 표를 읽지 않는다. */
const lookedTo = new WeakMap<Database, string>();
const newestOf = (db: Database): { rows: string; at: number } => {
  const { id, at } = db.query('SELECT MAX(rowid) AS id, (SELECT MAX(timestamp) FROM requests) AS at FROM requests').get() as { id: number | null; at: number | null };
  return { rows: `${id}.${at}`, at: at ?? 0 };
};

/** 지난 기록을 아직 모으는 중인가. */
export const isCollecting = (db: Database): boolean => getMetadata(db, FROM_KEY) !== '0';

/** 기록을 rows 개까지 보고 모은다. 다 봤으면 true. 원본은 쓰기 잠금 밖에서 푼다. */
export function collectCodeEdits(db: Database, rows = 50): boolean {
  settleOpen(db, rows);
  const newest = newestOf(db);
  if (getMetadata(db, TO_KEY) === null) {
    db.transaction(() => { setMetadata(db, TO_KEY, String(newest.at)); setMetadata(db, FROM_KEY, String(newest.at + 1)); }).immediate();
  }
  if (lookedTo.get(db) !== newest.rows) {
    const to = Number(getMetadata(db, TO_KEY));
    const fresh = db.query(`${SOURCE} WHERE r.timestamp >= ? AND ${CANDIDATE} AND NOT EXISTS (SELECT 1 FROM code_edits e WHERE e.request_id = r.id)
      ORDER BY r.timestamp LIMIT ?`).all(Math.max(to - OVERLAP_MS, Number(getMetadata(db, FROM_KEY))), rows) as Source[];
    const done = fresh.length < rows;
    const seen = done ? newest.at : fresh.at(-1)!.at;
    const counted = fresh.map((r) => count(db, r));
    if (counted.length > 0 || seen - to >= OVERLAP_MS / 2) db.transaction(() => { put(db, counted); setMetadata(db, TO_KEY, String(Math.max(to, seen))); }).immediate();
    if (!done) return false;
    lookedTo.set(db, newest.rows);
  }
  return fillBack(db, rows);
}

/** 지난 기록을 최신부터 채운다. */
function fillBack(db: Database, rows: number): boolean {
  const upper = Number(getMetadata(db, FROM_KEY));
  if (upper === 0) return true;
  const found = db.query(`${SOURCE} WHERE r.timestamp < ? AND ${CANDIDATE} ORDER BY r.timestamp DESC LIMIT ?`).all(upper, rows) as Source[];
  // 같은 시각의 기록이 걸음 사이에 걸리면 다음 걸음이 못 본다 — 그 시각은 다음에 통째로 본다.
  const last = found.at(-1)?.at;
  const isOneMoment = found[0]?.at === last;
  const whole = found.length < rows ? found
    : isOneMoment ? db.query(`${SOURCE} WHERE r.timestamp = ? AND ${CANDIDATE}`).all(last!) as Source[] : found.filter((r) => r.at !== last);
  const counted = whole.map((r) => count(db, r));
  const from = found.length < rows ? 0 : isOneMoment ? last! : last! + 1;
  db.transaction(() => { put(db, counted); setMetadata(db, FROM_KEY, String(from)); }).immediate();
  return from === 0;
}

/** 마지막으로 본 실패. 새 실패가 없으면 짝을 찾지 않는다. */
const failedTo = new WeakMap<Database, number | null>();

/** 자리만 잡아 둔 것을 마저 센다. */
function settleOpen(db: Database, rows: number): void {
  const { at: failedAt } = db.query("SELECT MAX(timestamp) AS at FROM claude_events WHERE event_type = 'PostToolUseFailure'").get() as { at: number | null };
  const source = db.query(`${SOURCE} WHERE r.id = ?`);
  if (failedTo.get(db) !== failedAt) {
    const waiting = db.query(`${SOURCE} JOIN code_edits e ON e.request_id = r.id WHERE e.marks IS NULL AND e.kind = 'command' AND r.event_type = 'pre_tool'`).all() as Source[];
    const ended = waiting.map((r) => count(db, r)).filter((c) => c.marks !== null);
    if (ended.length > 0) db.transaction(() => put(db, ended)).immediate();
    failedTo.set(db, failedAt);
  }
  const open = db.query(`SELECT e.request_id AS id, r.event_type AS event FROM code_edits e JOIN requests r ON r.id = e.request_id
    LEFT JOIN request_payloads p ON p.request_id = e.request_id
    WHERE e.marks IS NULL AND (r.event_type IS NOT 'pre_tool' OR e.at < ?)
      AND (? OR p.payload_algo IS NULL OR p.payload_algo NOT LIKE '%aes%') LIMIT ?`)
    .all(Date.now() - OPEN_MAX_MS, getActiveKey() !== null, rows) as Array<{ id: string; event: string | null }>;
  if (open.length === 0) return;
  const dead = open.filter((o) => o.event === 'pre_tool');
  const counted = open.filter((o) => !dead.includes(o)).map((o) => count(db, source.get(o.id) as Source));
  db.transaction(() => {
    for (const { id } of dead) db.query('DELETE FROM code_edits WHERE request_id = ?').run(id);
    put(db, counted);
  }).immediate();
}
