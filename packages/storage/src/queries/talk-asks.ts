/**
 * 대화의 「자세히」 — 내가 한 부탁의 후보, 부탁마다 한 일, 펼친 부탁의 단계, 대화 길이. 응답의 모양은 @spyglass/types talk-asks.ts.
 *
 * 한 일은 글과 따로 읽는다 — 도구 이름은 행에서 읽어야 해서, 긴 대화를 처음 열 때 글보다 수십 배 느리다.
 * 하위 에이전트가 한 일은 넣지 않는다. 부른 것만 한 단계다.
 * 호출자: server domain/talk-asks.ts
 */
import type { Database } from 'bun:sqlite';
import { hideAndCut, hideSecrets, type AskDid, type TalkStep } from '@spyglass/types';
import { firstSentence } from './answer-text';
import { getEventsByTypesInRange } from './event';
import { parse, readable } from './now';
import { getMainThreadContextByTurn } from './proxy';
import type { SessionPromptPreview } from './session/prompt-previews';

/** 한 부탁의 단계는 보통 열여섯, 많으면 수백이다. 화면은 마지막 몇 개만 보이고 나머지를 접는다. */
const STEPS_MAX = 200;
const TEXT_MAX = 200;
const FAILURES_MAX = 200;
const BARS = 8;

export type AskCandidate = SessionPromptPreview & { turn_id: string | null };

/** 사람 것이거나 아직 분류 전인 입력 모두, 앞선 것부터. 사람 것인지는 서버가 가린다. */
export function listAskCandidates(db: Database, sessionId: string): AskCandidate[] {
  const rows = db.query(`
    SELECT id, turn_id, timestamp, preview, preview_algo, prompt_origin FROM requests
     WHERE session_id = ? AND type = 'prompt' AND (prompt_origin = 'human' OR prompt_origin IS NULL) ORDER BY timestamp, id
  `).all(sessionId) as Array<{ id: string; turn_id: string | null; timestamp: number; preview: string | null; preview_algo: string | null; prompt_origin: 'human' | null }>;
  return rows.map((r) => ({
    request_id: r.id, turn_id: r.turn_id, timestamp: r.timestamp, text: readable(r.preview, r.preview_algo), prompt_origin: r.prompt_origin,
  }));
}

/** 그 턴이 시작된 때. 모르는 턴이면 null. */
export function turnStartedAt(db: Database, sessionId: string, turnId: string): number | null {
  return (db.query('SELECT MIN(timestamp) AS at FROM requests WHERE session_id = ? AND turn_id = ?').get(sessionId, turnId) as { at: number | null }).at;
}

export const EDITS = new Set(['Edit', 'MultiEdit', 'NotebookEdit']);

/** 그 대화가, turnIds 를 주면 그 차례들이 편집 도구로 만들거나 고친 파일의 수. 임시 폴더의 것은 뺀다. 명령으로 바꾼 것은 모른다. */
export function countEditedFiles(db: Database, talkId: string, turnIds?: readonly string[]): number {
  return new Set(turnIds ? turnIds.flatMap((id) => editedPaths(db, talkId, id)) : editedPaths(db, talkId)).size;
}

function editedPaths(db: Database, talkId: string, turnId?: string): string[] {
  const rows = db.query(`SELECT DISTINCT tool_detail AS path FROM requests
    WHERE session_id = ? ${turnId === undefined ? '' : 'AND turn_id = ?'} AND type = 'tool_call' AND event_type = 'tool'
      AND tool_name IN ('Write', 'Edit', 'MultiEdit', 'NotebookEdit') AND tool_detail <> ''`).all(...(turnId === undefined ? [talkId] : [talkId, turnId])) as Array<{ path: string }>;
  return rows.map(({ path }) => path).filter((path) => !isTemp(path));
}
export const SEARCHES = new Set(['Grep', 'Glob', 'WebSearch']);
/** 임시 폴더는 사람이 볼 파일이 아니다. */
const isTemp = (path: string): boolean => /^(\/private)?\/tmp\/|\/\.tmp\//.test(path);

/** 큰 것부터. */
const WEIGHT = ['edit', 'write', 'agent', 'run', 'read', 'use', 'answer'] as const satisfies readonly AskDid[];
type Work = (typeof WEIGHT)[number];

/** 할 일 적기나 메일 같은 살림 도구는 한 일로 세지 않는다. */
function workOf(tool: string | null, detail: string | null): Work | null {
  if (tool === null) return null;
  if (EDITS.has(tool) || tool === 'Write') return detail === null || isTemp(detail) ? null : tool === 'Write' ? 'write' : 'edit';
  if (tool === 'Agent') return 'agent';
  if (tool === 'Bash') return 'run';
  if (['Read', 'Grep', 'Glob'].includes(tool)) return 'read';
  return ['Skill', 'WebSearch', 'WebFetch', 'AskUserQuestion'].includes(tool) || tool.startsWith('mcp__') ? 'use' : null;
}

