/**
 * 지금 내가 움직일 일 — 나를 기다리는 대화, 막힌 대화, 그사이 끝난 대화, 도는 대화. 응답의 모양은 @spyglass/types now.ts.
 *
 * 지금 시각은 부르는 쪽이 준다. now 뒤의 기록은 보지 않는다.
 * 워커(hub_role worker)의 물음과 막힘은 띄운 세션이 돌보므로 올리지 않는다. 역할 표시가 없는 세션은 Orca 터미널에서 돌아도
 * 사람이 쓰는 대화로 본다 — 놓치면 나를 기다리는 물음이 사라진다.
 *
 * 이름(name)과 마지막 부탁(ask)은 입력이 사람 것인지 가리는 규칙이 서버에 있어 여기서 주지 않는다.
 * 호출자: server routes/now.ts (GET /api/now), alerts/facts.ts(listAsks)
 */
import type { Database } from 'bun:sqlite';
import type { NowFinished, NowRunning, NowWaiting, TalkState } from '@spyglass/types';
import { hideAndCut } from '@spyglass/types';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { firstSentence } from './answer-text';
import { getEventsByTypesInRange, parsePayload as parse } from './event';
import { indexedBy } from './first-screen-indexes';
import { getFrictionSummary, type FrictionRepeatRow } from './friction';
import type { FrictionCause } from './friction-cause';
import { isPutAway } from './now-away';
import { refreshMcpDetails } from './request/mcp-detail';
import { LIVE_STALE_THRESHOLD_MS } from './session';
import type { SessionPromptPreview } from './session/prompt-previews';
import { listSessionStates, type SessionStateRow } from './session-state';
import { lastAnswerText } from './talk-turn';

export { parse };

const FINISHED_ROWS = 5;
const TEXT_MAX = 200;
/** 기다리는 물음은 앱 밖에서 이것만 보고 답하므로 길게 준다. */
const ASK_MAX = 4_000;
/** 답한 뒤 이만큼 조용해야 끝난 것으로 본다 — 하위 에이전트를 쓴 대화의 절반 넘게가 5분 안에 스스로 이어 간다. */
const QUIET_MS = 5 * 60_000;
/** 막힘에 싣는 해 본 일의 수. */
const TRIES_MAX = 5;
/** 마지막 부탁의 후보 수 — 마지막 입력이 알림이나 짧은 맞장구면 그 앞을 본다. */
const ASK_CANDIDATES = 20;

const URGENCY: ReadonlyArray<NowWaiting['kind']> = ['permission', 'question', 'stuck'];

/** 서버가 이름과 마지막 부탁을 채우기 전의 줄. */
type Unnamed<T> = Omit<T, 'name' | 'ask'>;
export type WaitingRow = Unnamed<NowWaiting>;
export type FinishedRow = Unnamed<NowFinished>;
export type RunningRow = Unnamed<NowRunning>;

export interface NowSummary {
  asOf: number;
  waiting: WaitingRow[];
  finished: { rows: FinishedRow[]; more: number; workers: number };
  running: RunningRow[];
  settling: string[];
}

export const isHubWorker = (s: Pick<SessionStateRow, 'hubRole'>): boolean => s.hubRole === 'worker';

export function getNow(db: Database, { now, since }: { now: number; since: number }): NowSummary {
  const states = listSessionStates(db, { now, activeSince: Math.min(since, now - LIVE_STALE_THRESHOLD_MS) });
  const mine = states.filter((s) => !isHubWorker(s));
  const shown = shownStates(db, now, mine);
  const is = (s: SessionStateRow, state: TalkState): boolean => shown.get(s.id)?.state === state;
  const byUrgency = (a: WaitingRow, b: WaitingRow): number => URGENCY.indexOf(a.kind) - URGENCY.indexOf(b.kind) || a.at - b.at;
  return {
    asOf: now,
    waiting: [...shown.values()].flatMap((s) => s.asks).sort(byUrgency),
    // 막힌 채 답을 마친 대화는 끝난 것이 아니다.
    finished: finishedRows(db, now, since, states.filter((s) => !is(s, 'stuck'))),
    // 막힌 줄이 이미 나온 대화는 되풀이하지 않는다.
    running: mine.filter((s) => s.state === 'running' && shown.get(s.id)!.asks.length === 0).sort((a, b) => b.startedAt - a.startedAt)
      .map((s) => ({ sessionId: s.id, project: s.project, projectAliasNo: s.projectAliasNo, at: s.startedAt, doing: doingOf(db, s.id, now) })),
    settling: mine.filter((s) => s.state === 'resting' && is(s, 'answered') && now - s.startedAt < QUIET_MS).map((s) => s.id),
  };
}

