/**
 * 요청 하나 — 무엇을 시켰고, 무엇을 했고, 어디서 막혔고, 무엇이라고 답했나. 응답의 모양은 @spyglass/types talk-asks.ts TalkTurn.
 *
 * 범위는 내가 한 말부터 그 답까지다. 사이에 낀 차례를 한 묶음으로 보는 규칙은 turn-group.ts 에만 있다. 묶음은 대화를 빈틈없이 나누므로
 * 묶음의 쓴 양을 더하면 한살이의 칸(picture-talk.ts)을 더한 것과 같다.
 * 하위 에이전트가 한 일은 단계로 세우지 않고, 쓴 양에만 든다. 글의 비밀번호와 키는 여기서 가린다.
 * 친 말이 사람 것인지 가리는 규칙은 서버에 있어 묶음의 입력을 모두 준다.
 * 호출자: server domain/talk-asks.ts
 */
import type { Database } from 'bun:sqlite';
import { hideAndCut, hideSecrets, type TalkTurn, type TalkTurnStep } from '@spyglass/types';
import { explainOf } from './again/explain';
import { unitId } from './again/read';
import { wallLine } from './again/wall-line';
import { wallKey } from './again/walls';
import { getEventsByTypesInRange } from './event';
import { parse, readable } from './now';
import { fullestReader, spentBy } from './picture-talk';
import { turnStarts } from './request/turn';
import { baseName, commandLine, EDITS, failedText, SEARCHES } from './talk-asks';
import { groupOf, saidAtEnd, type FindStops, type TurnGroup } from './turn-group';
import { talkCalls } from './usage/talk-calls';

/** 보통 열여섯 안쪽이다. 화면은 처음 열둘만 펴 둔다. */
const STEPS_MAX = 200;
const NAME_MAX = 200;
const ERROR_MAX = 4_000;

export interface TurnInput { id: string; turnId: string; at: number; origin: string | null; text: string | null }
export type TalkTurnRow = Omit<TalkTurn, 'asks' | 'notices' | 'origin' | 'to'> & { inputs: TurnInput[]; /** 묶음의 차례, 앞선 것부터. */ own: string[] };

interface Body { prompt?: string; text?: string; tool_input?: Record<string, unknown> }
interface Failure extends Body { tool_name?: string; error?: string; is_interrupt?: boolean; duration_ms?: number }

/** 모르는 차례면 null. findStops 는 대화 기록 파일에서 내가 멈춘 흔적을 찾는다. */
export function getTalkTurn(db: Database, talkId: string, turnId: string, findStops: FindStops): TalkTurnRow | null {
  const turns = turnStarts(db, talkId);
  const i = turns.findIndex((t) => t.turn_id === turnId);
  if (i < 0) return null;
  const group = groupOf(db, talkId, turns, i, findStops);
  const own = turns.slice(group.from, group.to + 1).map((t) => t.turn_id);
  const { at } = turns[group.from]!;
  // 첫 차례보다 앞선 기록은 첫 차례의 것이다.
  const range: Range = { from: group.from === 0 ? 0 : at, to: turns[group.to + 1]?.at ?? Number.MAX_SAFE_INTEGER };
  const calls = talkCalls(db, talkId).filter((c) => c.ts >= range.from && c.ts < range.to);
  const steps = stepsOf(db, talkId, range);
  const { end } = db.query(`SELECT MAX(timestamp + COALESCE(duration_ms, 0)) AS end FROM requests
    WHERE session_id = ? AND turn_id IN (SELECT value FROM json_each(?)) AND type IN ('tool_call', 'response')`).get(talkId, JSON.stringify(own)) as { end: number | null };
  const said = lastSaid(db, talkId, range);
  const answer = answerOf(group, said !== null && steps.some((s) => s.at > said.at) ? null : said?.text ?? null);
  const error = group.end === 'failed' ? hideAndCut(group.said ?? '', ERROR_MAX) || null : null;
  return {
    turnId, place: i + 1, own, at, index: group.from + 1, last: group.to + 1, turns: turns.length, prev: turns[group.from - 1]?.turn_id ?? null, next: turns[group.to + 1]?.turn_id ?? null,
    inputs: inputsOf(db, talkId, range), end: group.end, error,
    // Claude Code 는 오류 글도 답처럼 적는다. 같은 글을 두 번 보이지 않는다.
    answer, midway: answer !== null || said?.text === error ? null : said, steps: steps.slice(0, STEPS_MAX), more: Math.max(0, steps.length - STEPS_MAX),
    ...spentBy(calls), calls: calls.length, ...fullestReader(db, talkId)(calls), ms: end === null ? null : end - at,
  };
}

