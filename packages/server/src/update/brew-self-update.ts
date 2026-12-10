/**
 * update/brew-self-update.ts — brew 채널 [지금 업데이트] 실행기: `brew upgrade spyglass` → `brew services restart spyglass`.
 *
 * 왜 서버 밖 프로세스인가: `brew services restart` 는 이 서버를 내린다. 서버 안에서 돌리면 자기가 내려가며 실행기도 죽는다.
 *   새 세션(detached, setsid)의 /bin/sh 로 띄워 launchd 가 서버 작업을 내릴 때 함께 죽지 않게 한다.
 * 진행 기록: 단계마다 `run/update.json`(run-state.ts) 을 덮어쓰고, brew 출력은 `run/update.log` 에 모은다.
 *   다시 뜬 서버는 이 기록과 실행 중 버전으로 끝남·실패를 판정한다(decide.ts). 실패 "자세히" 는 로그 끝 40줄.
 * 안전(update-flow-plan 7절):
 *   - 서버는 upgrade 가 끝나고 opt 링크가 목표 버전을 가리킨 뒤에만 내려간다. 실패하면 옛 버전이 계속 돈다.
 *   - HOMEBREW_NO_INSTALL_CLEANUP=1 — 옛 keg 를 남겨 되돌릴 수 있게.
 *   - 동시에 두 번: 요청 처리(동기) 안에서 실행 기록이 installing 이면 새로 띄우지 않는다(routes/version.ts).
 * brew 실행 환경은 데스크톱 brew-upgrade.js 와 같은 규칙(NONINTERACTIVE, PATH 보강, HOMEBREW_AUTO_UPDATE_SECS 로 tap 갱신).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homebrewPrefix } from './install-probe';
import { updateLogPath, updateRunPath, writeUpdateRun } from './run-state';

export const FORMULA_FULL_NAME = 'gmoon92/spyglass/spyglass';
/** upgrade 전 tap 을 새로 받게 하는 주기(초) — 기본 24시간이면 릴리스 뒤 하루 가까이 upgrade 가 아무것도 안 한다. */
export const TAP_AUTO_UPDATE_SECS = 300;

/**
 * 실행기 본문 — 인자: 기록 경로, 로그 경로, brew, 접두사, 목표 버전, 시작 버전, 시작 시각(ms), 설치 생략(1 이면 다시 시작만).
 * 기록 JSON 에는 버전·숫자·고정 단어만 넣는다(셸에서 문자열 이스케이프를 하지 않기 위해). 출력은 로그 파일로.
 */
export const EXECUTOR_SCRIPT = `
REC="$1"; LOG="$2"; BREW="$3"; PREFIX="$4"; TARGET="$5"; FROM="$6"; STARTED="$7"; SKIP_INSTALL="$8"
rec() {
  now=$(( $(date +%s) * 1000 ))
  if [ -n "\${2:-}" ]; then f=',"failure":{"reason":"'"$2"'","log":[]}'; else f=''; fi
  printf '{"target":"%s","from":"%s","channel":"brew","phase":"%s","startedAt":%s,"updatedAt":%s%s}\\n' \\
    "$TARGET" "$FROM" "$1" "$STARTED" "$now" "$f" > "$REC.tmp" && mv "$REC.tmp" "$REC"
}
if [ "$SKIP_INSTALL" != "1" ]; then
  rec install
  echo "$ $BREW upgrade ${FORMULA_FULL_NAME}" >> "$LOG"
  if ! "$BREW" upgrade ${FORMULA_FULL_NAME} >> "$LOG" 2>&1; then rec failed brew-failed; exit 1; fi
  v=$(basename "$(readlink "$PREFIX/opt/spyglass")"); v=\${v%%_*}
  if [ "$v" != "$TARGET" ]; then
    echo "brew installed $v, expected $TARGET (the tap may not know $TARGET yet)" >> "$LOG"
    rec failed brew-failed; exit 1
  fi
fi
rec restart
echo "$ $BREW services restart spyglass" >> "$LOG"
if ! "$BREW" services restart spyglass >> "$LOG" 2>&1; then rec failed other; exit 1; fi
`;

