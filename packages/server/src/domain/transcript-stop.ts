/**
 * 대화 기록 파일에서 내가 멈춘 흔적을 찾는다 — 훅과 보낸 글에는 멈춘 것이 남지 않을 때가 있다.
 *
 * 파일은 수백 MB 가 될 수 있어 그 시각 둘레만 읽는다. 줄은 적힌 차례라 시각으로 반씩 줄여 자리를 찾는다.
 * 호출 흐름: domain/talk-asks.ts turnOf → storage queries/turn-group.ts → 여기. 화면 조회의 Worker 안에서 돈다.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { Stopped } from '@spyglass/storage';

const MARK = '[Request interrupted by user';
const CHUNK = 64 * 1024;
/** 그림이 실린 줄은 수 MB 다. 이만큼 읽어도 온전한 줄이 없으면 그 자리는 건너뛴다. */
const LINE_MAX = 16 * 1024 * 1024;
/** 한 차례가 이보다 크면 앞쪽만 본다. */
const READ_MAX = 32 * 1024 * 1024;
/** 멈추면서 보낸 글은 멈춤 글과 같은 순간에 적힌다. */
const SAME_MS = 1_000;

interface Line { type?: string; timestamp?: string; isSidechain?: boolean; isMeta?: boolean; message?: { content?: unknown } }

/** 그 사이에 멈춘 것, 앞선 것부터. from 과 to 는 둘 다 든다. 파일이 없거나 읽지 못하면 null. */
export function findStops(path: string, from: number, to: number): Stopped[] | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const { size } = fstatSync(fd);
    const start = placeOf(fd, size, from)[0];
    const end = Math.min(size, placeOf(fd, size, to)[1] + CHUNK, start + READ_MAX);
    const lines = read(fd, start, end).split('\n');
    return lines.flatMap((text, i): Stopped[] => {
      if (!text.includes(MARK)) return [];
      const line = parse(text);
      const at = timeOf(line);
      return line === null || at === null || at < from || at > to || !isStop(line) ? [] : [{ at, resent: isResent(lines, i, at) }];
    });
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** 멈춤 글 바로 뒤에 같은 순간의 내 글이 있나. */
function isResent(lines: readonly string[], i: number, stoppedAt: number): boolean {
  for (const text of lines.slice(i + 1)) {
    const line = parse(text);
    if (line === null || line.isSidechain || line.isMeta || (line.type !== 'user' && line.type !== 'assistant')) continue;
    const at = timeOf(line);
    return line.type === 'user' && at !== null && at - stoppedAt <= SAME_MS && textsOf(line).length > 0;
  }
  return false;
}

/** 그때의 줄이 있는 자리. 앞 값보다 앞의 줄은 그때보다 이르고, 뒤 값보다 뒤의 줄은 그때거나 그보다 늦다. */
function placeOf(fd: number, size: number, at: number): [number, number] {
  let [low, high] = [0, size];
  while (high - low > CHUNK) {
    const middle = low + Math.floor((high - low) / 2);
    const time = firstTime(fd, middle, high);
    if (time !== null && time < at) low = middle;
    else high = middle;
  }
  return [low, high];
}

/** 그 자리 뒤에서 처음 시작하는 줄의 시각. */
function firstTime(fd: number, from: number, to: number): number | null {
  for (let length = CHUNK; ; length *= 4) {
    const end = Math.min(to, from + length);
    // 앞뒤 줄은 잘렸을 수 있다.
    for (const text of read(fd, from, end).split('\n').slice(1, -1)) {
      const at = timeOf(parse(text));
      if (at !== null) return at;
    }
    if (end === to || length >= LINE_MAX) return null;
  }
}

function read(fd: number, from: number, to: number): string {
  const bytes = Buffer.allocUnsafe(Math.max(0, to - from));
  return bytes.toString('utf8', 0, readSync(fd, bytes, 0, bytes.length, from));
}

function parse(text: string): Line | null {
  try { return JSON.parse(text) as Line | null; } catch { return null; }
}

function timeOf(line: Line | null): number | null {
  const at = Date.parse(line?.timestamp ?? '');
  return Number.isNaN(at) ? null : at;
}

/** 내 대화에 Claude Code 가 적은 멈춤 글인가. 그 말을 옮겨 적은 도구 결과와 하위 에이전트의 것은 아니다. */
const isStop = (line: Line): boolean => line.type === 'user' && !line.isSidechain && textsOf(line).some((text) => text.startsWith(MARK));

function textsOf({ message }: Line): string[] {
  const content = message?.content;
  if (typeof content === 'string') return [content];
  return Array.isArray(content) ? (content as Array<{ type?: string; text?: unknown }>).flatMap((p) => (p.type === 'text' && typeof p.text === 'string' ? [p.text] : [])) : [];
}
