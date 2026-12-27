/**
 * file-lock.ts — 다른 프로세스가 그래프 파일을 열고 있는지 묻는다.
 *
 * 왜: 서버를 다시 시작하면 옛 서버가 그래프를 닫는 동안 새 서버가 열 수 있다. 라이브러리도 잠금을 보지만 여는 도중에야 알려 준다.
 *   열기 전에 하는 복구(WAL 이름 바꾸기, 커서 되돌리기)가 남이 쓰는 파일을 건드리지 않으려면 먼저 알아야 한다.
 * 라이브러리와 같은 잠금(fcntl)을 묻는다. 잠그지는 않는다.
 *
 * 호출자: client.ts(open)
 */

import { dlopen, FFIType } from 'bun:ffi';
import { closeSync, existsSync, openSync } from 'node:fs';

/** lockf(3) 의 F_TEST. macOS 와 Linux 가 같다. */
const F_TEST = 3;
const LIBC: Partial<Record<NodeJS.Platform, string>> = { darwin: 'libSystem.B.dylib', linux: 'libc.so.6' };

let testLock: ((fd: number) => number) | null | undefined;

function loadTestLock(): ((fd: number) => number) | null {
  const libc = LIBC[process.platform];
  if (!libc) return null;
  try {
    const { symbols } = dlopen(libc, { lockf: { args: [FFIType.i32, FFIType.i32, FFIType.i64], returns: FFIType.i32 } });
    return (fd) => symbols.lockf(fd, F_TEST, 0);
  } catch {
    return null;
  }
}

/**
 * 이 프로세스가 그 파일을 열고 있지 않을 때만 부른다 — 확인하려고 연 파일을 닫으면 이 프로세스가 가진 잠금도 함께 풀린다.
 * @returns 물어볼 수 없는 환경이면 null.
 */
export function isHeldByOtherProcess(path: string): boolean | null {
  testLock ??= loadTestLock();
  if (!testLock) return null;
  if (!existsSync(path)) return false;
  const fd = openSync(path, 'r+');
  try {
    return testLock(fd) !== 0;
  } finally {
    closeSync(fd);
  }
}
