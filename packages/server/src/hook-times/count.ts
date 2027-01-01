/**
 * hook-times/count.ts — 대화 기록 파일을 이어 읽어 훅의 시간을 모은다(hook_runs, Migration 104).
 *
 * 한 걸음에 파일 하나를 STEP_BYTES 까지 읽고, 어디까지 읽었는지를 센 값과 한 트랜잭션에 적는다 — 도중에 꺼져도 두 번 세지 않는다.
 * 파일은 잠금 밖에서 읽는다. 지난 30일의 파일을 새것부터 채우고, 그 뒤로는 기록이 온 대화의 파일만 1분에 한 번까지 본다.
 * 서브에이전트의 파일은 읽지 않는다 — 여럿이 나란히 돌아, 그 훅을 더하면 사람이 기다린 시간이 아니다.
 *
 * 호출 흐름: runtime/usage-sync.ts(쓰기 Worker) → countHookRuns
 */
import { closeSync, fstatSync, openSync, statSync } from 'node:fs';
import type { Database } from 'bun:sqlite';
import { getHookFile, markHookRunsFilled, putHookRuns, talkPaths } from '@spyglass/storage';
import { readLines } from '../hook/transcript-lines';
import { chainedAt, isWanted, newState, SETTLED_MS, tally, type TallyState } from './tally';

const STEP_BYTES = 4 * 1024 * 1024;
const LOOK_MS = 60_000;
const KEEP_MS = 30 * 24 * 60 * 60_000;

interface TalkFile { path: string; sessionId: string }
interface Work { lookedAt: number; queue: TalkFile[]; /** 지금 파일에서 한 번에 읽는 양. 한 줄이 이보다 길면 늘린다. */ bytes: number }

const workOf = new WeakMap<Database, Work>();

/** 한 걸음 센다. 지금 더 읽을 것이 없으면 true. */
export function countHookRuns(db: Database, now = Date.now()): boolean {
  let work = workOf.get(db);
  if (!work) workOf.set(db, work = { lookedAt: 0, queue: [], bytes: STEP_BYTES });
  if (work.queue.length === 0) {
    if (now - work.lookedAt < LOOK_MS) return true;
    work.queue = filesToRead(db, work.lookedAt === 0 ? null : work.lookedAt - SETTLED_MS - 2 * LOOK_MS, now);
    work.lookedAt = now;
  }
  const file = work.queue[0];
  if (file && !readStep(db, file, work, now)) return false;
  work.queue.shift();
  work.bytes = STEP_BYTES;
  if (work.queue.length > 0) return false;
  markHookRunsFilled(db);
  return true;
}

/** 읽은 곳보다 길어진 파일과 끝에 덜 적힌 묶음이 남은 파일, 마지막으로 바뀐 것부터. since 가 null 이면 30일의 대화를 모두 본다. */
function filesToRead(db: Database, since: number | null, now: number): TalkFile[] {
  return talkPaths(db, since).flatMap((f) => {
    const stat = statSync(f.path, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.mtimeMs < now - KEEP_MS) return [];
    const saved = getHookFile(db, f.path);
    const isLeftOver = saved?.state.includes('"groups":[{') && stat.mtimeMs < now - SETTLED_MS;
    return stat.size === saved?.offset && !isLeftOver ? [] : [{ ...f, at: stat.mtimeMs }];
  }).sort((a, b) => b.at - a.at);
}

/** 파일 하나를 조금 읽는다. 끝까지 읽었으면 true. */
function readStep(db: Database, { path, sessionId }: TalkFile, work: Work, now: number): boolean {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return true; // 그사이 지워졌거나 읽을 수 없는 파일
  }
  try {
    const size = fstatSync(fd).size;
    const saved = getHookFile(db, path);
    // 짧아졌으면 다른 내용이다. 앞의 값은 이미 센 실행이라 두고, 지금 끝부터 잇는다.
    const from = saved ? Math.min(saved.offset, size) : 0;
    const to = Math.min(size, from + work.bytes);
    let end = from;
    const lines: Array<Record<string, unknown>> = [];
    let before: Record<string, unknown> | null = null;
    for (const line of readLines(fd, from, to)) {
      if (!line.terminated) break;
      end = line.end;
      if (!isWanted(line.bytes)) {
        before = chainedAt(line.bytes) ?? before;
        continue;
      }
      if (before) lines.push(before);
      before = null;
      try {
        const parsed = JSON.parse(line.bytes.toString('utf8')) as Record<string, unknown> | null;
        if (parsed && typeof parsed === 'object') lines.push(parsed);
      } catch {
        // 깨진 줄은 건너뛴다
      }
    }
    if (before) lines.push(before);
    if (end === from && to < size) {
      work.bytes *= 2;
      return false;
    }
    const whole = to === size;
    const state = saved && saved.offset <= size ? JSON.parse(saved.state) as TallyState : newState();
    const counted = tally(lines, state, whole ? now : null, now - KEEP_MS);
    // 쓰는 중인 마지막 줄이나 덜 적힌 묶음만 남았으면 다음에 다시 본다(filesToRead).
    if (end !== from || counted.hooks.length > 0) putHookRuns(db, { path, sessionId, offset: end, state: JSON.stringify(state), ...counted }, now);
    return whole;
  } finally {
    closeSync(fd);
  }
}
