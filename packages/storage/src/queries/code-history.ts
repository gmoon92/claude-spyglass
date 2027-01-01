/**
 * 코드 변경 이력(K25) — 코드 한 줄을 쓴 고침과 그 줄이 든 명령을 찾는다. 응답의 모양은 @spyglass/types code-history.ts.
 *
 * 지문이 맞는 기록만 원문을 풀어 글자까지 대어 본다. 지문만 맞은 것은 버린다.
 * 대화 이름과 요청의 글은 다듬는 규칙이 서버에 있어 여기서 붙이지 않는다. 나가는 코드의 비밀번호와 키는 여기서 가린다.
 * 호출 흐름: server routes/code-history.ts → 여기
 */
import type { Database } from 'bun:sqlite';
import { codeLine, hideAndCut, hideLines, isTellingLine, type CodeChange, type CodeEdit, type CodeFileResponse, type CodeHit, type CodeLineResponse } from '@spyglass/types';
import { basename } from 'node:path';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { iterateRows } from '../runtime/iterate-rows';
import { commandOf, createdText, hunksOf, isCollecting, linesOf, MARK_BYTES, markOf, type EditBody } from './code-edits';
import { linesForFile } from './command-files';
import { isTemp } from './find';
import { askOf } from './find-history';
import { readable } from './now';
import { spentBy } from './picture-talk';
import { projectAliasNumbers } from './alias-numbers';
import { projectNameIn } from './project-alias';
import { turnStarts } from './request/turn';
import { talkCalls } from './usage/talk-calls';

const ROWS_MAX = 50;
/** 파일 하나를 볼 때 풀어 볼 기록의 수. 아주 흔한 줄만 든 파일에서 끝없이 풀지 않게 한다. */
const OPENS_MAX = 300;
/** 찾은 줄의 위아래로 보일 줄 수. */
const AROUND = 12;
const SAID_MAX = 4_000;
const DID_MAX = 200;

export type CodeHitRow = Omit<CodeHit, 'name'>;
export type CodeLineRows = Omit<CodeLineResponse, 'edits' | 'commands'> & { edits: CodeHitRow[]; commands: CodeHitRow[] };
type Kind = CodeHit['kind'];

interface Source { id: string; at: number; sessionId: string; turnId: string | null; agentId: string | null; project: string | null; path: string | null; failed: number | null; payload: string | null; algo: string | null }
interface Opened extends Omit<Source, 'payload' | 'algo' | 'failed'> { kind: Kind; failed: boolean; body: EditBody }

function open(db: Database, id: string, kind: Kind): Opened | null {
  const row = db.query(`SELECT r.id, r.timestamp AS at, r.session_id AS sessionId, r.turn_id AS turnId, r.agent_id AS agentId, s.project_name AS project,
      r.tool_detail AS path, e.failed, p.payload, p.payload_algo AS algo
    FROM requests r JOIN request_payloads p ON p.request_id = r.id LEFT JOIN sessions s ON s.id = r.session_id LEFT JOIN code_edits e ON e.request_id = r.id WHERE r.id = ?`).get(id) as Source | null;
  if (!row) return null;
  const { payload, algo, failed, ...rest } = row;
  try {
    const body = JSON.parse(decodeText(payload, algo, getActiveKey()) ?? 'null') as EditBody | null;
    return body && { ...rest, kind, failed: failed === 1, body };
  } catch {
    return null;
  }
}

/** 파일 하나로 좁힐 때. isSame 은 다른 작업 폴더에 있는 같은 파일까지 안다(그 규칙은 서버에 있다). */
export interface CodeFile { path: string; isSame: (path: string) => boolean }

/** 이 기록에서 그 파일의 줄. file 이 없으면 모든 줄이다. */
function linesAbout(o: Opened, file: CodeFile | undefined): Set<string> {
  if (!file) return linesOf(o.kind, o.body);
  if (o.kind === 'edit') return o.path !== null && file.isSame(o.path) ? linesOf(o.kind, o.body) : new Set();
  const { cwd } = o.body;
  return new Set(linesForFile(commandOf(o.body) ?? '', typeof cwd === 'string' ? cwd : null, file).map(codeLine).filter(isTellingLine));
}

