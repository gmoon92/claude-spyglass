/**
 * server-child.js — 앱이 띄우는 spyglass 서버 프로세스 다루기(electron 미의존 — 테스트에서 바로 부른다).
 *
 * 왜:
 *   앱은 보기 전용이다 — 서버는 앱과 독립해 돌고, 앱이 서버를 띄웠더라도 앱 종료(⌘Q·메뉴 막대 종료·터미널 Ctrl+C)에
 *   같이 꺼지지 않는다. 프록시(ANTHROPIC_BASE_URL)를 쓰는 Claude 세션이 이 서버를 계속 거치기 때문이다.
 *   그래서 서버를 앱과 다른 프로세스 그룹(detached)으로 띄우고, 출력은 앱 파이프가 아니라 파일로 보낸다
 *   (파이프면 앱이 끝난 뒤 서버의 다음 출력이 끊긴 파이프에 쓰다 실패한다).
 *   `start`(데몬화 후 곧바로 끝남, packages/server/src/runtime/daemon.ts commandStart)가 아니라 `serve` 를 직접 띄운다 —
 *   앱이 켜져 있는 동안은 자식을 쥐고 있어 포트가 막혀 바로 끝나면 30초를 기다리지 않고 알고, 앱 모르게 끝나면 메뉴 막대에 알린다.
 *
 * 책임:
 *   - SERVER_COMMAND: 서버 실행 명령(serve).
 *   - spawnDetachedServer: 서버를 앱과 떨어진 프로세스로 띄우고 출력을 파일 하나(띄울 때마다 비움)로 보낸다.
 *   - createOutputTail · fileOutputTail: 출력 끝 몇 줄 — 시작 실패 창의 '오류 내용'에 넣는다("Is port … in use?").
 *   - waitUntilReady: 준비(probe true)를 기다리되, 그 전에 자식이 끝나면 곧바로 실패.
 *   - stopChild: SIGTERM → 유예 뒤 SIGKILL, 끝날 때까지 기다린다(준비 시간 초과로 실패한 서버를 남기지 않을 때만).
 *
 * 호출 흐름: server-process.ensureServer → spawnDetachedServer(SERVER_COMMAND) → waitUntilReady → [실패] stopChild
 */

import { spawn } from 'node:child_process';
import { closeSync, fstatSync, mkdirSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

/** 서버를 포그라운드로 띄우는 명령 — `start`(데몬화 후 종료)가 아니다. */
export const SERVER_COMMAND = 'serve';

/** 실패 창에 넣을 출력 끝 줄 수. */
export const OUTPUT_TAIL_LINES = 20;

/**
 * 출력 끝 maxLines 줄을 모은다. 들어오는 대로 버리므로 오래 돌아도 커지지 않는다.
 * @param {number} [maxLines]
 * @returns {{ push: (chunk: Buffer | string) => void, text: () => string, errorLine: () => string | null }}
 *   errorLine: 모은 줄 중 마지막 오류 줄(`error: …`·`Error: …`) — 실패 원인을 오류 첫머리에 올린다.
 *     Bun 은 오류 앞에 소스 코드 인용을 길게 찍어, 출력 끝만 보이면 원인 줄이 창 아래로 밀린다.
 */
export function createOutputTail(maxLines = OUTPUT_TAIL_LINES) {
  let lines = [];
  let partial = '';
  return {
    push(chunk) {
      const parts = (partial + String(chunk)).split(/\r?\n/);
      partial = parts.pop() ?? '';
      lines.push(...parts);
      if (lines.length > maxLines) lines = lines.slice(-maxLines);
    },
    text() {
      return [...lines, ...(partial ? [partial] : [])].slice(-maxLines).join('\n').trimEnd();
    },
    errorLine() {
      const all = [...lines, ...(partial ? [partial] : [])];
      for (let i = all.length - 1; i >= 0; i--) {
        if (/^\s*(error|\w*Error):\s/.test(all[i])) return all[i].trim();
      }
      return null;
    },
  };
}

/**
 * 서버가 준비될 때까지 기다린다. 준비 전에 자식이 끝나면 기다리지 않고 바로 실패한다.
 * @param {{
 *   probe: () => Promise<boolean>,
 *   child: import('node:child_process').ChildProcess,
 *   tail?: { text: () => string },
 *   timeoutMs: number,
 *   intervalMs: number,
 *   label: string,
 * }} opts label 은 오류 문구의 서버 주소(예: 127.0.0.1:45277)
 * @returns {Promise<void>}
 */
export async function waitUntilReady({ probe, child, tail, timeoutMs, intervalMs, label }) {
  let exited = null;
  const onExit = (code, signal) => { exited = { code, signal }; };
  // 실행 파일을 못 찾으면(ENOENT) 'exit' 없이 'error' 만 올 수 있다 — 끝난 것으로 본다.
  const onError = (err) => { exited ??= { error: err }; };
  if (child.exitCode !== null || child.signalCode !== null) exited = { code: child.exitCode, signal: child.signalCode };
  child.once('exit', onExit);
  child.once('error', onError);
  const withTail = (msg) => {
    const out = tail?.text() ?? '';
    const cause = tail?.errorLine?.() ?? null;
    return `${msg}${cause ? `\n${cause}` : ''}${out ? `\n\n--- server output (last lines) ---\n${out}` : ''}`;
  };
  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (exited) {
        if (exited.error) throw new Error(withTail(`spyglass server could not be started: ${exited.error.message}`));
        const how = exited.signal ? `signal ${exited.signal}` : `code ${exited.code}`;
        throw new Error(withTail(`spyglass server exited (${how}) before it was ready on ${label}`));
      }
      if (await probe()) return;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    throw new Error(withTail(`spyglass server did not become ready on ${label} within ${timeoutMs}ms`));
  } finally {
    child.off('exit', onExit);
    child.off('error', onError);
  }
}

