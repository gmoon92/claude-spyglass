/**
 * 훅·도구별 시간과 토큰(L24)을 모아 둔 표(Migration 104)에서 읽는다. 응답의 모양은 @spyglass/types hook-tools.ts.
 *
 * 횟수와 중앙값은 실행이 빠짐없이 기록된 훅에만 준다. 나머지는 시간 초과만 주고, 그것도 없으면 줄을 만들지 않는다.
 * 호출자: server routes/hook-tools.ts
 */
import type { Database } from 'bun:sqlite';
import type { HookRow, HookSlow, HookTimes, HookToolsAnswer, HookToolsAt, ServerTool, ToolServer } from '@spyglass/types';
import { getActiveKey } from '../../runtime/encryption';
import { localDay, openText } from '../find';
import { getMetadata } from '../metadata';
import { readFailureCounts, readToolSums } from '../request/tool-hours';
import { hookLabel } from './hook-label';
import { HOOK_RUNS_FILLED_KEY } from './hook-runs';
import type { TalkTool } from './talk-tools';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const SPAN_MS = 30 * DAY_MS;
const LOADED_MS = 7 * DAY_MS;
/**
 * 도구 설명의 낱말·숫자·기호 하나가 차지하는 토큰. 도구만 다른 두 호출의 입력 토큰 차이에서 쟀다.
 * 글자 수로 세면 기호와 짧은 낱말이 많은 MCP 도구가 실제보다 작게 나온다.
 */
export const TOKENS_PER_WORD = 1.26;
/** 영어가 아닌 글자가 이보다 많으면 위의 비율이 맞지 않는다. */
const FOREIGN_MAX = 0.1;
/** 실행됐어야 할 횟수에 견준 기록의 비율. 이만큼이면 빠짐없이 기록된 것으로 본다. */
const WHOLE_MIN = 0.95;
/** 견줄 횟수가 이보다 적으면 빠짐없는지 말할 수 없다. */
const DUE_MIN = 20;
const DOTS = 48;
const SLOW_MAX = 5;

export function getHookTools(db: Database, now = Date.now()): HookToolsAnswer {
  const from = now - SPAN_MS;
  const { first } = db.query('SELECT MIN(timestamp) AS first FROM requests').get() as { first: number | null };
  const since = first !== null && first > from + DAY_MS ? first : null;
  const hooks = readHooks(db, from);
  return {
    asOf: now, filling: getMetadata(db, HOOK_RUNS_FILLED_KEY) === null, since,
    ...readTools(db, from, now),
    waited: (db.query('SELECT COALESCE(SUM(ms), 0) AS ms FROM hook_waits WHERE day >= ?').get(localDay(from)) as { ms: number }).ms,
    top: Math.max(0, ...hooks.map((h) => h.times?.top ?? 0)),
    hooks,
  };
}

const turnFinder = (db: Database): ((sessionId: string, at: number) => string | null) => {
  const find = db.query('SELECT turn_id FROM requests WHERE session_id = ? AND timestamp <= ? AND turn_id IS NOT NULL ORDER BY timestamp DESC LIMIT 1');
  return (sessionId, at) => (find.get(sessionId, at) as { turn_id: string } | null)?.turn_id ?? null;
};

// ── 도구와 MCP ──────────────────────────────────────────────────────────────

interface Loaded { chars: number; foreign: number; words: number; /** 대화마다의 words 를 모두 더한 것. */ sum: number; seen: number }

const serverOf = (tool: string): string | null => /^mcp__(.+?)__./.exec(tool)?.[1] ?? null;
const isForeign = (t: Loaded): boolean => t.foreign > t.chars * FOREIGN_MAX;
const tokensOf = (words: number): number => Math.round(words * TOKENS_PER_WORD);

