/**
 * server-child.js — 앱이 띄운 spyglass 서버 자식 프로세스 다루기(electron 미의존 — 테스트에서 바로 부른다).
 *
 * 왜:
 *   예전에는 서버를 `start` 로 띄웠다. `start` 는 `serve` 를 detached 로 다시 띄우고 자신은 곧바로 끝나므로
 *   (packages/server/src/runtime/daemon.ts commandStart), 앱이 쥔 자식은 0.1초 만에 사라졌다.
 *   그래서 (1) 앱을 종료해도 서버가 남았고(종료 확인 창은 "세션이 끊깁니다" 라고 하는데 끊기지 않음),
 *   (2) 포트가 막혀 서버가 바로 실패해도 앱은 그 사실을 모른 채 30초를 기다렸다.
 *   이제 `serve` 를 자식으로 직접 띄운다 — 자식이 곧 서버라 종료 때 끌 수 있고, 준비 전에 끝나면 바로 안다.
 *
 * 책임:
 *   - SERVER_COMMAND: 서버 실행 명령(serve).
 *   - createOutputTail: 자식 출력의 끝 몇 줄을 모은다 — 시작 실패 창의 '오류 내용'에 넣는다("Is port … in use?").
 *   - waitUntilReady: 준비(probe true)를 기다리되, 그 전에 자식이 끝나면 곧바로 실패.
 *   - stopChild: SIGTERM → 유예 뒤 SIGKILL, 끝날 때까지 기다린다.
 *
 * 호출 흐름: server-process.ensureServer → spawn(SERVER_COMMAND) → createOutputTail · waitUntilReady
 *            server-process.shutdownServer → stopChild
 */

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
