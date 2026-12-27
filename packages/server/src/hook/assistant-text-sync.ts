/**
 * hook 모듈 — transcript 의 assistant 텍스트 응답을 requests 에 이어서 저장
 *
 * 책임:
 *  - transcript 파일마다 어디까지 저장했는지 기억하고, 훅이 올 때 늘어난 부분만 읽어 저장한다.
 *  - 읽지 않은 양이 많으면(서버를 막 켠 뒤의 큰 파일) 끝부분만 바로 저장하고, 앞부분은 이벤트 루프를
 *    쉬어 가며 나눠서 끝까지 읽는다. 끝부분만 읽고 말면 서버가 꺼져 있던 동안의 응답이 빠진다.
 *
 * 규칙:
 *  - 저장에 실패한 줄은 따로 적어 두고 다음 줄로 넘어간다. 한 줄이 계속 실패해도 나머지는 저장된다.
 *    적어 둔 줄은 간격을 늘려 가며 정해진 횟수만 다시 시도한다(RETRY_DELAYS_MS).
 *  - 개행이 없는 마지막 줄은 읽어 보되 위치를 옮기지 않는다(쓰는 중일 수 있다).
 *  - 파일이 바뀌거나(dev·ino) 줄거나, 기억한 위치 바로 앞 내용이 다르면 처음부터 읽는다.
 *    다시 읽어도 이미 있는 행은 persistAssistantTextResponses 가 건너뛴다.
 *
 * 외부 노출:
 *  - syncAssistantTexts(db, transcriptPath, context): 저장하고, 파일의 마지막 텍스트 응답 id 를 돌려준다
 *
 * 호출자: handlers/post-tool-use.handler.ts(PostToolUse), ../events.ts(Stop)
 * 의존성: transcript-lines.ts, transcript.ts(줄 해석), persist.ts(저장)
 */

import { closeSync, fstatSync, openSync, type Stats } from 'node:fs';
import type { Database } from 'bun:sqlite';
import { persistAssistantTextResponses, type AssistantTextContext } from './persist';
import { parseAssistantMessageId, parseAssistantTextLine } from './transcript';
import { readAt, readLines } from './transcript-lines';

/** 훅 안에서 바로 읽는 한도이자, 나눠 읽을 때 한 번에 읽는 양. */
const STEP_BYTES = 1024 * 1024;
/** 나눠 읽는 한 걸음의 시간 한도. 읽기보다 저장이 오래 걸려, 크기만으로는 한 걸음이 수백 ms 까지 늘어난다. */
const STEP_BUDGET_MS = 8;
/** 나눠 읽는 사이의 쉬는 시간 — 그동안 다른 요청을 처리한다. */
const STEP_PAUSE_MS = 4;
/** 기억하는 파일 수 상한. 넘으면 가장 오래 안 쓴 것부터 잊는다(잊은 파일은 처음 보는 파일처럼 다시 읽는다). */
const MAX_CURSORS = 512;
/**
 * 같은 파일이 이어진 것인지 확인하려고 위치 바로 앞에서 기억하는 바이트 수.
 * 줄 끝에는 세션 id·버전·브랜치처럼 줄마다 같은 값이 온다. 줄마다 다른 uuid·시각까지 닿아야 구분된다.
 */
const MARK_BYTES = 512;
/** 저장에 실패한 줄을 다시 시도하기까지의 시간. 다 쓰면 그 줄은 포기한다. */
const RETRY_DELAYS_MS = [1_000, 10_000, 60_000, 600_000, 3_600_000];

/** 아직 저장하지 못한 구간 — 나눠 읽을 앞부분, 또는 저장에 실패한 한 줄. 양 끝은 줄 경계다. */
interface PendingRange {
  from: number;
  to: number;
  context: AssistantTextContext;
  /** 저장에 실패한 횟수. 아직 읽지 않은 구간은 0 */
  failures: number;
  /** 이 시각 전에는 다시 시도하지 않는다 */
  retryAt: number;
}

interface TextCursor {
  dev: number;
  ino: number;
  /** 다음에 읽을 줄의 시작 위치. 이 앞은 pending 을 빼고 모두 저장했다. */
  offset: number;
  mark: Buffer;
  lastMessageId: string | null;
  pending: PendingRange[];
}

interface BacklogJob {
  db: Database;
  transcriptPath: string;
  cursor: TextCursor;
}