/** 지문이 맞는 기록, 새것부터. */
function marked(db: Database, line: string): Array<{ id: string; kind: Kind }> {
  const key = getActiveKey();
  const wanted = [markOf(line, null), ...(key ? [markOf(line, key)] : [])];
  const has = (marks: Buffer, mark: Buffer): boolean => {
    for (let at = marks.indexOf(mark); at >= 0; at = marks.indexOf(mark, at + 1)) if (at % MARK_BYTES === 0) return true;
    return false;
  };
  const found: Array<{ id: string; kind: Kind; at: number }> = [];
  for (const { marks, ...row } of iterateRows<{ id: string; kind: Kind; at: number; marks: Uint8Array }>(db, 'SELECT request_id AS id, kind, at, marks FROM code_edits WHERE marks IS NOT NULL')) {
    const held = Buffer.from(marks.buffer, marks.byteOffset, marks.byteLength);
    if (wanted.some((mark) => has(held, mark))) found.push(row);
  }
  return found.sort((a, b) => b.at - a.at);
}

/** 언제부터의 기록인가. */
export function codeSpan(db: Database): Pick<CodeLineResponse, 'from' | 'filling'> {
  const { at } = db.query('SELECT MIN(e.at) AS at FROM code_edits e JOIN request_payloads p ON p.request_id = e.request_id').get() as { at: number | null };
  return { from: at, filling: isCollecting(db) };
}

export function findCodeLine(db: Database, q: string, { file, project }: { file?: CodeFile; project?: string } = {}): CodeLineRows {
  const line = codeLine(q);
  const empty = { edits: 0, commands: 0 };
  const span = codeSpan(db);
  if (!isTellingLine(line)) return { ...span, short: true, edits: [], commands: [], total: empty };
  const inFile = file && new Set(editsOf(db, file.path).flatMap((e) => (file.isSame(e.path) ? [e.id] : [])));
  const named = project === undefined ? null : projectNameIn(db, 's.project_name', project);
  const isInside = named && db.query(`SELECT 1 FROM requests r JOIN sessions s ON s.id = r.session_id WHERE r.id = ? AND ${named.sql}`);
  const ids = marked(db, line).filter((i) => (!inFile || i.kind === 'command' || inFile.has(i.id)) && (!isInside || isInside.get(i.id, ...named.params) !== null));
  const numbers = projectAliasNumbers(db);
  const of = (kind: Kind): { rows: CodeHitRow[]; total: number } => {
    const mine = ids.filter((i) => i.kind === kind);
    const looked = mine.slice(0, file ? OPENS_MAX : ROWS_MAX);
    const rows = looked.flatMap(({ id }): CodeHitRow[] => {
      const o = open(db, id, kind);
      return o && linesAbout(o, file).has(line) ? [hitOf(o, numbers)] : [];
    });
    const temp = (r: CodeHitRow): number => Number(r.path !== null && isTemp(r.path));
    return { rows: rows.sort((a, b) => temp(a) - temp(b) || b.at - a.at), total: rows.length + (file ? 0 : mine.length - looked.length) };
  };
  const [edits, commands] = [of('edit'), of('command')];
  return { ...span, short: false, edits: edits.rows, commands: commands.rows, total: { edits: edits.total, commands: commands.total } };
}

function hitOf({ id, kind, at, sessionId, turnId, project, path, failed, body }: Opened, numbers: ReadonlyMap<string, number>): CodeHitRow {
  const did = body.tool_input?.description;
  return {
    id, kind, at, failed, sessionId, turnId, project, projectAliasNo: (project !== null && numbers.get(project)) || null,
    path: kind === 'edit' ? path : null, made: kind === 'edit' && createdText(body) !== null,
    did: kind === 'command' && typeof did === 'string' ? hideAndCut(did, DID_MAX) : null,
  };
}

