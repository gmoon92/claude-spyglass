/**
 * 줄일 수 있는 사용량(K26) — 안 바뀐 파일을 다시 읽음, 긴 명령 출력, 끊긴 캐시.
 *
 * 본 대화와 하위 에이전트는 캐시가 따로라 줄기를 나누고, 줄기마다 이어진 두 호출을 견준다. 호출마다 그 호출이 쓴
 * 토큰 안에서만 까닭에 나눠 주므로 한 토큰을 두 번 세지 않고 합이 대화의 사용량을 넘지 않는다.
 * 넓은 행은 꼭 볼 것만 연다 — 모두 열면 가장 긴 대화에서 디스크를 몇 초 읽는다.
 * 압축하거나 되감아 글이 줄면 그 앞에 들어온 것은 더 세지 않는다.
 * 셈하는 법과 뺀 것의 까닭: docs/development/5.8/savings.md
 * 호출 흐름: server routes/talk-savings.ts → 여기
 */
import type { Database } from 'bun:sqlite';
import { hideAndCut, type CacheBreak, type SavingCause, type SavingCell, type SavingItem, type SavingPart, type TalkSavings } from '@spyglass/types';
import { USAGE_WEIGHT, usageWeight } from '../domain/usage-weight';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { proxyCallReader, type ProxyCallFacts } from './proxy';
import { readSentTools } from './proxy-payload';
import { round } from './request/token-usage';
import { toolCallSource } from './request/tool-calls';
import { turnStarts } from './request/turn';
import { lastAtOrBefore } from './usage/asks';
import { contextOf, talkCalls, type TalkCall } from './usage/talk-calls';

/** 명령 출력은 이만큼까지는 세지 않고 넘는 만큼만 센다(토큰). */
export const LONG_OUTPUT = 5_000;
/** 이보다 적게 다시 쓴 것은 끊긴 것으로 보지 않는다. 이어진 호출에서도 끝의 몇 토큰은 다시 쓴다. */
const BROKEN_MIN = 5_000;
/** 이보다 작은 것은 줄여도 달라지지 않아 세지 않는다. */
const SMALL = 500;
/** 캐시가 남아 있는 가장 긴 시간. */
const CACHE_KEPT_MS = 60 * 60_000;
/** 앞 호출보다 이만큼 줄었으면 압축이나 정리로 글이 빠진 것이다. */
const SHRUNK = 0.95;
const SAVING_ITEMS_MAX = 20;
const TEXT_MAX = 2_000;
const CELLS_MAX = 160;
const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write']);
/** 줄로 견줄 수 없는 파일. */
const NOT_LINES = /\.(?:png|jpe?g|gif|webp|bmp|svg|pdf|ipynb)$/i;

interface ToolRun { id: string; at: number; tool: string; api: string | null }
interface ToolRow extends ToolRun { turnId: string | null; detail: string | null; agent: string }
type FactsOf = (c: TalkCall) => ProxyCallFacts | null;
interface Turn { id: string; timestamp: number }
interface Step {
  call: TalkCall;
  /** 앞 호출 뒤에 새로 들어온 토큰. */
  added: number;
  /** 앞 호출까지의 글이 빠졌다. */
  cut: boolean;
  /** 앞 호출이 담아 둔 것 가운데 다시 쓴 토큰. */
  lost: number;
}
interface Found extends SavingItem {
  cause: SavingCause;
  read: number;
  written: number;
  /** 호출마다 쓰인 몫. */
  spent: Array<[at: number, weight: number]>;
}
/** 들어온 뒤 이어지는 호출마다 다시 읽히는 것. */
interface Carried { step: number; tokens: number; item: Found }