/**
 * 묶음의 답. said 는 그 뒤에 한 일이 없는 마지막 말이다. 그런 말이 기록에 없어도 끝날 때 훅이 준 글이 있으면 그것이 답이다.
 * 끝남 표시를 모으지 않은 기록은 마지막 말이 답인지 더 알 길이 없어 답으로 본다.
 */
const answerOf = (group: TurnGroup, said: string | null): string | null =>
  group.end === 'done' ? said ?? (group.said && hideSecrets(group.said)) : group.end === null && !group.known ? said : null;

/** to 는 들지 않는다. */
interface Range { from: number; to: number }
interface Saved { preview: string | null; preview_algo: string | null; payload: string | null; payload_algo: string | null }

const bodyOf = (row: Pick<Saved, 'payload' | 'payload_algo'>): Body => parse(readable(row.payload, row.payload_algo) ?? '') as Body;

/** 미리보기는 2,000자까지라 본문이 먼저다. 본문을 정리했으면 미리보기만 남는다. */
const textOf = (row: Saved, field: 'prompt' | 'text'): string | null => {
  const full = bodyOf(row)[field];
  const text = typeof full === 'string' && full !== '' ? full : readable(row.preview, row.preview_algo);
  return text === null ? null : hideSecrets(text);
};

function inputsOf(db: Database, talkId: string, { from, to }: Range): TurnInput[] {
  const rows = db.query(`SELECT r.id, r.turn_id AS turnId, r.timestamp AS at, r.prompt_origin AS origin, r.preview, r.preview_algo, p.payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
    WHERE r.session_id = ? AND r.type = 'prompt' AND r.timestamp >= ? AND r.timestamp < ? ORDER BY r.timestamp, r.id`).all(talkId, from, to) as Array<Saved & Omit<TurnInput, 'text'>>;
  return rows.map((r) => ({ id: r.id, turnId: r.turnId, at: r.at, origin: r.origin, text: textOf(r, 'prompt') }));
}

/** 그 사이에 마지막으로 한 말. 그 뒤에 한 일이 없으면 답이다. */
function lastSaid(db: Database, talkId: string, { from, to }: Range): { at: number; text: string } | null {
  const row = db.query(`SELECT r.timestamp AS at, r.preview, r.preview_algo, p.payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
    WHERE r.session_id = ? AND r.type = 'response' AND r.agent_id IS NULL AND r.timestamp >= ? AND r.timestamp < ? ORDER BY r.timestamp DESC LIMIT 1`).get(talkId, from, to) as (Saved & { at: number }) | null;
  const text = row && textOf(row, 'text');
  return row && text ? { at: row.at, text } : null;
}

/** 그때 뒤로 to 전까지 한 일이 더 있나. 단계로 세우는 것과 같은 것을 본다. */
function hasWorkedAfter(db: Database, talkId: string, at: number, to = Number.MAX_SAFE_INTEGER): boolean {
  if (db.query(`SELECT 1 FROM requests r WHERE r.session_id = ? AND r.timestamp > ? AND r.timestamp < ? AND ${IS_STEP} LIMIT 1`).get(talkId, at, to)) return true;
  // 막힌 것은 본문을 읽어야 사람이 멈춘 것인지 안다. 그때 뒤로 하나도 없으면 읽지 않는다.
  if (!db.query(`SELECT 1 FROM claude_events INDEXED BY idx_events_session_time WHERE session_id = ? AND timestamp > ? AND timestamp < ? AND event_type = 'PostToolUseFailure' LIMIT 1`).get(talkId, at, to)) return false;
  return failuresOf(db, talkId, { from: at + 1, to }).length > 0;
}

