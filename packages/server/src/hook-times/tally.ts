/**
 * hook-times/tally.ts — 대화 기록의 줄에서 훅의 실행을 센다. 파일도 DB 도 모른다.
 *
 * 기다리게 하는 훅은 첨부(hook_success, hook_cancelled)에 걸린 시간과 함께 적힌다. 뒤에서 도는 훅은 async_hook_response 로만 적히므로 보지 않는다.
 * 아무것도 내놓지 않고 정상으로 끝난 실행은 어디에도 없다. 그래서 실행됐어야 할 횟수(due)를 함께 센다:
 *   도구 앞 = 그 도구의 호출, 도구 뒤 = 성공한 호출, 도구 묶음 뒤 = 도구를 부른 답, 답을 마칠 때 = stop_hook_summary 에 적힌 것.
 *   대화 중에 훅을 켜고 끄므로 그 훅의 첫 기록과 마지막 기록 사이만 센다. 나머지 실행 시점은 알 수 없어 0 이다.
 * 맥이 잠든 동안의 시간도 걸린 시간으로 적힌다. 제한을 훌쩍 넘긴 값은 제한까지만 센다(timeOf).
 * 기다린 시간은 함께 실행된 묶음에서 가장 긴 것 하나이고, 다른 묶음과 겹친 부분은 한 번만 센다.
 *   도구를 부른 때보다, 도구가 없는 훅은 대화의 바로 앞 기록보다 앞에서 기다렸다고 하지 않는다.
 * 함께 실행된 훅도 끝난 때는 몇 분까지 벌어진다. 그 사이에 다음 답의 도구 호출이나 답을 마친 요약은 끼지 않으므로 거기서 묶음을 닫는다.
 *
 * 호출 흐름: count.ts → tally
 */
import { localDay } from '@spyglass/storage';
import { hideSecrets } from '@spyglass/types';

type Json = Record<string, unknown>;

/** 뒤에 아무 기록도 오지 않는 묶음은 이만큼 지나면 다 적힌 것으로 본다. 훅의 기본 제한과 같다. */
export const SETTLED_MS = 600_000;
/** 결과 없이 끝난 호출이 쌓이지 않게. */
const OPEN_MAX = 200;
const SLOW_MAX = 3;

export interface HookName { event: string; tool: string; command: string }
export interface HookDay extends HookName {
  day: string;
  runs: number;
  late: number;
  due: number;
  ms: number[];
  saved: number;
  slow: Array<[at: number, ms: number, late: 0 | 1]>;
}

interface Run extends HookName { at: number; ms: number | null; late: boolean }
interface Group {
  useId: string;
  event: string;
  at: number;
  /** 대화에서 이 묶음의 바로 앞 기록의 때. */
  after: number | null;
  /** 도구 묶음 뒤의 훅이 몇째 묶음의 것인가. */
  batch: number;
  runs: Run[];
}
interface Call { tool: string; at: number; /** 그 도구의 몇째 호출, 몇째 성공인가. */ n: number; ok: number | null }

/** 이어 읽을 때 넘겨받는 중간값. JSON 으로 적어 둔다. */
export interface TallyState {
  calls: Record<string, number>;
  oks: Record<string, number>;
  batches: number;
  lastAnswer: string | null;
  open: Record<string, Call>;
  /** 훅마다 마지막으로 기록된 것이 몇째였나. */
  seen: Record<string, number>;
  /** 여기까지는 기다린 시간으로 셌다. */
  edge: number;
  /** 대화에 이어진 마지막 기록의 때. 훅의 기록은 아니다. */
  last: number | null;
  groups: Group[];
}

export const newState = (): TallyState => ({ calls: {}, oks: {}, batches: 0, lastAnswer: null, open: {}, seen: {}, edge: 0, last: null, groups: [] });

export interface Tallied { hooks: HookDay[]; waits: Map<string, number> }

/** 시간 제한이 없는 훅의 기본 제한(Claude Code). 제한에 걸리지 않고 이보다 오래 걸릴 수는 없다. */
const LIMIT_MS = 600_000;