/** 모르는 대화면 null. */
export function getTalkSavings(db: Database, talkId: string): TalkSavings | null {
  if (!db.query('SELECT 1 FROM sessions WHERE id = ?').get(talkId)) return null;
  const calls = talkCalls(db, talkId);
  const facts = factsReader(db);
  const runs = toolRuns(db, talkId);
  const rowOf = toolRowReader(db);
  const files = runs.filter((r) => FILE_TOOLS.has(r.tool)).map(rowOf);
  const read = payloadReader(db);
  const turns = turnStarts(db, talkId).map(({ turn_id, at }) => ({ id: turn_id, timestamp: at }));

  const found: Found[] = [];
  for (const [agent, steps] of threads(calls, facts)) {
    const carried = [...rereads(files.filter((t) => t.agent === agent), files, steps, stepFinder(steps, facts), read), ...longOutputs(runs, steps, facts, turns, read)];
    spend(steps, carried);
    found.push(...carried.map((c) => c.item), ...breaks(db, steps, turns));
  }
  const shown = found.filter((f) => f.tokens >= SMALL);
  const parts = (['reread', 'output', 'cache'] as const).map((cause) => partOf(cause, shown.filter((f) => f.cause === cause)))
    .filter((p) => p.times > 0).sort((a, b) => b.weight - a.weight);
  const cells = parts.length > 0 ? cellsOf(calls, turns, shown) : [];
  return {
    talkId, cells, top: Math.max(0, ...cells.map((c) => c.weight)),
    total: round(calls.reduce((n, c) => n + weightOf(c), 0), 2),
    weight: round(parts.reduce((n, p) => n + p.weight, 0), 2), parts, unread: read.missing(),
  };
}

function partOf(cause: SavingCause, found: Found[]): SavingPart {
  const items = [...found].sort((a, b) => b.weight - a.weight).slice(0, SAVING_ITEMS_MAX)
    .map(({ cause: _cause, read: _read, written: _written, spent: _spent, ...item }) => ({ ...item, weight: round(item.weight, 2), text: item.text && hideAndCut(item.text, TEXT_MAX, '…') }));
  const sum = (of: (f: Found) => number): number => found.reduce((n, f) => n + of(f), 0);
  return { cause, weight: round(sum((f) => f.weight), 2), tokens: sum((f) => f.tokens), read: sum((f) => f.read), written: sum((f) => f.written), times: found.length, items };
}

const weightOf = (c: TalkCall): number => usageWeight({ input: c.i, output: c.o, cacheCreation: c.cc, cacheRead: c.cr });

/** 호출을 시각으로 요청에 붙이고 많아야 CELLS_MAX 칸으로 고르게 묶는다. 앞선 요청이 없으면 첫 요청의 것이다. */
function cellsOf(calls: TalkCall[], turns: Turn[], found: Found[]): SavingCell[] {
  const size = Math.max(1, turns.length / CELLS_MAX);
  const cells: SavingCell[] = [];
  const cellAt = new Map<string, SavingCell>();
  turns.forEach((turn, i) => {
    const n = Math.floor(i / size);
    cells[n] ??= { at: turn.timestamp, turnId: turn.id, nth: i + 1, turns: 0, weight: 0, reread: 0, output: 0, cache: 0 };
    cells[n].turns++;
    cellAt.set(turn.id, cells[n]);
  });
  if (cells.length === 0) return [];
  const at = (ts: number): SavingCell => cellAt.get(lastAtOrBefore(turns, ts)?.id ?? turns[0]!.id)!;
  for (const c of calls) at(c.ts).weight += weightOf(c);
  for (const f of found) for (const [ts, weight] of f.spent) at(ts)[f.cause] += weight;
  return cells.map((c) => ({ ...c, weight: round(c.weight, 2), reread: round(c.reread, 2), output: round(c.output, 2), cache: round(c.cache, 2) }));
}

/**
 * 캐시를 함께 쓰는 줄기마다 이어진 호출. 제목 짓기와 압축 요약 같은 부가 요청은 뺀다.
 * 앞 호출이 담은 캐시를 그대로 읽었으면 같은 줄기다. 그렇지 않은 호출만 행을 열어 본다.
 */
function threads(calls: TalkCall[], facts: FactsOf): Map<string, Step[]> {
  const out = new Map<string, Step[]>();
  for (const call of calls) {
    if (contextOf(call) === 0) continue;
    const steps = out.get(call.agent_id) ?? [];
    const before = steps.at(-1)?.call;
    const lost = before ? Math.min(before.cr + before.cc, contextOf(call)) - call.cr : 0;
    const shrunk = before !== undefined && contextOf(call) < contextOf(before) * SHRUNK;
    const follows = before !== undefined && call.cr >= BROKEN_MIN && lost < BROKEN_MIN && !shrunk;
    const fact = follows ? null : facts(call);
    if (fact && (call.agent_id === '' ? !fact.main : fact.tools === 0)) continue;
    out.set(call.agent_id, steps);
    if (!before) {
      steps.push({ call, added: 0, cut: false, lost: 0 });
      continue;
    }
    const messages = follows ? null : facts(before)?.messages;
    const isCut = shrunk || (messages != null && fact?.messages != null && fact.messages < messages);
    steps.push({
      call, cut: isCut,
      added: isCut ? 0 : Math.max(0, contextOf(call) - contextOf(before) - before.o),
      lost: isCut || lost < BROKEN_MIN ? 0 : Math.min(lost, call.cc + call.i),
    });
  }
  return out;
}