function readTools(db: Database, from: number, now: number): Pick<HookToolsAnswer, 'tokens' | 'unused' | 'talks' | 'servers'> {
  const rows = db.query('SELECT tools FROM talk_tools WHERE at >= ? ORDER BY at DESC').all(now - LOADED_MS) as Array<{ tools: string }>;
  const loaded = new Map<string, Loaded>();
  for (const { tools } of rows) {
    for (const [name, chars, foreign, seen, words] of JSON.parse(tools) as TalkTool[]) {
      const t = loaded.get(name); // 새것부터라 크기는 처음 만난 것이 지금의 것이다
      if (t) {
        t.sum += words;
        t.seen = Math.min(t.seen, seen);
      } else loaded.set(name, { chars, foreign, words, sum: words, seen });
    }
  }
  if (rows.length === 0) return { tokens: null, unused: 0, talks: 0, servers: [] };

  const uses = readUses(db, from);
  const last = lastUses(db, [...loaded.keys()].filter((tool) => uses.has(tool)), now);
  const servers = [...Map.groupBy(loaded, ([name]) => serverOf(name))].map(([name, tools]): ToolServer => {
    const sized = tools.filter(([, t]) => !isForeign(t));
    const all = tools.map(([tool, t]): ServerTool => ({
      name: name === null ? tool : tool.slice(`mcp__${name}__`.length), chars: t.chars, tokens: isForeign(t) ? null : tokensOf(t.words),
      uses: uses.get(tool) ?? 0, last: last.get(tool) ?? null,
    }));
    // 이 서버의 다른 도구만 쓴 것도 서버를 쓴 것이다 — 실린 도구만이 아니라 이름으로 모두 센다.
    const used = [...uses].reduce((a, [tool, n]) => (tool !== '' && serverOf(tool) === name ? a + n : a), 0);
    const seen = Math.min(...tools.map(([, t]) => t.seen));
    return {
      name, tokens: sized.length > 0 ? tokensOf(sized.reduce((a, [, t]) => a + t.sum, 0) / rows.length) : null,
      left_out: tools.filter(([, t]) => isForeign(t)).reduce((a, [, t]) => a + t.chars, 0),
      uses: used, since: used === 0 && seen > from + DAY_MS ? seen : null,
      tools: all.sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0) || b.chars - a.chars),
    };
  }).sort((a, b) => Number(a.uses > 0) - Number(b.uses > 0) || (b.tokens ?? 0) - (a.tokens ?? 0));
  const sum = (list: ToolServer[]): number => list.reduce((a, s) => a + (s.tokens ?? 0), 0);
  return { tokens: sum(servers), unused: sum(servers.filter((s) => s.uses === 0)), talks: rows.length, servers };
}

/** 도구마다 쓴 횟수. 실패한 호출도 쓴 것이다. 원본을 모두 훑으면 처음 열 때 1초 가까이 걸려 시간마다 모아 둔 합계를 읽는다. */
function readUses(db: Database, from: number): Map<string, number> {
  const uses = readFailureCounts(db, { fromTs: from, sourceOnly: false }, (tool) => tool);
  const sums = readToolSums(db, { fromTs: from })
    ?? db.query(`SELECT tool_name, COUNT(*) AS runs FROM requests WHERE timestamp >= ? AND type = 'tool_call' AND event_type = 'tool' AND tool_name IS NOT NULL GROUP BY tool_name`)
      .all(from) as Array<{ tool_name: string; runs: number }>;
  for (const { tool_name, runs } of sums) uses.set(tool_name, (uses.get(tool_name) ?? 0) + runs);
  return uses;
}

/** 이 도구들을 마지막으로 쓴 요청. 합계에서 어느 시간인지 알고 그 시간의 원본만 읽는다. 지금 시간은 아직 모으지 않았을 수 있어 따로 본다. */
function lastUses(db: Database, tools: string[], now: number): Map<string, HookToolsAt> {
  const recent = now - 2 * HOUR_MS;
  const hours = new Map((db.query(`SELECT tool_name AS tool, MAX(hour) AS hour FROM tool_runs_by_hour
    WHERE runs > 0 AND hour >= ? AND tool_name IN (SELECT value FROM json_each(?)) GROUP BY tool_name`).all(now - SPAN_MS, JSON.stringify(tools)) as Array<{ tool: string; hour: number }>)
    .map((r) => [r.tool, r.hour]));
  const find = db.query(`SELECT c.timestamp AS at, c.session_id AS sessionId, r.turn_id AS turnId FROM tool_calls c LEFT JOIN requests r ON r.id = c.id
    WHERE c.timestamp >= ? AND c.timestamp < ? AND c.tool_name = ? ORDER BY c.timestamp DESC LIMIT 1`);
  return new Map(tools.flatMap((tool): Array<[string, HookToolsAt]> => {
    const hour = hours.get(tool);
    const last = (find.get(recent, now + 1, tool) ?? (hour === undefined ? null : find.get(hour, hour + HOUR_MS, tool))) as HookToolsAt | null;
    return last ? [[tool, last]] : [];
  }));
}