/** 부탁마다 한 일 가운데 가장 큰 것. asks 는 앞선 것부터다. 끝낸 일도 답도 없으면 답에 없다. */
export function getAskDid(db: Database, sessionId: string, asks: readonly { id: string; at: number }[]): Map<string, Work> {
  const rows = db.query(`
    SELECT timestamp, type, tool_name, CASE WHEN tool_name IN ('Edit', 'MultiEdit', 'NotebookEdit', 'Write') THEN tool_detail END, event_type
      FROM requests WHERE session_id = ? AND type IN ('tool_call', 'response') AND agent_id IS NULL ORDER BY timestamp
  `).values(sessionId) as Array<[number, string, string | null, string | null, string | null]>;
  const out = new Map<string, Work>();
  const tried = new Set<string>();
  let i = -1;
  for (const [at, type, tool, detail, event] of rows) {
    while (i + 1 < asks.length && asks[i + 1]!.at <= at) i++;
    if (i < 0) continue;
    const { id } = asks[i]!;
    // 실패한 호출은 끝난 기록이 없다. 해 보다 만 부탁을 「답만 함」이라고 하지 않는다.
    if (event === 'pre_tool') { tried.add(id); continue; }
    const work = type === 'response' ? 'answer' : workOf(tool, detail);
    const was = out.get(id);
    if (work && (!was || WEIGHT.indexOf(work) < WEIGHT.indexOf(was))) out.set(id, work);
  }
  for (const id of tried) if (out.get(id) === 'answer') out.delete(id);
  return out;
}

interface Range { from: number; /** 이 시각은 들지 않는다. 마지막 부탁이면 null. */ to: number | null }
interface ToolRow { at: number; tool: string; detail: string | null; command: string | null; algo: string | null }
interface FailurePayload { tool_name?: string; tool_input?: Record<string, unknown>; is_interrupt?: boolean }

/** 한 부탁에서 한 일, 앞선 것부터. 많으면 마지막 것들만 주고 앞에서 던 수를 more 로 준다. */
export function getAskSteps(db: Database, sessionId: string, { from, to }: Range): { steps: TalkStep[]; more: number; answer: string | null } {
  const last = (to ?? Number.MAX_SAFE_INTEGER) - 1;
  const tools = db.query(`
    SELECT timestamp AS at, tool_name AS tool, tool_detail AS detail, tool_command AS command, tool_command_algo AS algo FROM requests
     WHERE session_id = ? AND type = 'tool_call' AND timestamp >= ? AND timestamp <= ? AND agent_id IS NULL
       AND tool_name IS NOT NULL AND (event_type IS NULL OR event_type = 'tool') ORDER BY timestamp, id
  `).all(sessionId, from, last) as ToolRow[];
  const answer = db.query(`
    SELECT preview, preview_algo FROM requests
     WHERE session_id = ? AND type = 'response' AND timestamp >= ? AND timestamp <= ? AND agent_id IS NULL ORDER BY timestamp DESC LIMIT 1
  `).get(sessionId, from, last) as { preview: string | null; preview_algo: string | null } | null;
  const placed = [...stepsOf(tools), ...failuresOf(db, sessionId, from, last, tools.at(-1)?.at ?? 0)].sort((a, b) => a.at - b.at).map((x) => x.step);
  const steps = placed.slice(-STEPS_MAX);
  return { steps, more: placed.length - steps.length, answer: firstSentence(readable(answer?.preview ?? null, answer?.preview_algo ?? null) ?? '') };
}

interface Placed { at: number; step: TalkStep }