/** 도구를 부른 호출의 다음 호출 — 그 결과가 처음 들어간 곳. 없거나 그때 글이 빠졌으면 -1. */
function stepFinder(steps: Step[], facts: FactsOf): (t: ToolRow) => number {
  const byKey = new Map(steps.map(({ call }, i) => [call.call_key, i]));
  const times = steps.map(({ call }, i) => ({ timestamp: call.ts, i }));
  return (t) => {
    if (t.api === null) return -1;
    // 호출은 보낸 때, 도구는 시작한 때로 적혀 있어 도구를 부른 호출은 바로 앞에 있다.
    const near = lastAtOrBefore(times, t.at)?.i ?? -1;
    const asked = byKey.get(t.api) ?? [near, near - 1].find((i) => i >= 0 && facts(steps[i]!.call)?.api === t.api) ?? -1;
    return asked < 0 || asked + 1 >= steps.length || steps[asked + 1]!.cut ? -1 : asked + 1;
  };
}

/** 같은 줄기가 이미 본 줄을 그대로 다시 읽은 것. 그사이 파일이 바뀌었거나 본 글이 압축으로 빠졌으면 아니다. */
function rereads(mine: ToolRow[], all: ToolRow[], steps: Step[], stepOf: (t: ToolRow) => number, read: PayloadReader): Carried[] {
  const reads = Map.groupBy(mine.filter((t) => t.tool === 'Read' && t.detail && !NOT_LINES.test(t.detail)), (t) => t.detail!);
  const out: Carried[] = [];
  for (const [path, rows] of reads) {
    if (rows.length < 2) continue;
    const edits = all.filter((t) => t.tool !== 'Read' && t.detail === path).map((t) => t.at);
    let seen: { lines: Map<number, string>; total: number; at: number; step: number } | null = null;
    for (const row of rows) {
      const file = (read(row.id)?.tool_response as { type?: string; file?: { content?: string; startLine?: number; totalLines?: number } } | undefined);
      const step = stepOf(row);
      if (file?.type !== 'text' || typeof file.file?.content !== 'string' || step < 0) continue;
      const { content, startLine: start = 1, totalLines: total = 0 } = file.file as { content: string; startLine?: number; totalLines?: number };
      const lines = content.split('\n');
      const kept = seen !== null && seen.total === total && !edits.some((at) => at >= seen!.at && at <= row.at)
        && !steps.slice(seen.step + 1, step + 1).some((s) => s.cut);
      if (!kept) seen = { lines: new Map(), total, at: row.at, step };
      else if (lines.every((line, i) => seen!.lines.get(start + i) === line)) {
        const tokens = Math.min(Math.round(tokensIn(content) + lines.length * 2), steps[step]!.added);
        out.push({ step, tokens, item: itemOf('reread', row.turnId, steps[step]!, tokens, path, { lines: [start, start + lines.length - 1], before_at: seen!.at }) });
      }
      lines.forEach((line, i) => seen!.lines.set(start + i, line));
      seen!.at = row.at;
      seen!.step = step;
    }
  }
  return out;
}