export interface ShownState {
  state: TalkState;
  /** 일하는 중이거나 나를 기다린다. */
  live: boolean;
  /** 나를 기다리는 까닭, 늦은 것부터. 치운 것은 없으므로 waiting 과 stuck 이어도 빌 수 있다. */
  asks: WaitingRow[];
}

/**
 * 화면에 보일 상태를 정하는 한 곳. 「오늘」, 「대화」, 그림, 메뉴 막대가 모두 이 값을 읽는다.
 * 마지막 기록만으로 아는 것(session-state.ts)에 이어진 실패와, 창을 닫거나 기록이 끊긴 뒤에도 답을 마쳤는지를 더한다.
 */
export function shownStates(db: Database, now: number, sessions: SessionStateRow[]): Map<string, ShownState> {
  const working = sessions.filter((s) => s.state === 'running' || s.state === 'resting');
  const stuck = Map.groupBy(working.length > 0 ? stuckRows(db, now, working) : [], (w) => w.sessionId);
  return new Map(sessions.map((s): [string, ShownState] => {
    if (s.state === 'waiting') return [s.id, { state: 'waiting', live: true, asks: [firstAsk(db, s)].filter((w) => w !== null) }];
    const failing = stuck.get(s.id);
    if (failing) return [s.id, { state: 'stuck', live: s.state === 'running', asks: failing.filter((w) => !isPutAway(db, w.kind, w)).sort((a, b) => b.at - a.at) }];
    if (s.state === 'running') return [s.id, { state: 'running', live: true, asks: [] }];
    return [s.id, { state: s.state === 'ended' ? 'ended' : s.last === 'resting' || hasAnswered(db, s.id) ? 'answered' : 'stopped', live: false, asks: [] }];
  }));
}

/** 답을 마친 뒤로 새 일이 없는가. 설정이 바뀐 기록 따위가 뒤에 남으면 마지막 기록만으로는 알 수 없다. */
export function hasAnswered(db: Database, sessionId: string): boolean {
  return db.query(`
    SELECT 1 FROM claude_events ${indexedBy(db, 'idx_events_session_recent', 'idx_events_session_time')} WHERE session_id = ?1 AND event_type IN ('Stop', 'StopFailure')
       AND timestamp >= COALESCE((SELECT MAX(timestamp) FROM requests INDEXED BY idx_requests_session_type_ts_asc WHERE session_id = ?1 AND type IN ('prompt', 'tool_call')), 0) LIMIT 1
  `).get(sessionId) !== null;
}

/** 내 대화마다 지금 답을 기다리는 물음. */
export function listAsks(db: Database, now: number): WaitingRow[] {
  return listSessionStates(db, { now, activeSince: now - LIVE_STALE_THRESHOLD_MS })
    .filter((s) => s.state === 'waiting' && !isHubWorker(s)).flatMap((s) => firstAsk(db, s) ?? []);
}

interface ToolInput { questions?: unknown; [field: string]: unknown }
interface PermissionPayload { tool_name?: string; tool_input?: ToolInput }

/** 치우지 않은 물음 가운데 가장 먼저 물은 것. 하나를 치워도 다른 에이전트의 물음은 남는다. 모두 치웠으면 null. */
export function firstAsk(db: Database, s: SessionStateRow): WaitingRow | null {
  for (const { at } of s.asks) {
    const ask = askOf(db, s, at);
    if (!isPutAway(db, ask.kind, ask)) return ask;
  }
  return null;
}

/** 기다리는 세션의 물음 — 허락 창이거나 고르는 창(AskUserQuestion)이다. */
export function askOf(db: Database, s: SessionStateRow, at: number = s.startedAt): WaitingRow {
  const [event] = getEventsByTypesInRange(db, {
    eventTypes: ['PermissionRequest'], sessionId: s.id, fromTs: at, toTs: at, limit: 1,
  });
  const { tool_name: tool = null, tool_input: input = {} } = (event ? parse(event.payload) : {}) as PermissionPayload;
  const questions = tool === 'AskUserQuestion' ? questionsOf(input) : [];
  const kind = tool === 'AskUserQuestion' ? 'question' : 'permission';
  return {
    key: `${kind}:${s.id}`, kind, sessionId: s.id, project: s.project, projectAliasNo: s.projectAliasNo, folder: folderOf(db, s.id, at), at,
    turnId: turnAt(db, s.id, at), tool,
    text: kind === 'question' ? questions[0]?.text ?? null : inputText(input, ASK_MAX), cause: null, tries: [], questions, count: 1,
  };
}