/** 훅이 쓴 시간. 모르면 null. 제한에 걸린 훅은 조금 늦게 끝나기도 해서 두 배까지는 적힌 그대로 둔다. */
function timeOf({ durationMs, timeoutMs, timedOut }: Json): number | null {
  if (typeof durationMs !== 'number') return null;
  if (timedOut === true) return typeof timeoutMs === 'number' && durationMs > timeoutMs * 2 ? timeoutMs : durationMs;
  return durationMs > LIMIT_MS ? null : durationMs;
}

const textOf = (v: unknown): string => (typeof v === 'string' ? v : '');
export const hookKey = ({ event, tool, command }: HookName): string => `${event}\n${tool}\n${command}`;

/** 이 글자가 없는 줄은 풀어 보지 않는다. */
const WANTED = ['"hook_', '"tool_use"', '"tool_result"', '"stop_hook_summary"'].map((s) => Buffer.from(s));
export const isWanted = (line: Buffer): boolean => WANTED.some((w) => line.includes(w));

const [CHAINED, TIME, ASIDE, BACKGROUND] = ['"uuid":"', '"timestamp":"', '"isSidechain":true', '"async_hook_response"'].map((s) => Buffer.from(s)) as [Buffer, Buffer, Buffer, Buffer];

/**
 * isWanted 가 아닌 줄에서 때만 꺼낸다. 대화에 이어진 기록이 아니면 null.
 * 도는 중에 끼어드는 기록(기다리는 말, 뒤에서 도는 훅의 답)은 앞 기록이 아니다.
 */
export function chainedAt(line: Buffer): Json | null {
  if (!line.includes(CHAINED) || line.includes(ASIDE) || line.includes(BACKGROUND)) return null;
  const at = line.indexOf(TIME);
  return at < 0 ? null : { uuid: '-', timestamp: line.toString('latin1', at + TIME.length, line.indexOf(0x22, at + TIME.length)) };
}

/**
 * 줄을 세고 state 를 나아가게 한다. 아직 덜 적힌 묶음은 state 에 남겨 다음에 센다.
 *
 * @param now 마지막 줄까지 읽은 때. 중간까지만 읽었으면 null
 * @param from 이보다 앞의 기록은 차례만 세고 값에는 넣지 않는다
 */