/** 그 줄이 그 기록에 없거나 모르는 기록이면 null. ask 는 원문이다. */
export function getCodeChange(db: Database, id: string, q: string): CodeChange | null {
  const line = codeLine(q);
  const kind = (db.query('SELECT kind FROM code_edits WHERE request_id = ?').get(id) as { kind: Kind } | null)?.kind;
  const o = kind && open(db, id, kind);
  if (!o || !linesOf(o.kind, o.body).has(line)) return null;
  return { ...askOf(db, o), said: saidAround(db, o), ...changeOf(o, line), ...spentIn(db, o) };
}

function changeOf({ kind, body }: Opened, line: string): Pick<CodeChange, 'diff' | 'cut'> {
  const text = kind === 'command' ? commandOf(body) : createdText(body);
  const side = kind === 'command' ? ' ' : '+';
  const isHit = (l: string): boolean => l.startsWith(side) && codeLine(l.slice(1)) === line;
  const lines = text !== null ? text.split('\n').map((l) => side + l)
    : (hunksOf(body).find((h) => h.some(isHit)) ?? []).filter((l) => !l.startsWith('\\'));
  const at = lines.findIndex(isHit);
  const from = Math.max(0, at - AROUND);
  const shown = lines.slice(from, at + AROUND + 1);
  const hidden = hideLines(lines.map((l) => l.slice(1))); // 자른 뒤에는 키의 머리가 밖에 있을 수 있다
  return {
    diff: shown.map((l, i) => ({ mark: l[0] === '+' || l[0] === '-' ? l[0] : ' ', text: hidden[from + i]!, hit: isHit(l) })),
    cut: shown.length < lines.length,
  };
}

/** 고치기 바로 앞과 뒤에 한 말. 에이전트가 고쳤으면 그 에이전트의 말이다. */
function saidAround(db: Database, { sessionId, turnId, agentId, at }: Opened): CodeChange['said'] {
  const one = (when: string): string | null => {
    const row = db.query(`SELECT r.preview, r.preview_algo, p.payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
      WHERE r.session_id = ? AND r.type = 'response' AND r.turn_id IS ? AND r.agent_id IS ? AND r.timestamp ${when} LIMIT 1`)
      .get(sessionId, turnId, agentId, at) as { preview: string | null; preview_algo: string | null; payload: string | null; payload_algo: string | null } | null;
    if (!row) return null;
    let full: unknown;
    try { full = (JSON.parse(readable(row.payload, row.payload_algo) ?? 'null') as { text?: unknown } | null)?.text; } catch { /* 미리보기로 대신한다 */ }
    const text = typeof full === 'string' && full !== '' ? full : readable(row.preview, row.preview_algo);
    return text ? hideAndCut(text, SAID_MAX) : null;
  };
  return { before: one('<= ? ORDER BY r.timestamp DESC'), after: one('> ? ORDER BY r.timestamp') };
}

/** 그 차례의 사용량. 차례의 범위는 talk-turn.ts 와 같다. */
function spentIn(db: Database, { sessionId, turnId }: Opened): Pick<CodeChange, 'model' | 'weight' | 'ms'> {
  const turns = turnStarts(db, sessionId);
  const i = turnId === null ? -1 : turns.findIndex((t) => t.turn_id === turnId);
  if (i < 0) return { model: null, weight: null, ms: null };
  const { end } = db.query(`SELECT MAX(timestamp + COALESCE(duration_ms, 0)) AS end FROM requests
    WHERE session_id = ? AND turn_id = ? AND type IN ('tool_call', 'response')`).get(sessionId, turnId) as { end: number | null };
  const ms = end === null ? null : end - turns[i]!.at;
  const [from, to] = [i === 0 ? 0 : turns[i]!.at, turns[i + 1]?.at ?? Number.MAX_SAFE_INTEGER];
  const calls = talkCalls(db, sessionId).filter((c) => c.ts >= from && c.ts < to);
  return calls.length > 0 ? { ...spentBy(calls), ms } : { model: null, weight: null, ms };
}

