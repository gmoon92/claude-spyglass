/**
 * hook 모듈 — transcript JSONL 을 바이트 위치로 읽는 줄 읽기
 *
 * 책임:
 *  - 파일 전체를 메모리에 올리지 않고, 필요한 구간의 줄만 조각(chunk)으로 읽어 넘긴다.
 *  - 줄은 바이트(0x0A)로 나눈다 — 한글 같은 여러 바이트 글자가 조각 경계에 걸려도 깨지지 않는다.
 *    문자열 변환은 줄이 완성된 뒤 호출자가 한다.
 *
 * 외부 노출:
 *  - readAt(fd, position, length)  : 지정 위치 바이트 읽기
 *  - readLines(fd, from, to)       : 앞에서 뒤로 줄 읽기(시작·끝 위치 포함)
 *  - readLinesFromEnd(fd, size)    : 뒤에서 앞으로 줄 읽기
 *
 * 호출자: transcript.ts(parseTranscript), assistant-text-sync.ts
 * 의존성: node:fs
 */

import { readSync } from 'node:fs';

const NEWLINE = 0x0a;
const MAX_CHUNK_BYTES = 1024 * 1024;
/** 끝에서 읽을 때의 첫 조각 — 마지막 응답은 대부분 이 안에 있다. 모자라면 두 배씩 늘린다. */
const FIRST_TAIL_CHUNK_BYTES = 64 * 1024;

export interface TranscriptLine {
  /** 줄 시작 바이트 위치 */
  start: number;
  /** 다음 줄이 시작하는 위치(개행 포함) */
  end: number;
  bytes: Buffer;
  /** 개행으로 끝났는지 — false 면 아직 쓰는 중인 마지막 줄 */
  terminated: boolean;
}

/** position 부터 length 바이트. 파일이 그보다 짧으면 있는 만큼만 준다. */
export function readAt(fd: number, position: number, length: number): Buffer {
  const buffer = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const read = readSync(fd, buffer, filled, length - filled, position + filled);
    if (read === 0) break;
    filled += read;
  }
  return buffer.subarray(0, filled);
}

/** [from, to) 의 줄을 앞에서부터. from 은 줄 시작이어야 한다. */
export function* readLines(fd: number, from: number, to: number): Generator<TranscriptLine> {
  let position = from;
  let lineStart = from;
  let pending: Buffer[] = [];
  while (position < to) {
    const chunk = readAt(fd, position, Math.min(MAX_CHUNK_BYTES, to - position));
    if (chunk.length === 0) break;
    let cut = 0;
    for (let newline = chunk.indexOf(NEWLINE); newline >= 0; newline = chunk.indexOf(NEWLINE, cut)) {
      const end = position + newline + 1;
      yield { start: lineStart, end, bytes: join(pending, chunk.subarray(cut, newline)), terminated: true };
      pending = [];
      lineStart = end;
      cut = newline + 1;
    }
    if (cut < chunk.length) pending.push(chunk.subarray(cut));
    position += chunk.length;
  }
  if (pending.length > 0) {
    yield { start: lineStart, end: position, bytes: Buffer.concat(pending), terminated: false };
  }
}

/** [0, size) 의 줄을 뒤에서부터. 쓰다 만 마지막 줄도 한 줄로 준다. */
export function* readLinesFromEnd(fd: number, size: number): Generator<Buffer> {
  let position = size;
  let chunkBytes = FIRST_TAIL_CHUNK_BYTES;
  /** 시작을 아직 못 찾은 줄의 뒷부분 — 가까운 조각이 앞에 온다. */
  let pending: Buffer[] = [];
  while (position > 0) {
    const length = Math.min(chunkBytes, position);
    position -= length;
    chunkBytes = Math.min(chunkBytes * 2, MAX_CHUNK_BYTES);
    const chunk = readAt(fd, position, length);
    let end = chunk.length;
    while (end > 0) {
      const newline = chunk.lastIndexOf(NEWLINE, end - 1);
      if (newline < 0) break;
      yield Buffer.concat([chunk.subarray(newline + 1, end), ...pending]);
      pending = [];
      end = newline;
    }
    if (end > 0) pending.unshift(chunk.subarray(0, end));
  }
  if (pending.length > 0) yield Buffer.concat(pending);
}

function join(pending: Buffer[], last: Buffer): Buffer {
  return pending.length === 0 ? last : Buffer.concat([...pending, last]);
}