function questionsOf(input: ToolInput): WaitingRow['questions'] {
  if (!Array.isArray(input.questions)) return [];
  return (input.questions as Array<{ question?: unknown; options?: Array<{ label?: unknown }> }>).flatMap((q) =>
    typeof q?.question !== 'string' ? [] : [{
      text: hideAndCut(q.question, ASK_MAX),
      choices: (Array.isArray(q.options) ? q.options : []).flatMap((o) => (typeof o?.label === 'string' ? [hideAndCut(o.label, ASK_MAX)] : [])),
    }]);
}

/** 연속 실패 뒤로 끝난 일도 새 입력도 없는 대화. 대부분은 몇 초 만에 다른 길을 찾으므로 그것까지 올리면 할 일이 아닌 줄이 된다. */
function stuckRows(db: Database, now: number, sessions: SessionStateRow[]): WaitingRow[] {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const from = now - LIVE_STALE_THRESHOLD_MS;
  // 묶음은 창 앞에서 시작했을 수 있어 한 창만큼 더 읽는다.
  const runs = getFrictionSummary(db, { fromTs: from - LIVE_STALE_THRESHOLD_MS, toTs: now, causes: true }).repeated_failures;
  const movedOn = db.query(`
    SELECT 1 FROM requests ${indexedBy(db, 'idx_requests_session_time_type', 'idx_requests_session_timestamp')} WHERE session_id = ? AND timestamp > ? AND timestamp <= ?
       AND (type = 'prompt' OR (type = 'tool_call' AND (event_type IS NULL OR event_type = 'tool'))) LIMIT 1
  `);
  // 하위 에이전트 둘이 같은 도구에서 막히면 열쇠가 같다. 가장 길게 막힌 것만 올린다.
  const seen = new Set<string>();
  return runs.flatMap((run) => {
    const s = byId.get(run.session_id);
    const key = `stuck:${run.session_id}:${run.tool_name}`;
    if (!s || seen.has(key) || run.last_at < from || movedOn.get(run.session_id, run.last_at, now)) return [];
    seen.add(key);
    const inputs = inputsOf(db, run);
    return [{
      key, kind: 'stuck' as const, sessionId: s.id, project: s.project, projectAliasNo: s.projectAliasNo, folder: folderOf(db, s.id, run.last_at), at: run.last_at,
      turnId: turnAt(db, s.id, run.last_at), tool: run.tool_name, text: run.cause?.line ?? (run.hint?.from === 'error' ? run.hint.text : null),
      cause: run.cause ? { kind: run.cause.kind, word: causeWord(run.cause, inputs) } : null,
      tries: [...new Set(inputs.map((i) => inputText(i)).filter((t) => t !== null))].slice(-TRIES_MAX), questions: [], count: run.streak,
      ...(s.last === 'resting' && { stopped: true as const }),
    }];
  });
}

/** 실패한 호출들이 하려던 일, 앞선 것부터. */
function inputsOf(db: Database, run: FrictionRepeatRow): ToolInput[] {
  return getEventsByTypesInRange(db, {
    eventTypes: ['PostToolUseFailure'], sessionId: run.session_id, fromTs: run.first_at, toTs: run.last_at, rareInSession: true, limit: TRIES_MAX * 4,
  }).reverse().map((e) => parse(e.payload) as PermissionPayload).filter((p) => p.tool_name === run.tool_name).map((p) => p.tool_input ?? {});
}

