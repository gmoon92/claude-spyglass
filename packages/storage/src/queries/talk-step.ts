/**
 * 한 일 하나에 넣은 것과 받은 것 — 차례(talk-turn.ts)의 단계를 눌렀을 때만 읽는다. 응답의 모양은 @spyglass/types talk-asks.ts TalkStepBody.
 *
 * 도구마다 칸이 달라 이름을 정해 두지 않고, 글이 든 칸을 모두 차례대로 준다. 비밀번호와 키는 자르기 전에 칸마다 가린다.
 * 호출자: server routes/talk-asks.ts
 */
import type { Database } from 'bun:sqlite';
import { hideSecrets, type TalkStepBody, type TalkStepPart } from '@spyglass/types';
import { getEventsByTypesInRange } from './event';
import { parse, readable } from './now';

/** 파일 하나를 통째로 읽은 것도 온다. 화면은 이만큼만 편다. */
const PART_MAX = 10_000;
const SAME_MS_MAX = 50;

/** at 은 그 단계의 시각. 막힌 것은 보관 폴더로 옮겨졌을 수 있어 시각으로 찾는다. 모르는 단계면 null. */
export function getTalkStep(db: Database, talkId: string, stepId: string, at: number): TalkStepBody | null {
  const row = db.query(`SELECT p.payload, p.payload_algo FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
    WHERE r.id = ? AND r.session_id = ? AND r.type = 'tool_call'`).get(stepId, talkId) as { payload: string | null; payload_algo: string | null } | null;
  if (row) {
    const body = parse(readable(row.payload, row.payload_algo) ?? '') as { tool_input?: unknown; tool_response?: unknown };
    return bodyOf(body.tool_input, body.tool_response);
  }
  const failed = getEventsByTypesInRange(db, { eventTypes: ['PostToolUseFailure'], sessionId: talkId, fromTs: at, toTs: at, rareInSession: true, limit: SAME_MS_MAX })
    .find((e) => e.event_id === stepId);
  if (!failed) return null;
  const body = parse(failed.payload) as { tool_input?: unknown; error?: unknown };
  return bodyOf(body.tool_input, body.error);
}

function bodyOf(input: unknown, output: unknown): TalkStepBody {
  const given = partsOf(hideWhole(input));
  // 고치기의 답은 넣은 글을 그대로 되돌려 준다.
  const said = new Set(given.map((p) => p.text));
  return { given, got: partsOf(hideWhole(output)).filter((p) => !said.has(p.text)) };
}

/** 값만 보아서는 모르는 것이 있어 통째로 먼저 가린다: 칸의 이름이 비밀번호인 것, 줄의 목록으로 나뉜 키. */
function hideWhole(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  try {
    return JSON.parse(hideSecrets(JSON.stringify(value)));
  } catch {
    return value;
  }
}

function partsOf(value: unknown, name: string | null = null): TalkStepPart[] {
  if (value === null || value === undefined || value === '' || value === false) return [];
  if (typeof value !== 'object') return [part(name, String(value))];
  if (!Array.isArray(value)) return Object.entries(value).flatMap(([key, v]) => (key === 'base64' ? [] : partsOf(v, name === null ? key : `${name}.${key}`)));
  if (value.length === 0) return [];
  const texts = value.map((v) => (v as { type?: unknown; text?: unknown } | null)?.text);
  return [part(name, texts.every((text) => typeof text === 'string') ? texts.join('\n\n') : JSON.stringify(hideEach(value), null, 2))];
}

/** JSON 으로 만들기 전에 글자 값마다 가린다. 만든 뒤에 가리면 따옴표가 어긋날 수 있다. */
const hideEach = (value: unknown[]): unknown => JSON.parse(JSON.stringify(value, (key, v) => (key === 'base64' ? undefined : typeof v === 'string' ? hideSecrets(v) : v)));

function part(name: string | null, raw: string): TalkStepPart {
  const text = hideSecrets(raw);
  return { name, text: text.slice(0, PART_MAX), more: Math.max(0, text.length - PART_MAX) };
}