const cursorsByDb = new WeakMap<Database, Map<string, TextCursor>>();
/** 여러 세션이 한꺼번에 밀려도 한 번에 하나씩만 읽는다. */
const backlogJobs: BacklogJob[] = [];

/**
 * 늘어난 부분의 텍스트 응답을 저장한다.
 *
 * @returns 파일에서 가장 마지막인 텍스트 응답의 message.id. 없거나 파일을 못 열면 null
 */
export function syncAssistantTexts(
  db: Database,
  transcriptPath: string,
  context: AssistantTextContext,
): string | null {
  let fd: number;
  try {
    fd = openSync(transcriptPath, 'r');
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    const cursor = resumeCursor(db, transcriptPath, fd, stat);
    const from = findCatchUpStart(fd, cursor.offset, stat.size);
    if (from > cursor.offset) {
      cursor.pending.push({ from: cursor.offset, to: from, context, failures: 0, retryAt: 0 });
    }
    const { savedTo, lastMessageId, failedLines } = saveRange(db, fd, from, stat.size, context);
    scheduleRetries(cursor, failedLines, context, 1);
    if (savedTo !== cursor.offset) {
      const markBytes = Math.min(MARK_BYTES, savedTo);
      cursor.mark = readAt(fd, savedTo - markBytes, markBytes);
      cursor.offset = savedTo;
    }
    cursor.lastMessageId = lastMessageId ?? cursor.lastMessageId;
    if (findDueRange(cursor)) enqueueBacklog({ db, transcriptPath, cursor });
    return cursor.lastMessageId;
  } finally {
    closeSync(fd);
  }
}

/** 이어 읽을 수 있으면 기억한 위치를, 아니면 처음 위치를 준다. */
function resumeCursor(db: Database, transcriptPath: string, fd: number, stat: Stats): TextCursor {
  let cursors = cursorsByDb.get(db);
  if (!cursors) {
    cursors = new Map();
    cursorsByDb.set(db, cursors);
  }
  const known = cursors.get(transcriptPath);
  const cursor = known && isSameFile(known, fd, stat)
    ? known
    : { dev: stat.dev, ino: stat.ino, offset: 0, mark: Buffer.alloc(0), lastMessageId: null, pending: [] };
  // Map 은 넣은 순서를 지킨다 — 다시 넣어 맨 뒤(최근 사용)로 보낸다.
  cursors.delete(transcriptPath);
  cursors.set(transcriptPath, cursor);
  if (cursors.size > MAX_CURSORS) {
    cursors.delete(cursors.keys().next().value as string);
  }
  return cursor;
}

function isSameFile(cursor: TextCursor, fd: number, stat: Stats): boolean {
  return cursor.dev === stat.dev
    && cursor.ino === stat.ino
    && cursor.offset <= stat.size
    && readAt(fd, cursor.offset - cursor.mark.length, cursor.mark.length).equals(cursor.mark);
}

/**
 * 훅 안에서 바로 읽을 시작 위치. 밀린 양이 적으면 offset 그대로, 많으면 끝부분만 고른다.
 *
 * 끝부분은 새 응답(message.id)이 시작하는 줄부터이고 텍스트 응답을 하나 이상 담는다.
 *  - 한 응답이 두 구간에 나뉘면 뒤 구간의 텍스트가 먼저 저장돼 '먼저 나온 텍스트를 남긴다'는 규칙이 깨진다.
 *  - Stop 은 마지막 텍스트 응답이 저장돼 있어야 대체 행을 만들지 않는다.
 */
function findCatchUpStart(fd: number, offset: number, size: number): number {
  if (size - offset <= STEP_BYTES) return offset;
  for (let tailBytes = STEP_BYTES; size - tailBytes > offset; tailBytes *= 2) {
    const start = findMessageStartBeforeText(fd, size - tailBytes, size);
    if (start !== null) return start;
  }
  return offset;
}

function findMessageStartBeforeText(fd: number, from: number, to: number): number | null {
  let firstMessageId: string | null = null;
  let messageStart: number | null = null;
  for (const line of readLines(fd, from, to)) {
    if (line.start === from) continue; // 줄 중간에서 시작했을 수 있다
    if (messageStart === null) {
      const messageId = parseAssistantMessageId(line.bytes);
      if (messageId === null) continue;
      firstMessageId ??= messageId;
      if (messageId === firstMessageId) continue;
      messageStart = line.start;
    }
    if (parseAssistantTextLine(line.bytes)) return messageStart;
  }
  return null;
}