/**
 * 자식을 끈다 — SIGTERM(서버의 graceful 종료) 뒤 graceMs 안에 안 끝나면 SIGKILL. 끝날 때까지 기다린다.
 * @param {import('node:child_process').ChildProcess} child
 * @param {number} graceMs
 * @returns {Promise<void>}
 */
export function stopChild(child, graceMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const killTimer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* 이미 종료 */ }
    }, graceMs);
    child.once('exit', () => {
      clearTimeout(killTimer);
      resolve();
    });
    try { child.kill('SIGTERM'); } catch { clearTimeout(killTimer); resolve(); }
  });
}

/** 실패 창용으로 출력 파일 끝에서 읽는 최대 바이트 — 오래 돈 서버의 큰 파일을 통째로 읽지 않는다. */
const OUTPUT_READ_BYTES = 64 * 1024;

/**
 * 출력 파일의 끝 maxLines 줄 — createOutputTail 과 같은 모양(text·errorLine). 부를 때마다 파일을 다시 읽는다.
 * @param {string} file
 * @param {number} [maxLines]
 */
export function fileOutputTail(file, maxLines = OUTPUT_TAIL_LINES) {
  const read = () => {
    const tail = createOutputTail(maxLines);
    let fd;
    try {
      fd = openSync(file, 'r');
      const size = fstatSync(fd).size;
      const len = Math.min(size, OUTPUT_READ_BYTES);
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, size - len);
      tail.push(buf.toString('utf8'));
    } catch {
      // 파일이 없거나 못 읽으면 빈 출력
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    return tail;
  };
  return { text: () => read().text(), errorLine: () => read().errorLine() };
}

/**
 * 서버를 앱과 떨어진 프로세스로 띄운다.
 *   - detached: 자기 프로세스 그룹 — 앱(또는 앱을 띄운 터미널) 그룹에 가는 신호를 받지 않는다.
 *   - 출력은 outputFile 하나로(띄울 때마다 비운다 — 쌓이지 않는다). 앱 파이프에 묶지 않는다.
 *   - cwd 는 출력 파일의 폴더(~/.spyglass/run) — 앱을 켠 터미널의 폴더를 물려받지 않는다.
 *   - unref: 앱의 이벤트 루프가 서버를 기다리지 않는다. 앱이 켜져 있는 동안 'exit' 이벤트는 그대로 받는다.
 * @param {{ cmd: string, args: string[], env: Record<string, string>, outputFile: string }} launch
 * @returns {{ child: import('node:child_process').ChildProcess, tail: ReturnType<typeof fileOutputTail> }}
 */
export function spawnDetachedServer({ cmd, args, env, outputFile }) {
  const cwd = path.dirname(outputFile);
  mkdirSync(cwd, { recursive: true });
  const fd = openSync(outputFile, 'w');
  try {
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', fd, fd], detached: true });
    child.unref();
    return { child, tail: fileOutputTail(outputFile) };
  } finally {
    closeSync(fd); // 자식은 자기 사본을 가진다
  }
}