/**
 * 그 대화의 마지막 답. said 는 기록에 남은 마지막 말이다. 그 뒤로 일한 것이 있거나, 말 없이 끝난 요청이 더 있거나, 말이 남지 않았으면
 * 마지막으로 끝날 때 훅이 준 글을 본다. 마지막 요청이 아직 끝나지 않았으면 앞의 답이고, 일한 것이 더 있으면 null.
 * 끝났는데 글이 없으면 answerBeforeNotices 를 본다.
 */
export function lastAnswerText(db: Database, talkId: string, said: { at: number; text: string } | null, now: number): string | null {
  const asked = (db.query(`SELECT MAX(timestamp) AS at FROM requests INDEXED BY idx_requests_session_type_ts_asc WHERE session_id = ? AND type = 'prompt' AND timestamp <= ?`).get(talkId, now) as { at: number | null }).at ?? 0;
  const last = said && !hasWorkedAfter(db, talkId, said.at) ? said : null;
  if (last && last.at >= asked) return last.text;
  const end = db.query(`SELECT event_type AS type, timestamp AS at, payload, payload_algo AS algo FROM claude_events INDEXED BY idx_events_session_time
    WHERE session_id = ?1 AND timestamp <= ?2 AND timestamp >= ?3
      AND agent_id IS NULL AND event_type IN ('Stop', 'StopFailure') ORDER BY timestamp DESC LIMIT 1`).get(talkId, now, asked) as { type: string; at: number; payload: string; algo: string | null } | null;
  if (!end && last) return last.text;
  if (!end || hasWorkedAfter(db, talkId, end.at)) return null;
  return (end.type === 'Stop' ? saidAtEnd(readable(end.payload, end.algo) ?? '') : null) ?? answerBeforeNotices(db, talkId, now);
}

/** 답 없이 끝난 자동 알림을 거슬러 올라가 처음 만나는 답. 그 사이에 답 없이 끝난 내 요청이 있으면 앞 요청의 답을 대신 보이지 않고 null. */
function answerBeforeNotices(db: Database, talkId: string, now: number): string | null {
  const turns = turnStarts(db, talkId).filter((t) => t.at <= now);
  for (let i = turns.length - 1; i >= 0;) {
    const group = groupOf(db, talkId, turns, i);
    // 묶음의 마지막 차례에 한 말만 답이다. 그 앞 차례의 말은 도중에 한 것이다.
    const range: Range = { from: turns[group.to]!.at, to: turns[group.to + 1]?.at ?? Number.MAX_SAFE_INTEGER };
    const said = lastSaid(db, talkId, range);
    const answer = answerOf(group, said && !hasWorkedAfter(db, talkId, said.at, range.to) ? said.text : null);
    if (answer !== null) return answer;
    if (!turns.slice(group.from, group.to + 1).every((t) => isNotice(db, talkId, t.turn_id))) return null;
    i = group.from - 1;
  }
  return null;
}

/** 자동 알림만으로 열린 차례인가. 누가 보냈는지 모르는 글이 있으면 아니다. */
const isNotice = (db: Database, talkId: string, turnId: string): boolean =>
  (db.query(`SELECT COUNT(*) > 0 AND COUNT(*) = COUNT(CASE WHEN prompt_origin = 'auto' THEN 1 END) AS only FROM requests INDEXED BY idx_requests_session_type_turn_ts
    WHERE session_id = ? AND type = 'prompt' AND turn_id = ?`).get(talkId, turnId) as { only: number }).only === 1;

/** 단계로 세우는 끝난 일. 하위 에이전트가 한 일은 뺀다. */
const IS_STEP = `r.type = 'tool_call' AND r.agent_id IS NULL AND r.tool_name IS NOT NULL AND (r.event_type IS NULL OR r.event_type = 'tool')`;