/** 그만큼 커진 호출에서만 그 앞의 명령과 원문을 연다. */
function longOutputs(runs: ToolRun[], steps: Step[], facts: FactsOf, turns: Turn[], read: PayloadReader): Carried[] {
  const byApi = Map.groupBy(runs, (r) => r.api);
  return steps.flatMap(({ added }, step): Carried[] => {
    if (added <= LONG_OUTPUT) return [];
    const asked = steps[step - 1]!.call;
    const together = byApi.get(facts(asked)?.api ?? asked.call_key) ?? [];
    return together.filter((r) => r.tool === 'Bash').flatMap((run): Carried[] => {
      const payload = read(run.id);
      const result = payload?.tool_response as { stdout?: unknown; stderr?: unknown; isImage?: unknown; persistedOutputPath?: unknown } | undefined;
      // 아주 긴 출력은 Claude Code 가 파일에 두고 앞부분만 보낸다.
      if (!result || result.isImage === true || result.persistedOutputPath) return [];
      const guess = tokensIn(`${typeof result.stdout === 'string' ? result.stdout : ''}${typeof result.stderr === 'string' ? result.stderr : ''}`);
      // 도구가 하나뿐이면 늘어난 만큼이 그 출력이다. 다른 글이 함께 들어왔으면 어림을 쓴다.
      const alone = together.length === 1 && added < guess * 1.5;
      const tokens = Math.round(alone ? added : Math.min(guess, added)) - LONG_OUTPUT;
      if (tokens <= 0) return [];
      const command = (payload!.tool_input as { command?: unknown } | undefined)?.command;
      const turnId = lastAtOrBefore(turns, run.at)?.id ?? null;
      return [{ step, tokens, item: itemOf('output', turnId, steps[step]!, tokens, typeof command === 'string' ? command : null) }];
    });
  });
}

const itemOf = (cause: SavingCause, turnId: string | null, { call }: Step, tokens: number, text: string | null, more: Partial<SavingItem> = {}): Found =>
  ({ cause, at: call.ts, turnId, model: call.model || null, tokens, weight: 0, read: 0, written: 0, spent: [], carried: 0, text, ...more });

/** 들어온 호출에서는 캐시 쓰기로, 그 뒤로는 캐시 읽기로 센다. 캐시가 끊긴 호출의 몫은 끊긴 캐시가 가져간다. */
function spend(steps: Step[], all: Carried[]): void {
  const byStep = Map.groupBy(all, (c) => c.step);
  let held: Carried[] = [];
  steps.forEach(({ call, cut: isCut, lost }, k) => {
    if (isCut) held = [];
    if (lost === 0) {
      let left = call.cr;
      for (const c of held) {
        const tokens = Math.min(c.tokens, left);
        left -= tokens;
        c.item.read += tokens;
        c.item.carried++;
        pay(c.item, call.ts, tokens * USAGE_WEIGHT.cacheRead);
      }
    }
    let written = Math.max(0, call.cc - lost);
    let sent = call.i - Math.max(0, lost - call.cc);
    for (const c of byStep.get(k) ?? []) {
      const cached = Math.min(c.tokens, written);
      const plain = Math.min(c.tokens - cached, sent);
      written -= cached;
      sent -= plain;
      c.tokens = cached + plain;
      c.item.tokens = c.tokens;
      c.item.written += cached;
      pay(c.item, call.ts, cached * USAGE_WEIGHT.cacheCreation + plain * USAGE_WEIGHT.input);
      held.push(c);
    }
  });
}

function pay(item: Found, at: number, weight: number): void {
  item.weight += weight;
  item.spent.push([at, weight]);
}

/** 끊긴 캐시. 이어졌어도 캐시 읽기만큼은 들었을 것이므로 그만큼을 뺀 값이다. */
function breaks(db: Database, steps: Step[], turns: Turn[]): Found[] {
  const setup = setupReader(db);
  return steps.flatMap(({ call, lost }, k): Found[] => {
    if (lost === 0) return [];
    const before = steps[k - 1]!.call;
    const rest = call.ts - before.ts;
    // 후보가 둘이면 어느 쪽인지 기록으로 알 수 없다.
    const causes: CacheBreak[] = [...(rest >= CACHE_KEPT_MS ? ['idle' as const] : []), ...(before.model !== call.model ? ['model' as const] : []), ...(setup(before, call) ? ['setup' as const] : [])];
    // 거의 같은 때 나란히 보낸 두 호출도 이어졌다 끊긴 것처럼 보인다. 쉰 것도 바뀐 것도 없으면 그것과 가릴 수 없어 세지 않는다.
    if (!causes.includes('idle') && !causes.includes('setup')) return [];
    const why = causes.length === 1 ? causes[0]! : 'unknown';
    const written = Math.min(lost, call.cc);
    const weight = written * USAGE_WEIGHT.cacheCreation + (lost - written) * USAGE_WEIGHT.input - lost * USAGE_WEIGHT.cacheRead;
    return [{
      cause: 'cache', at: call.ts, turnId: lastAtOrBefore(turns, call.ts)?.id ?? null, model: call.model || null, tokens: lost,
      weight, read: 0, written, spent: [[call.ts, weight]], carried: 0, text: null, why, rest_min: Math.round(rest / 60_000), ...(why === 'model' ? { model_before: before.model || null } : {}),
    }];
  });
}

