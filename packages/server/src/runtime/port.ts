/**
 * 포트/프로세스 유틸리티 — 가용성 확인, lsof 기반 PID 탐색, 종료 대기.
 *
 * 변경 이유: 포트 점유 처리 정책(lsof/SIGTERM/SIGKILL/대기 시간) 변경 시 묶여서 손이 가는 묶음.
 */

import { HOST } from './config';

/**
 * 포트 사용 가능 여부 확인 (테스트 서버로 검증)
 */
export async function isPortAvailable(port: number): Promise<boolean> {
  try {
    const testServer = Bun.serve({
      port,
      hostname: HOST,
      fetch: () => new Response("test"),
    });
    testServer.stop();
    return true;
  } catch {
    return false;
  }
}

/**
 * 포트를 LISTEN 중인 프로세스 ID 목록 찾기.
 *
 * `-sTCP:LISTEN` 필터가 없으면 lsof는 해당 포트로 ESTABLISHED 연결을 가진
 * 클라이언트 PID까지 함께 돌려준다. spyglass 프록시 특성상 Claude Code·TUI 등
 * 클라이언트가 항상 붙어 있기 때문에, 필터 없이 결과를 kill 대상으로 쓰면
 * 서버뿐 아니라 작업 중인 Claude Code 세션까지 SIGTERM/SIGKILL 당하는 사고가 발생한다.
 * LISTEN 상태 프로세스만 골라 서버 한 명만 종료시킨다.
 */
export function findProcessesByPort(port: number): number[] {
  try {
    const { execSync } = require('child_process');
    const out = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN`, { encoding: 'utf-8' }).trim();
    return out ? out.split('\n').map(Number).filter((n: number) => !isNaN(n) && n > 0) : [];
  } catch {
    return [];
  }
}

/** 명령줄이 spyglass 서버인지 — 옛 포트(9999 등)는 흔한 번호라 다른 프로그램일 수 있다. */
export function isSpyglassServerProcess(pid: number): boolean {
  try {
    const { execSync } = require('child_process');
    const cmd = execSync(`ps -o command= -p ${pid}`, { encoding: 'utf-8' }).trim();
    return /packages\/server\/src\/(index|cli)\.ts|\bspyglass\b/.test(cmd);
  } catch {
    return false;
  }
}

/**
 * 종료·재시작 대상 서버 PID — 기본 포트를 듣는 프로세스 + 옛 포트를 듣는 spyglass 서버.
 *
 * 포트를 바꾼 직후(9999 → 45277) 예전 서버는 옛 포트만 듣고 있다. 기본 포트만 보면 그 서버를 못 찾아
 * 재시작 때 두 서버가 함께 뜨고, 새 서버는 옛 포트를 받지 못한다.
 */
export function findServerPids(port: number, legacyPorts: number[]): number[] {
  const pids = new Set(findProcessesByPort(port));
  for (const lp of legacyPorts) {
    for (const pid of findProcessesByPort(lp)) if (isSpyglassServerProcess(pid)) pids.add(pid);
  }
  return [...pids];
}

/**
 * 프로세스가 완전히 종료될 때까지 대기.
 *
 * @param pid 감시할 PID
 * @param timeoutMs deadline (기본 5초)
 * @param onProgress 선택. 1초마다 호출되어 남은 ms를 인자로 받음.
 *                   호출자는 stderr로 drain 진행도 표시 등에 사용.
 * @returns timeout 안에 종료되면 true, 아니면 false.
 *
 * 호출자: daemon.ts commandRestart — graceful shutdown 대기 + 진행도 표시.
 */
export async function waitForProcessExit(
  pid: number,
  timeoutMs: number = 5000,
  onProgress?: (remainingMs: number) => void,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  let nextProgressAt = Date.now() + 1000;  // 첫 진행도 표시는 1초 후
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    if (onProgress && Date.now() >= nextProgressAt) {
      onProgress(Math.max(0, deadline - Date.now()));
      nextProgressAt = Date.now() + 1000;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

/**
 * 포트 해제 대기 (OS 레벨 TIME_WAIT 등)
 */
export async function waitForPortRelease(port: number, timeoutMs: number = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPortAvailable(port)) {
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return false;
}