export function tally(lines: Iterable<Json>, state: TallyState, now: number | null, from: number): Tallied {
  const days = new Map<string, HookDay>();
  const waits = new Map<string, number>();

  const dayOf = (hook: HookName, at: number): HookDay => {
    const day = localDay(at);
    const key = `${day}\n${hookKey(hook)}`;
    let d = days.get(key);
    if (!d) days.set(key, d = { event: hook.event, tool: hook.tool, command: hook.command, day, runs: 0, late: 0, due: 0, ms: [], saved: 0, slow: [] });
    return d;
  };

  const settle = (g: Group): void => {
    const call = state.open[g.useId];
    const nth = g.event === 'PreToolUse' ? call?.n : g.event === 'PostToolUse' ? call?.ok : g.event === 'PostToolBatch' ? g.batch : undefined;
    const counted = g.event === 'PreToolUse' || g.event === 'PostToolUse' || g.event === 'PostToolBatch';
    const byTime = g.runs.filter((r) => r.ms !== null).sort((a, b) => b.ms! - a.ms!);
    for (const r of g.runs) {
      const key = hookKey(r);
      const before = state.seen[key];
      if (nth != null) state.seen[key] = Math.max(nth, before ?? 0);
      if (r.at < from) continue;
      const d = dayOf(r, r.at);
      d.runs++;
      if (r.late) d.late++;
      if (counted) d.due += nth == null || before === undefined ? 1 : Math.max(0, nth - before);
      if (r.ms === null) continue;
      d.ms.push(r.ms);
      if (r === byTime[0]) d.saved += r.ms - (byTime[1]?.ms ?? 0);
      d.slow = [...d.slow, [r.at, r.ms, r.late ? 1 : 0] as [number, number, 0 | 1]].sort((a, b) => b[1] - a[1]).slice(0, SLOW_MAX);
    }
  };

  /** 묶음이 기다리게 한 동안. 가장 오래 걸린 훅의 것이다. */
  const waitOf = (g: Group): Array<{ start: number; end: number }> => {
    const longest = g.runs.reduce<Run | null>((a, r) => (r.ms !== null && r.ms > (a?.ms ?? -1) ? r : a), null);
    if (!longest || longest.at < from) return [];
    return [{ start: Math.max(longest.at - longest.ms!, state.open[g.useId]?.at ?? g.after ?? 0), end: longest.at }];
  };

  const close = (done: Group[]): void => {
    if (done.length === 0) return;
    state.groups = state.groups.filter((g) => !done.includes(g));
    for (const { start, end } of done.flatMap(waitOf).sort((a, b) => a.start - b.start)) {
      const fresh = Math.max(start, state.edge);
      if (end <= fresh) continue;
      waits.set(localDay(end), (waits.get(localDay(end)) ?? 0) + end - fresh);
      state.edge = end;
    }
    done.sort((a, b) => a.at - b.at).forEach(settle);
  };

  for (const line of lines) {
    const at = Date.parse(textOf(line.timestamp));
    if (Number.isNaN(at) || line.isSidechain === true) continue;

    const attached = line.attachment as Json | null | undefined;
    if (attached?.type === 'hook_success' || attached?.type === 'hook_cancelled') {
      const command = hideSecrets(textOf(attached.command));
      if (!command) continue; // 누가 멈췄는지 적히지 않은 것
      const event = textOf(attached.hookEvent);
      const useId = textOf(attached.toolUseID);
      const toolHook = /^(?:Pre|Post)ToolUse/.test(event);
      const run: Run = {
        event, tool: toolHook ? textOf(attached.hookName).slice(event.length + 1) : '', command, at,
        ms: timeOf(attached), late: attached.timedOut === true,
      };
      const group = state.groups.find((g) => g.useId === useId && g.event === event);
      if (group) {
        group.runs.push(run);
        group.at = Math.max(group.at, at);
      } else state.groups.push({ useId, event, at, after: state.last ?? null, batch: state.batches, runs: [run] });
      continue;
    }
    if (line.uuid && !textOf(attached?.type).startsWith('hook_')) state.last = at;
    if (line.subtype === 'stop_hook_summary') {
      close(state.groups);
      for (const info of Array.isArray(line.hookInfos) ? line.hookInfos as Json[] : []) {
        const command = hideSecrets(textOf(info?.command));
        if (command && at >= from) dayOf({ event: 'Stop', tool: '', command }, at).due++;
      }
      continue;
    }
    const message = line.message as Json | null | undefined;
    if (!Array.isArray(message?.content)) continue;
    for (const block of message.content as Json[]) {
      if (block?.type === 'tool_use') {
        const [id, tool] = [textOf(block.id), textOf(block.name)];
        if (!id || state.open[id]) continue;
        const isNewAnswer = state.lastAnswer !== textOf(message.id);
        if (isNewAnswer) close(state.groups);
        state.calls[tool] = (state.calls[tool] ?? 0) + 1;
        state.open[id] = { tool, at, n: state.calls[tool], ok: null };
        if (isNewAnswer) {
          state.lastAnswer = textOf(message.id);
          state.batches++;
        }
      } else if (block?.type === 'tool_result' && block.is_error !== true) {
        const call = state.open[textOf(block.tool_use_id)];
        if (!call || call.ok !== null) continue;
        state.oks[call.tool] = (state.oks[call.tool] ?? 0) + 1;
        call.ok = state.oks[call.tool];
      }
    }
  }

  if (now !== null) close(state.groups.filter((g) => g.at < now - SETTLED_MS));
  const open = Object.entries(state.open);
  if (open.length > OPEN_MAX) state.open = Object.fromEntries(open.slice(-OPEN_MAX));
  return { hooks: [...days.values()], waits };
}