/** brew 실행 파일 — 접두사의 bin/brew, 없으면 Apple Silicon → Intel 순서. */
export function findBrew(prefix: string | null = homebrewPrefix()): string | null {
  const candidates = [prefix ? join(prefix, 'bin', 'brew') : '', '/opt/homebrew/bin/brew', '/usr/local/bin/brew'];
  return candidates.find((p) => p && existsSync(p)) ?? null;
}

/** brew 에 줄 환경 — 대화형 질문·색 없이, 옛 keg 를 남기고, tap 을 새로 받게. */
export function brewEnv(brew: string, base: Record<string, string | undefined> = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined) env[k] = v;
  return {
    ...env,
    NONINTERACTIVE: '1',
    HOMEBREW_NO_ENV_HINTS: '1',
    HOMEBREW_NO_COLOR: '1',
    HOMEBREW_NO_INSTALL_CLEANUP: '1',
    HOMEBREW_AUTO_UPDATE_SECS: String(TAP_AUTO_UPDATE_SECS),
    PATH: `${brew.replace(/\/[^/]+$/, '')}:/usr/bin:/bin:/usr/sbin:/sbin:${base.PATH ?? ''}`,
  };
}

export interface BrewSelfUpdateOptions {
  /** 올릴 버전(v 없음). 다시 시작만이면 이미 설치된 keg 버전. */
  target: string;
  /** 지금 실행 중 버전(v 없음). */
  from: string;
  /** true 면 upgrade 없이 다시 시작만(M3 — 이미 설치됨). */
  restartOnly: boolean;
  now?: number;
  /** 테스트용 — 기본은 실제 brew·접두사·기록 경로·detached spawn. */
  brew?: string | null;
  prefix?: string | null;
  recordPath?: string;
  logPath?: string;
  spawn?: (argv: string[], env: Record<string, string>) => void;
}

export type BrewStartResult = { ok: true } | { ok: false; reason: 'brew-not-found' | 'spawn-failed'; detail: string };

/** 실행기를 띄운다. 띄우기 전에 기록을 먼저 써 두어 바로 다음 GET 이 installing 을 본다. */
export function startBrewSelfUpdate(o: BrewSelfUpdateOptions): BrewStartResult {
  const prefix = o.prefix === undefined ? homebrewPrefix() : o.prefix;
  const brew = o.brew === undefined ? findBrew(prefix) : o.brew;
  const recordPath = o.recordPath ?? updateRunPath();
  const logPath = o.logPath ?? updateLogPath();
  const now = o.now ?? Date.now();
  const rec = { target: o.target, from: o.from, channel: 'brew' as const, startedAt: now, updatedAt: now };
  if (!brew || !prefix) {
    writeUpdateRun({ ...rec, phase: 'failed', failure: { reason: 'brew-failed', log: ['brew: command not found'] } }, recordPath);
    return { ok: false, reason: 'brew-not-found', detail: 'brew: command not found' };
  }
  writeUpdateRun({ ...rec, phase: o.restartOnly ? 'restart' : 'install' }, recordPath);
  const argv = ['/bin/sh', '-c', EXECUTOR_SCRIPT, 'spyglass-update',
    recordPath, logPath, brew, prefix, o.target, o.from, String(now), o.restartOnly ? '1' : '0'];
  try {
    (o.spawn ?? spawnDetached)(argv, brewEnv(brew));
    return { ok: true };
  } catch (err) {
    const detail = (err as Error).message;
    writeUpdateRun({ ...rec, phase: 'failed', failure: { reason: 'other', log: [detail] } }, recordPath);
    return { ok: false, reason: 'spawn-failed', detail };
  }
}

/** 새 세션으로 띄워 서버(launchd 작업)가 내려가도 살아남게 한다. 서버는 기다리지 않는다. */
function spawnDetached(argv: string[], env: Record<string, string>): void {
  const child = Bun.spawn(argv, { env, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', detached: true });
  child.unref();
}
