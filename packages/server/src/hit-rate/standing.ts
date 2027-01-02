/**
 * hit-rate/standing.ts — 앞서 부른 문서가 명령을 실행한 때에도 실려 있었나(순수)
 *
 * 압축되면 앞서 부른 스킬의 글은 빠지고, Claude Code 가 최근에 부른 것부터 일정한 양까지 다시 싣는다. 그래서 압축이 있었다는 것만으로는
 * 모른다. 기록에서 다시 실린 것이 보이면 실려 있던 것이고, 안 보이거나 볼 수 없으면 사용됨으로도 사용되지 않음으로도 세지 않는다.
 *
 * 호출자: hit-rate/judge.ts
 */
import type { CompactionSpan, CompactionTime } from '@spyglass/storage';

/** loaded 실려 있었다 · unsure 압축되어 모른다 · never 이 대화에서 부른 적이 없다 */
export type Standing = 'loaded' | 'unsure' | 'never';

/** 다시 실린 글이 압축이 끝났다는 표시보다 먼저 적히는 일이 있다. 그 표시에서 이만큼 앞까지 본다. */
const LOOK_BACK_MS = 60_000;
/** 압축 한 번이 끝났다는 표시는 둘이고 거의 함께 온다. */
const SAME_MS = 5_000;

export interface StandingInput {
  compactions: ReadonlyArray<CompactionTime>;
  /** 이 앞의 압축 기록은 지워져 없을 수 있다. */
  knownFrom: number;
  /** 압축 뒤 다시 실린 스킬의 이름. 볼 수 없으면 null. */
  reloaded: (sessionId: string, compaction: CompactionSpan, before: number) => ReadonlySet<string> | null;
}

/** @returns (대화, 문서, 마지막으로 부른 때, 명령을 실행한 때) → 실려 있었나 */
export function makeStanding({ compactions, knownFrom, reloaded }: StandingInput): (sessionId: string, doc: string, calledAt: number | undefined, at: number) => Standing {
  const bySession = Map.groupBy([...compactions].sort((a, b) => a.at - b.at), (c) => c.session_id);
  return (sessionId, doc, calledAt, at) => {
    if (calledAt === undefined) return 'never';
    const marks = marksBefore(bySession.get(sessionId) ?? [], at);
    const last = marks.at(-1);
    if (!last || last.at <= calledAt) return calledAt < knownFrom ? 'unsure' : 'loaded';
    return reloaded(sessionId, spanOf(marks), at)?.has(doc) ? 'loaded' : 'unsure';
  };
}

/** 그때까지의 압축. 시작만 하고 그 뒤에 끝난 것은 뺀다 — 압축은 일하는 동안 뒤에서 돌기도 하고, 끝날 때까지는 글이 그대로 실려 있다. */
function marksBefore(marks: readonly CompactionTime[], at: number): readonly CompactionTime[] {
  const next = marks.findIndex((c) => c.at >= at);
  let end = next < 0 ? marks.length : next;
  if (next >= 0 && !marks[next]!.begins) while (end > 0 && marks[end - 1]!.begins) end--;
  return marks.slice(0, end);
}

/** 마지막 압축의 글을 어디부터 찾나. 가까이에 다른 압축이 있어 어느 압축의 글인지 모르면 끝난 때부터만 본다. */
function spanOf(marks: readonly CompactionTime[]): CompactionSpan {
  const at = marks.at(-1)!.at;
  const back = at - LOOK_BACK_MS;
  const begun = marks.findLastIndex((c) => c.begins);
  if (begun >= 0 && marks.slice(begun + 1).every((c) => c.at >= back)) return { from: Math.max(marks[begun]!.at, back), at, begun: true };
  return { from: marks.some((c) => c.at >= back && c.at < at - SAME_MS) ? at : back, at, begun: false };
}