export type CodeFileRows = Pick<CodeFileResponse, 'lines' | 'from' | 'filling'> & { hits: CodeHitRow[]; edits: Array<Omit<CodeEdit, 'name'>> };

/** 이 파일을 고친 기록이 하나라도 있나. 아무 파일이나 읽어 주지 않으려고 본다. */
export const hasCodeEdits = (db: Database, { path, isSame }: CodeFile): boolean => editsOf(db, path).some((e) => isSame(e.path));

/** 이름이 같은 파일의 고침, 새것부터. */
interface FileEdit extends Omit<CodeEdit, 'name'> { path: string }
function editsOf(db: Database, path: string): FileEdit[] {
  return db.query(`SELECT r.id, e.at, r.session_id AS sessionId, r.turn_id AS turnId, r.tool_detail AS path FROM code_edits e JOIN requests r ON r.id = e.request_id
    WHERE e.kind = 'edit' AND length(e.marks) > 0 AND (r.tool_detail = ?1 OR substr(r.tool_detail, -length(?2)) = ?2) ORDER BY e.at DESC`).all(path, `/${basename(path)}`) as FileEdit[];
}

/** 지금 그 파일의 줄마다 마지막으로 쓴 고침. 고침이 없는 줄은 그 파일을 다루며 그 줄을 적은 마지막 명령이다. */
export function getCodeFile(db: Database, file: CodeFile, text: string): CodeFileRows {
  const lines = text.split('\n');
  const left = new Set(lines.map(codeLine).filter(isTellingLine));
  const numbers = projectAliasNumbers(db);
  const hits: CodeHitRow[] = [];
  const wrote = new Map<string, number>();
  const take = (o: Opened | null): void => {
    if (!o) return;
    const mine = [...linesAbout(o, file)].filter((l) => left.delete(l));
    if (mine.length === 0) return;
    for (const l of mine) wrote.set(l, hits.length);
    hits.push(hitOf(o, numbers));
  };
  const edits = editsOf(db, file.path).filter((e) => file.isSame(e.path));
  for (const e of edits) if (left.size > 0) take(open(db, e.id, 'edit'));
  for (const id of commandsWith(db, left)) take(open(db, id, 'command'));
  const hidden = hideLines(lines);
  return { ...codeSpan(db), hits, edits: edits.map(({ path: _path, ...e }) => e), lines: lines.map((l, i) => ({ text: hidden[i]!, hit: wrote.get(codeLine(l)) ?? null })) };
}

/** 이 줄들의 지문이 든 명령, 새것부터. 그사이 주인을 찾은 줄만 든 명령은 건너뛴다. */
function* commandsWith(db: Database, left: ReadonlySet<string>): Generator<string> {
  const key = getActiveKey();
  const numberOf = (mark: Buffer): number => mark.readUIntBE(0, MARK_BYTES);
  const lineOf = new Map([...left].flatMap((l): Array<[number, string]> => [[numberOf(markOf(l, null)), l], ...(key ? [[numberOf(markOf(l, key)), l] as [number, string]] : [])]));
  const rows = iterateRows<{ id: string; marks: Uint8Array }>(db, "SELECT request_id AS id, marks FROM code_edits WHERE kind = 'command' AND marks IS NOT NULL ORDER BY at DESC");
  let given = 0;
  for (const { id, marks } of rows) {
    if (left.size === 0 || given >= OPENS_MAX) return;
    const held = Buffer.from(marks.buffer, marks.byteOffset, marks.byteLength);
    for (let at = 0; at < held.length; at += MARK_BYTES) {
      const line = lineOf.get(held.readUIntBE(at, MARK_BYTES));
      if (line !== undefined && left.has(line)) { given++; yield id; break; }
    }
  }
}