/** 못 찾은 파일의 이름, 맞는 것이 없던 모양, 없던 항목. 오류 줄에서 읽지 못하면 null. */
function causeWord({ kind, line }: FrictionCause, inputs: ToolInput[]): string | null {
  const patterns: Record<FrictionCause['kind'], RegExp[]> = {
    'missing-path': [
      /no such file or directory: ['"]?(.+?)['"]?$/i, // python, zsh
      /no such file or directory, \w+ '(.+)'/i, // node
      /([^:]+): (?:\[Errno 2\] )?No such file or directory$/, // ls, cat
    ],
    'no-glob-match': [/no matches found: (.+)$/],
    'unexpected-data': [/^KeyError: ['"]?(.+?)['"]?$/],
  };
  const found = patterns[kind].map((re) => re.exec(line)?.[1]).find((w) => w !== undefined)
    // 읽기 도구의 오류문에는 파일 이름이 없다.
    ?? (kind === 'missing-path' ? inputs.findLast((i) => typeof i.file_path === 'string')?.file_path as string | undefined : undefined);
  const word = kind === 'unexpected-data' ? found : found?.replace(/\/+$/, '').split('/').at(-1);
  return word?.trim() || null;
}

const finishedKey = (sessionId: string): string => `finished:${sessionId}`;

/** 그사이 답을 마친 대화. 내가 말을 건 것만 줄로 주고 워커는 수만 센다. */
function finishedRows(db: Database, now: number, since: number, states: SessionStateRow[]): NowSummary['finished'] {
  const done = states.filter((s) => s.state !== 'ended' && s.last === 'resting' && s.startedAt >= since && now - s.startedAt >= QUIET_MS);
  const spoken = db.query(`
    SELECT 1 FROM requests ${indexedBy(db, 'idx_requests_prompts', 'idx_requests_session_type_ts_asc')} WHERE session_id = ? AND type = 'prompt' AND (prompt_origin = 'human' OR prompt_origin IS NULL) LIMIT 1
  `);
  const mine = done.filter((s) => !isHubWorker(s) && spoken.get(s.id) && !isPutAway(db, 'finished', { key: finishedKey(s.id), at: s.startedAt }))
    .sort((a, b) => b.startedAt - a.startedAt);
  const edited = db.query(`
    SELECT COUNT(DISTINCT tool_detail) AS n FROM requests ${indexedBy(db, 'idx_requests_tool_runs', 'idx_requests_session_type_ts_asc')}
     WHERE session_id = ? AND type = 'tool_call' AND timestamp >= ? AND timestamp <= ? AND ${EDIT_SQL}
  `);
  return {
    rows: mine.slice(0, FINISHED_ROWS).map((s) => ({
      key: finishedKey(s.id), sessionId: s.id, project: s.project, projectAliasNo: s.projectAliasNo, at: s.startedAt, turnId: turnAt(db, s.id, s.startedAt),
      answer: lastAnswer(db, s.id, now), files: (edited.get(s.id, since, now) as { n: number }).n,
    })),
    more: Math.max(0, mine.length - FINISHED_ROWS),
    workers: done.filter(isHubWorker).length,
  };
}

/** 끝난 고침. 임시 폴더는 사람이 볼 파일이 아니다. */
const EDIT_SQL = `tool_name IN ('Edit', 'Write') AND event_type = 'tool' AND tool_detail IS NOT NULL
       AND tool_detail NOT LIKE '/private/tmp/%' AND tool_detail NOT LIKE '%/.tmp/%'`;

/** 도는 대화가 지금 하는 일. */
export function doingOf(db: Database, sessionId: string, now: number): string | null {
  const row = db.query(`
    SELECT id, timestamp, type, tool_name, tool_detail FROM requests ${indexedBy(db, 'idx_requests_session_time_type', 'idx_requests_session_timestamp')}
     WHERE session_id = ? AND timestamp <= ? AND type IN ('prompt', 'tool_call') ORDER BY timestamp DESC LIMIT 1
  `).get(sessionId, now) as { id: string; timestamp: number; type: string; tool_name: string | null; tool_detail: string | null } | null;
  if (row) refreshMcpDetails(db, [row]);
  return row?.type !== 'tool_call' ? null : row.tool_detail === null ? row.tool_name : hideAndCut(row.tool_detail, TEXT_MAX);
}

/** 그때까지의 입력 가운데 사람 것이거나 아직 분류 전인 것, 늦은 것부터. 사람 것인지는 서버가 가린다. */
export function getLastPromptPreviews(db: Database, sessionId: string, at: number): SessionPromptPreview[] {
  const rows = db.query(`
    SELECT id, timestamp, preview, preview_algo, prompt_origin FROM requests ${indexedBy(db, 'idx_requests_prompts', 'idx_requests_session_type_ts_asc')}
     WHERE session_id = ? AND type = 'prompt' AND timestamp <= ? AND (prompt_origin = 'human' OR prompt_origin IS NULL)
     ORDER BY timestamp DESC LIMIT ${ASK_CANDIDATES}
  `).all(sessionId, at) as Array<{ id: string; timestamp: number; preview: string | null; preview_algo: string | null; prompt_origin: 'human' | null }>;
  return rows.map((r) => ({
    request_id: r.id, timestamp: r.timestamp, text: readable(r.preview, r.preview_algo), prompt_origin: r.prompt_origin,
  }));
}

/** 나에게 마지막으로 한 말. 그 뒤에 한 일이 더 있으면 답이 아니라 도중의 말이다(talks.ts 의 답과 같은 기준). */
function lastAnswer(db: Database, sessionId: string, now: number): string | null {
  const row = db.query(`
    SELECT timestamp AS at, preview, preview_algo FROM requests INDEXED BY idx_requests_session_type_ts_asc
     WHERE session_id = ? AND type = 'response' AND timestamp <= ? AND agent_id IS NULL ORDER BY timestamp DESC LIMIT 1
  `).get(sessionId, now) as { at: number; preview: string | null; preview_algo: string | null } | null;
  return firstSentence(lastAnswerText(db, sessionId, row && { at: row.at, text: readable(row.preview, row.preview_algo) ?? '' }, now) ?? '');
}

/** 저장된 글. 키가 없거나 깨졌으면 null. */
export function readable(value: string | null, algo: string | null): string | null {
  try {
    return decodeText(value, algo, getActiveKey());
  } catch {
    return null;
  }
}

/** 그때 돌던 턴. */
export function turnAt(db: Database, sessionId: string, at: number): string | null {
  const row = db.query(`
    SELECT turn_id FROM requests ${indexedBy(db, 'idx_requests_session_time_type', 'idx_requests_session_timestamp')} WHERE session_id = ? AND timestamp <= ? AND turn_id IS NOT NULL ORDER BY timestamp DESC LIMIT 1
  `).get(sessionId, at) as { turn_id: string } | null;
  return row?.turn_id ?? null;
}

/** 대화 창을 연 폴더의 이름. 작업하며 옮겨 다닌 폴더는 창의 폴더가 아니라서, 연 기록이 없을 때만 마지막 작업 폴더를 쓴다. */
export function folderOf(db: Database, sessionId: string, at: number): string | null {
  const starts = getEventsByTypesInRange(db, { eventTypes: ['SessionStart'], sessionId, toTs: at, rareInSession: true, limit: 50 });
  // 압축 뒤의 시작은 그때 일하던 폴더를 적는다.
  const opened = starts.find((e) => e.cwd && e.source !== 'compact')?.cwd;
  const cwd = opened ?? (db.query(`
    SELECT cwd FROM claude_events INDEXED BY idx_events_session_time WHERE session_id = ? AND timestamp <= ? AND cwd IS NOT NULL ORDER BY timestamp DESC LIMIT 1
  `).get(sessionId, at) as { cwd: string } | null)?.cwd;
  return cwd ? folderName(cwd) : null;
}

const folderName = (cwd: string): string | null => cwd.split(/[\\/]/).findLast((name) => name !== '') ?? null;

/** 여러 대화의 folderOf. 창을 연 기록은 모든 대화의 것을 훑어야 나와서, 대화마다 따로 읽으면 줄 수만큼 느려진다. */
export function foldersOf(db: Database, sessionIds: string[], at: number): Map<string, string | null> {
  const starts = db.query(`
    SELECT session_id AS id, cwd FROM claude_events NOT INDEXED
     WHERE rowid IN (SELECT rowid FROM claude_events INDEXED BY idx_events_type_time WHERE event_type = 'SessionStart'
       INTERSECT SELECT rowid FROM claude_events INDEXED BY idx_events_session_time WHERE session_id IN (SELECT value FROM json_each(?)))
       AND timestamp <= ? AND cwd <> '' AND source IS NOT 'compact' ORDER BY timestamp, rowid
  `).all(JSON.stringify(sessionIds), at) as Array<{ id: string; cwd: string }>;
  const last = new Map(starts.map((s) => [s.id, s.cwd]));
  return new Map(sessionIds.map((id) => [id, last.has(id) ? folderName(last.get(id)!) : folderOf(db, id, at)]));
}

/** 무엇을 하려 했나 — 사람이 읽을 설명이 있으면 그것, 없으면 명령이나 대상. */
function inputText(input: ToolInput, max = TEXT_MAX): string | null {
  for (const field of ['command', 'description', 'file_path', 'pattern', 'url', 'query']) {
    const value = input[field];
    if (typeof value === 'string' && value.trim() !== '') return hideAndCut(value.trim(), max);
  }
  return null;
}