// ── 훅 ──────────────────────────────────────────────────────────────────────

interface RunRow { hook_id: number; session_id: string; runs: number; late: number; due: number; ms: string; saved: number; slow: string }
interface NameRow { id: number; key: string; event: string; tool: string; command: string; command_algo: string | null }

function readHooks(db: Database, from: number): HookRow[] {
  const key = getActiveKey();
  const names = (db.query('SELECT id, key, event, tool, command, command_algo FROM hook_names').all() as NameRow[])
    .flatMap((n) => {
      const command = openText(n.command, n.command_algo, key);
      return command === null ? [] : [{ ...n, command }];
    });
  const runs = Map.groupBy(db.query('SELECT hook_id, session_id, runs, late, due, ms, saved, slow FROM hook_runs WHERE day >= ?').all(localDay(from)) as RunRow[], (r) => r.hook_id);
  const turnOf = turnFinder(db);

  return [...Map.groupBy(names, (n) => `${n.event}\n${n.command}`).values()].flatMap((same): HookRow[] => {
    const rows = same.flatMap((n) => runs.get(n.id) ?? []);
    const late = rows.reduce((a, r) => a + r.late, 0);
    const times = isWhole(same.map((n) => runs.get(n.id) ?? [])) ? timesOf(rows) : null;
    if (!times && late === 0) return [];
    const slow = rows.flatMap((r) => (JSON.parse(r.slow) as Array<[number, number, 0 | 1]>).map(([at, ms, l]) => ({ at, ms, late: l === 1, sessionId: r.session_id })))
      .filter((s) => times !== null || s.late).sort((a, b) => b.ms - a.ms).slice(0, SLOW_MAX)
      .map((s): HookSlow => ({ ...s, turnId: turnOf(s.sessionId, s.at) }));
    const { event, command } = same[0]!;
    return [{ id: same[0]!.key, event, name: hookLabel(command), command, tools: same.map((n) => n.tool).filter(Boolean).sort(), late, times, slow }];
  }).sort((a, b) => Number(b.times !== null) - Number(a.times !== null) || (b.times?.total ?? 0) - (a.times?.total ?? 0) || b.late - a.late);
}

/**
 * 실행이 빠짐없이 기록된 훅인가. 대화마다 첫 기록은 빼고 견준다 — 기록이 있는 대화만 보므로 그 하나는 언제나 있다.
 * 빼지 않으면 도구를 한 번 쓴 대화에서 한 번 시간을 넘긴 훅이 「모두 기록됨」이 된다.
 * 여러 도구에 붙은 훅은 모두 더해 보고, 그 가운데 하나라도 기록이 모자란 도구가 있으면 아니다.
 */
function isWhole(byTool: RunRow[][]): boolean {
  const parts = byTool.map((rows) => {
    const talks = new Set(rows.filter((r) => r.runs > 0).map((r) => r.session_id)).size;
    const sum = (pick: (r: RunRow) => number): number => rows.reduce((a, r) => a + pick(r), 0);
    return { due: sum((r) => r.due) - talks, runs: sum((r) => r.runs) - talks, ended: sum((r) => r.runs - r.late) };
  });
  const all = parts.reduce((a, p) => ({ due: a.due + p.due, runs: a.runs + p.runs, ended: a.ended + p.ended }));
  const enough = ({ due, runs }: { due: number; runs: number }): boolean => runs >= due * WHOLE_MIN;
  return all.due >= DUE_MIN && all.ended > 0 && enough(all) && parts.every((p) => p.due < DUE_MIN || enough(p));
}

function timesOf(rows: RunRow[]): HookTimes | null {
  const ms = rows.flatMap((r) => (r.ms === '' ? [] : r.ms.split(',').map(Number))).sort((a, b) => a - b);
  if (ms.length === 0) return null;
  const at = (share: number): number => ms[Math.min(ms.length - 1, Math.ceil(ms.length * share) - 1)]!;
  return {
    runs: rows.reduce((a, r) => a + r.runs, 0), median: at(0.5), p95: at(0.95), top: ms.at(-1)!,
    total: ms.reduce((a, v) => a + v, 0), without: rows.reduce((a, r) => a + r.saved, 0),
    dots: ms.length <= DOTS ? ms : Array.from({ length: DOTS }, (_, i) => ms[Math.round((i * (ms.length - 1)) / (DOTS - 1))]!),
  };
}