function stepsOf(db: Database, talkId: string, { from, to }: Range): TalkTurnStep[] {
  const done = db.query(`SELECT r.id, r.timestamp AS at, r.tool_name AS tool, r.tool_detail AS detail, r.duration_ms AS ms,
      CASE WHEN r.tool_name IN ('Bash', 'Agent') THEN p.payload END AS payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
    WHERE r.session_id = ? AND r.timestamp >= ? AND r.timestamp < ? AND ${IS_STEP} ORDER BY r.timestamp, r.id`)
    .all(talkId, from, to) as Array<Pick<Saved, 'payload' | 'payload_algo'> & { id: string; at: number; tool: string; detail: string | null; ms: number | null }>;
  return [
    ...done.map((r): TalkTurnStep => ({
      id: r.id, at: r.at, kind: kindOf(r.tool), name: nameOfCall(r.tool, r, r.detail), ms: r.ms, error: null,
    })),
    ...failuresOf(db, talkId, { from, to }),
  ].sort((a, b) => a.at - b.at);
}

function failuresOf(db: Database, talkId: string, { from, to }: Range): TalkTurnStep[] {
  const failed = getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], sessionId: talkId, fromTs: from, toTs: to - 1, rareInSession: true, limit: STEPS_MAX });
  return failed.flatMap((e): TalkTurnStep[] => {
    const { tool_name: tool = '', tool_input: input = {}, error = '', is_interrupt, duration_ms } = parse(e.payload) as Failure;
    // 사람이 멈춘 것은 막힌 것이 아니다.
    if (is_interrupt || e.agent_id) return [];
    return [{ id: e.event_id, at: e.timestamp, kind: kindOf(tool), name: nameOf(tool, input, null), ms: duration_ms ?? null, error: hideAndCut(error, ERROR_MAX), ...wallOf(tool, error) }];
  });
}

/** 「또」가 세는 것과 같은 규칙으로 풀이의 열쇠와 번호를 정한다. */
function wallOf(tool: string, error: string): Pick<TalkTurnStep, 'wall'> {
  const line = wallLine(tool, error);
  if (!line) return {};
  const explain = explainOf(error, line);
  const again = line.sort === 'wall' ? unitId({ key: wallKey(tool, line.text), explain }) : null;
  return explain === null && again === null ? {} : { wall: { explain, again } };
}

export function kindOf(tool: string): TalkTurnStep['kind'] {
  if (EDITS.has(tool)) return 'edit';
  if (SEARCHES.has(tool) || tool === 'WebFetch') return 'search';
  const kinds: Record<string, TalkTurnStep['kind']> = { Read: 'read', Write: 'write', Bash: 'run', Skill: 'skill', Agent: 'agent', AskUserQuestion: 'question' };
  return kinds[tool] ?? 'use';
}

/** 끝난 것 하나의 이름. 본문을 정리했으면 detail 로만 짓는다. */
export const nameOfCall = (tool: string, row: Partial<Pick<Saved, 'payload' | 'payload_algo'>>, detail: string | null): string =>
  nameOf(tool, row.payload ? bodyOf({ payload: row.payload, payload_algo: row.payload_algo ?? null }).tool_input ?? {} : {}, detail);

/** 도구에 넣은 것만 알 때의 이름. */
export const nameOfInput = (tool: string, input: Record<string, unknown>): string => nameOf(tool, input, null);

/** 사람이 읽을 이름 — 명령과 맡긴 일은 Claude 가 적은 설명이 먼저다. detail 은 수집이 저장해 둔 한 줄이고, 막힌 것에는 없다. */
function nameOf(tool: string, input: Record<string, unknown>, detail: string | null): string {
  const said = typeof input.description === 'string' ? input.description.trim() : '';
  const name = ((): string => {
    if (tool.startsWith('mcp__')) return tool.split('__').slice(1).join(' ');
    if (kindOf(tool) === 'use') return tool;
    if (said) return said;
    if (detail === null) return failedText(tool, input);
    if (tool === 'Bash') return commandLine(typeof input.command === 'string' ? input.command : detail);
    if (EDITS.has(tool) || tool === 'Write' || tool === 'Read') return baseName(detail);
    // 저장된 글은 「Q×2 물음 → 고른 답」 모양이다.
    return tool === 'AskUserQuestion' ? detail.replace(/^Q×\d+ /, '') : detail;
  })();
  return hideAndCut(name, NAME_MAX);
}