/** 같은 것은 처음 한 자리에 한 번만 둔다. 명령은 되풀이해도 바로 이어질 때만 묶는다. */
function stepsOf(rows: ToolRow[]): Placed[] {
  const out: Placed[] = [];
  const read = new Set(rows.filter((r) => r.tool === 'Read' && r.detail).map((r) => r.detail!));
  const edited = [...new Set(rows.filter((r) => (EDITS.has(r.tool) || r.tool === 'Write') && r.detail).map((r) => r.detail!))];
  const seen = new Set<string>();
  const once = (at: number, key: string, step: TalkStep): void => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ at, step });
  };
  for (const r of rows) {
    if (r.tool === 'Bash') {
      const text = commandLine(readable(r.command, r.algo) ?? r.detail ?? '');
      const before = out.at(-1)?.step;
      if (text && !(before?.kind === 'run' && before.text === text)) out.push({ at: r.at, step: { kind: 'run', text } });
      continue;
    }
    if (r.tool.startsWith('mcp__')) {
      const name = r.tool.split('__')[1]!;
      once(r.at, `use:${name}`, { kind: 'use', name });
      continue;
    }
    if (!r.detail) continue;
    const text = hideAndCut(r.detail, TEXT_MAX);
    if (r.tool === 'Read') once(r.at, 'read', { kind: 'read', count: read.size, name: read.size === 1 ? baseName(r.detail) : null });
    else if (EDITS.has(r.tool) || r.tool === 'Write') {
      // 쓰고 나서 고친 파일은 한 줄이면 된다.
      if (!isTemp(r.detail)) once(r.at, `file:${r.detail}`, { kind: r.tool === 'Write' ? 'write' : 'edit', name: nameAmong(r.detail, edited) });
    } else if (r.tool === 'Skill') once(r.at, `skill:${text}`, { kind: 'skill', name: text });
    else if (r.tool === 'Agent') once(r.at, `agent:${text}`, { kind: 'agent', name: text });
    else if (r.tool === 'WebFetch' || SEARCHES.has(r.tool)) once(r.at, `web:${text}`, { kind: 'web', text });
    // 저장된 글은 「Q×2 물음 → 고른 답」 모양이다.
    else if (r.tool === 'AskUserQuestion') out.push({ at: r.at, step: { kind: 'question', text: text.replace(/^Q×\d+ /, '').split(' → ')[0]! } });
  }
  return out;
}

export const baseName = (path: string): string => path.split(/[\\/]/).findLast((x) => x !== '') ?? path;

/** 이름이 같은 파일이 또 있으면 폴더를 붙인다. */
function nameAmong(path: string, all: readonly string[]): string {
  const name = baseName(path);
  return all.some((p) => p !== path && baseName(p) === name) ? path.split(/[\\/]/).slice(-2).join('/') : name;
}

/** 명령의 첫 줄. 주석과 폴더를 옮기는 앞머리는 무엇을 했는지 말해 주지 않는다. */
export function commandLine(command: string): string {
  const hidden = hideSecrets(command);
  const lines = hidden.split('\n').map((l) => l.trim().replace(/^cd\s+("[^"]*"|'[^']*'|[^\s;&]+)\s*(&&|;|$)\s*/, '')).filter((l) => l !== '' && !l.startsWith('#'));
  return (lines[0] ?? hidden.trim()).slice(0, TEXT_MAX);
}

/** 한 번 실패하고 다른 길을 찾은 것은 뺀다 — 거의 모든 부탁에 있다. 되풀이했거나 그 뒤로 끝낸 일이 없는 것만 준다. */
function failuresOf(db: Database, sessionId: string, from: number, last: number, doneAt: number): Placed[] {
  const events = getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], sessionId, fromTs: from, toTs: last, limit: FAILURES_MAX }).reverse();
  const same = new Map<string, { at: number; text: string; count: number }>();
  for (const e of events) {
    const { tool_name: tool = '', tool_input: input = {}, is_interrupt } = parse(e.payload) as FailurePayload;
    // 사람이 멈춘 것은 실패가 아니다.
    if (is_interrupt || e.agent_id) continue;
    const text = failedText(tool, input);
    const key = `${tool}:${text}`;
    same.set(key, { at: e.timestamp, text, count: (same.get(key)?.count ?? 0) + 1 });
  }
  return [...same.values()].filter((f) => f.count > 1 || f.at > doneAt).map(({ at, text, count }) => ({ at, step: { kind: 'failed', text, count } }));
}

export function failedText(tool: string, input: Record<string, unknown>): string {
  if (typeof input.command === 'string') return commandLine(input.command);
  if (typeof input.file_path === 'string') return baseName(input.file_path);
  const other = ['description', 'pattern', 'url', 'query'].map((f) => input[f]).find((v): v is string => typeof v === 'string' && v.trim() !== '');
  return other ? hideAndCut(other.trim(), TEXT_MAX) : tool;
}

/** 대화가 길어진 모습 — 턴을 앞뒤로 여덟 묶음으로 나눠 묶음의 마지막 길이를 준다. */
export function getTalkLengthBars(db: Database, sessionId: string): number[] {
  const all = [...getMainThreadContextByTurn(db, sessionId).values()].map((c) => c.tokens).filter((n) => n > 0);
  const n = Math.min(BARS, all.length);
  return Array.from({ length: n }, (_, i) => all[Math.ceil(((i + 1) * all.length) / n) - 1]!);
}
