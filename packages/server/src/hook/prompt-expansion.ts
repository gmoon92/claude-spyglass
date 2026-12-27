/**
 * hook 모듈 — UserPromptExpansion 으로 직접 부름(`/이름`)을 확정한다 (5.2 scope 2번)
 *
 * 왜 있나: 직접 부름은 UserPromptSubmit 첫 줄 정규식(slash-command.ts)으로 세 왔다. Claude Code 가 `/이름` 을 펼칠 때 보내는
 *   UserPromptExpansion 은 실제로 펼친 문서 이름(command_name)을 준다 — 있으면 이것을 쓰고, 없으면 정규식(대체 수단).
 *   예: 플러그인 짧은 이름 입력 `/example-skill` 은 정규식이 못 읽지만 확장은 `my-plugin:example-skill` 을 준다.
 *
 * 근거(공식 hooks 문서 code.claude.com/docs/en/hooks#userpromptexpansion):
 *   - 사용자가 친 명령이 프롬프트로 펼쳐질 때, Claude 에 닿기 전에 발생. `/이름` 직접 입력은 PreToolUse(Skill)를 거치지 않는다.
 *   - 순서: 턴마다 UserPromptSubmit 다음. 페이로드: expansion_type(slash_command|mcp_prompt)·command_name(앞 `/` 없음)·
 *     command_args·command_source·prompt. 수집 스크립트가 /events 로 보내 claude_events 에 그대로 남는다.
 *
 * 도착 순서: 훅이 둘 다 async 라 서버에는 어느 쪽이 먼저 올지 모른다 — 두 길이 같은 규칙(matchesTypedLine)을 쓴다.
 *   - 프롬프트 → 확장(문서 순서): linkExpansionToPrompt — 이미 저장된 프롬프트 행에 단다(events.ts).
 *   - 확장 → 프롬프트: slashCommandFromExpansion — 프롬프트를 저장할 때 정규식보다 먼저 쓴다(user-prompt-submit.handler.ts).
 *
 * 오탐 0(M1): 카탈로그(스킬·명령)에 있는 이름만, expansion_type 이 slash_command 일 때만. 같은 세션의 10초 안 프롬프트 중
 *   가장 최근 것이 그 명령 줄일 때만 — 첫 줄이 확장 prompt 와 같거나, `/` 로 시작하고 인자가 command_args 와 같다
 *   (이름은 짧은 이름 → 플러그인 이름으로 바뀔 수 있어 인자로 맞춘다). 글을 못 읽으면 달지 않는다.
 *   정규식이 이미 이름을 달았으면 그대로 둔다(일별 집계 트리거가 바뀐 이름을 되돌리지 않는다).
 */
import type { Database } from 'bun:sqlite';
import { decodeText, getActiveKey, getEventsByTypesInRange } from '@spyglass/storage';
import { isCatalogDoc } from './slash-command';
import { markSlashCommand } from './slash-command-backfill';

export const PROMPT_EXPANSION_EVENT = 'UserPromptExpansion';
/** 프롬프트와 확장을 같은 턴으로 볼 시간 — 두 훅은 같은 입력에서 연달아 나온다(도착 차이는 보통 수십 ms). */
export const EXPANSION_MATCH_WINDOW_MS = 10_000;
/**
 * 발생 시각이 뒤집힐 수 있는 폭. 두 훅은 거의 동시에 따로 뜨는 프로세스라, 나중에 처리한 쪽의 시각이 더 이를 수 있다.
 * 훅 하나의 제한 시간(1초)보다 크게 어긋나지 않는다.
 */
const HOOK_ORDER_SLACK_MS = 1_000;

interface ExpansionPayload {
  expansion_type?: unknown;
  command_name?: unknown;
  command_args?: unknown;
  prompt?: unknown;
}

const firstLine = (text: string): string => text.split('\n', 1)[0]!.trim();

/** 확장이 남길 직접 부름 이름 — slash_command 확장이고 카탈로그에 있을 때만. */
function expansionDocName(db: Database, p: ExpansionPayload): string | null {
  if (p.expansion_type !== 'slash_command' || typeof p.command_name !== 'string') return null;
  const name = p.command_name.replace(/^\//, '').trim();
  return name && isCatalogDoc(db, name) ? name : null;
}

/** 사용자가 친 첫 줄이 이 확장을 부른 명령 줄인가. */
function matchesTypedLine(typed: string, p: ExpansionPayload): boolean {
  const line = firstLine(typed);
  if (!line.startsWith('/')) return false;
  if (typeof p.prompt === 'string' && firstLine(p.prompt) === line) return true;
  const args = typeof p.command_args === 'string' ? p.command_args.trim() : '';
  const head = line.split(/\s/, 1)[0]!;
  return line.slice(head.length).trim() === args;
}

function parsePayload(text: string | null | undefined): ExpansionPayload | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as unknown;
    return typeof v === 'object' && v !== null ? (v as ExpansionPayload) : null;
  } catch {
    return null;
  }
}

function decodeOrNull(value: string | null, algo: string | null): string | null {
  try {
    return decodeText(value, algo, getActiveKey());
  } catch {
    return null;
  }
}

const SQL_LATEST_PROMPT = `
  SELECT id, turn_id, preview, preview_algo, slash_command FROM requests
  WHERE session_id = ? AND type = 'prompt' AND timestamp >= ? AND timestamp <= ?
  ORDER BY timestamp DESC, id DESC
  LIMIT 1
`;

/**
 * 프롬프트 → 확장(문서 순서): 같은 세션의 가장 최근 프롬프트(창 안)가 이 명령 줄이면 직접 부름으로 단다.
 * 호출: events.ts — /events 가 UserPromptExpansion 을 저장한 뒤. @returns 새로 달았나
 */
export function linkExpansionToPrompt(db: Database, sessionId: string, payload: unknown, at: number): boolean {
  const p = typeof payload === 'object' && payload !== null ? (payload as ExpansionPayload) : null;
  const name = p ? expansionDocName(db, p) : null;
  if (!p || !name) return false;
  const row = db.query(SQL_LATEST_PROMPT).get(sessionId, at - EXPANSION_MATCH_WINDOW_MS, at + HOOK_ORDER_SLACK_MS) as
    { id: string; turn_id: string | null; preview: string | null; preview_algo: string | null; slash_command: string | null } | null;
  if (!row || row.slash_command !== null) return false;
  const typed = decodeOrNull(row.preview, row.preview_algo);
  if (typed === null || !matchesTypedLine(typed, p)) return false;
  return markSlashCommand(db, row, name);
}

/**
 * 확장 → 프롬프트: 지금 저장할 프롬프트를 부른 확장이 먼저 와 있으면 그 이름. 없으면 null(정규식으로).
 * 호출: handlers/user-prompt-submit.handler.ts — resolveSlashCommand 보다 먼저.
 */
export function slashCommandFromExpansion(db: Database, sessionId: string, promptText: string | undefined, now: number): string | null {
  if (!promptText || !firstLine(promptText).startsWith('/')) return null;
  const [latest] = getEventsByTypesInRange(db, {
    eventTypes: [PROMPT_EXPANSION_EVENT], sessionId, fromTs: now - EXPANSION_MATCH_WINDOW_MS, toTs: now + HOOK_ORDER_SLACK_MS, limit: 1,
  });
  const p = parsePayload(latest?.payload);
  if (!p || !matchesTypedLine(promptText, p)) return null;
  return expansionDocName(db, p);
}