interface LineRange {
  from: number;
  to: number;
}

/**
 * [from, to) 의 텍스트 응답을 한 줄씩 저장한다. limit 이 있으면 한 줄 이상 처리한 뒤 한도에서 멈춘다.
 *
 * @returns savedTo — 처리를 마친 줄의 끝. failedLines — 그 안에서 저장하지 못한 줄.
 *   쓰다 만 마지막 줄은 어느 쪽에도 넣지 않는다(다음 훅이 그 줄부터 다시 읽는다).
 */
function saveRange(
  db: Database,
  fd: number,
  from: number,
  to: number,
  context: AssistantTextContext,
  limit?: { bytes: number; ms: number },
): { savedTo: number; lastMessageId: string | null; failedLines: LineRange[] } {
  const stopAt = limit ? from + limit.bytes : Infinity;
  const deadline = limit ? performance.now() + limit.ms : Infinity;
  const failedLines: LineRange[] = [];
  let lastMessageId: string | null = null;
  let savedTo = from;
  for (const line of readLines(fd, from, to)) {
    const entry = parseAssistantTextLine(line.bytes);
    if (entry) {
      lastMessageId = entry.messageId;
      const { failed } = persistAssistantTextResponses(db, [entry], context);
      if (failed.length > 0 && line.terminated) failedLines.push({ from: line.start, to: line.end });
    }
    if (line.terminated) savedTo = line.end;
    if (savedTo >= stopAt || performance.now() >= deadline) break;
  }
  return { savedTo, lastMessageId, failedLines };
}

/** 실패한 줄을 다시 시도할 구간으로 적는다. failures 는 이번까지 실패한 횟수. */
function scheduleRetries(
  cursor: TextCursor,
  lines: LineRange[],
  context: AssistantTextContext,
  failures: number,
): void {
  if (lines.length === 0) return;
  const delay = RETRY_DELAYS_MS[failures - 1];
  if (delay === undefined) {
    console.error(`[Hook] Gave up saving an assistant text response after ${failures} attempts: session ${context.sessionId}, byte ${lines[0].from}`);
    return;
  }
  const retryAt = Date.now() + delay;
  cursor.pending.push(...lines.map((line) => ({ ...line, context, failures, retryAt })));
}

function findDueRange(cursor: TextCursor): PendingRange | undefined {
  const now = Date.now();
  return cursor.pending.find((range) => range.retryAt <= now);
}

function enqueueBacklog(job: BacklogJob): void {
  if (backlogJobs.some((queued) => queued.cursor === job.cursor)) return;
  backlogJobs.push(job);
  if (backlogJobs.length === 1) setTimeout(runBacklogStep, STEP_PAUSE_MS);
}

function runBacklogStep(): void {
  let hasMore = false;
  try {
    hasMore = saveBacklogStep(backlogJobs[0]);
  } catch (e) {
    console.error('[Hook] Failed to backfill assistant text responses:', e);
  }
  if (!hasMore) backlogJobs.shift();
  if (backlogJobs.length > 0) setTimeout(runBacklogStep, STEP_PAUSE_MS);
}

/** 저장하지 못한 구간을 한 걸음 처리한다. 지금 할 일이 더 없으면 false — 남은 구간은 다음 훅이 다시 줄 세운다. */
function saveBacklogStep({ db, transcriptPath, cursor }: BacklogJob): boolean {
  const range = findDueRange(cursor);
  if (!range || cursorsByDb.get(db)?.get(transcriptPath) !== cursor) return false;
  const fd = openSync(transcriptPath, 'r');
  try {
    if (!isSameFile(cursor, fd, fstatSync(fd))) return false; // 다음 훅이 처음부터 읽는다
    const { savedTo, failedLines } = saveRange(
      db, fd, range.from, range.to, range.context, { bytes: STEP_BYTES, ms: STEP_BUDGET_MS },
    );
    range.from = savedTo;
    if (range.from >= range.to) cursor.pending.splice(cursor.pending.indexOf(range), 1);
    scheduleRetries(cursor, failedLines, range.context, range.failures + 1);
    return findDueRange(cursor) !== undefined;
  } finally {
    closeSync(fd);
  }
}