/**
 * 두 호출 사이에 늘 실리는 글(규칙, 도구)이 바뀌었나. 프록시를 거치지 않은 호출은 알 수 없다.
 * 도구는 이름의 목록이 달라져도 나중에 불러온 것이면 캐시가 그대로라, 실제로 보낸 글을 견준다.
 */
function setupReader(db: Database): (a: TalkCall, b: TalkCall) => boolean {
  const query = db.query('SELECT system_hash AS rules FROM proxy_requests WHERE id = ?');
  return (a, b) => {
    if (!a.call_key.startsWith('p|') || !b.call_key.startsWith('p|')) return false;
    const [x, y] = [a.call_key.slice(2), b.call_key.slice(2)];
    const [was, is] = [x, y].map((id) => (query.get(id) as { rules: string | null } | null)?.rules ?? null);
    if (was !== null && is !== null && was !== is) return true;
    const [sent, now] = [readSentTools(db, x), readSentTools(db, y)];
    return sent !== null && now !== null && sent !== now;
  };
}

/** 한 호출의 행을 두 번 열지 않는다. 프록시를 거치지 않은 호출은 null. */
function factsReader(db: Database): FactsOf {
  const read = proxyCallReader(db);
  const known = new Map<string, ProxyCallFacts | null>();
  return ({ call_key: key }) => {
    if (!key.startsWith('p|')) return null;
    if (!known.has(key)) known.set(key, read(key.slice(2)));
    return known.get(key)!;
  };
}

/** 이 대화가 끝낸 도구, 앞선 것부터. 사본에는 대화 색인이 없어 그 대화의 기간만 훑는다. */
function toolRuns(db: Database, talkId: string): ToolRun[] {
  const edge = (fn: 'MIN' | 'MAX'): number | null =>
    (db.query(`SELECT ${fn}(timestamp) AS at FROM requests WHERE session_id = ? AND type = 'tool_call'`).get(talkId) as { at: number | null }).at;
  const [from, to] = [edge('MIN'), edge('MAX')];
  if (from === null || to === null) return [];
  const { table, where } = toolCallSource(db, from);
  return db.query(`SELECT id, timestamp AS at, tool_name AS tool, api_request_id AS api FROM ${table}
    WHERE timestamp >= ? AND timestamp <= ? AND session_id = ? AND tool_name IS NOT NULL AND ${where} ORDER BY timestamp, id`).all(from, to, talkId) as ToolRun[];
}

function toolRowReader(db: Database): (r: ToolRun) => ToolRow {
  const query = db.query("SELECT turn_id AS turnId, tool_detail AS detail, COALESCE(agent_id, '') AS agent FROM requests WHERE id = ?");
  return (r) => ({ ...r, ...(query.get(r.id) as Pick<ToolRow, 'turnId' | 'detail' | 'agent'>) });
}

type Payload = Record<'tool_input' | 'tool_response', unknown>;
interface PayloadReader { (id: string): Payload | null; missing: () => number }

/** 원문이 지워졌거나 풀지 못하면 null. */
function payloadReader(db: Database): PayloadReader {
  const key = getActiveKey();
  const query = db.query('SELECT payload, payload_algo AS algo FROM request_payloads WHERE request_id = ?');
  let missing = 0;
  const read = (id: string): Payload | null => {
    const row = query.get(id) as { payload: string | null; algo: string | null } | null;
    try {
      const payload = JSON.parse(decodeText(row?.payload ?? null, row?.algo ?? null, key) ?? 'null') as Payload | null;
      if (payload === null) missing++;
      return payload;
    } catch {
      missing++;
      return null;
    }
  };
  return Object.assign(read, { missing: () => missing });
}

/** 글의 토큰 수 어림. 앞뒤 호출의 차이로 잰 결과에 맞춘 비율이다. */
function tokensIn(text: string): number {
  let wide = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) wide++;
  return (text.length - wide) * 0.5 + wide * 1.25;
}
