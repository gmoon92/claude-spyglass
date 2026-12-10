/**
 * brew-self-update.test.ts — brew 실행기를 가짜 brew 로 실제 실행해 단계 기록·안전 규칙을 확인한다.
 *
 * 가짜 brew: `upgrade` 는 FAKE_KEG 버전으로 opt/spyglass 링크를 바꾸고(FAKE_UPGRADE_FAIL=1 이면 실패),
 *   `services restart` 는 호출만 기록한다. 실제 brew·서비스는 건드리지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brewEnv, startBrewSelfUpdate } from '../brew-self-update';
import { readUpdateRun } from '../run-state';

let dir = '';
let prefix = '';
let brew = '';
let rec = '';
let log = '';
let calls = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'brew-self-update-'));
  prefix = join(dir, 'prefix');
  mkdirSync(join(prefix, 'bin'), { recursive: true });
  mkdirSync(join(prefix, 'opt'));
  mkdirSync(join(prefix, 'Cellar/spyglass/4.16.1'), { recursive: true });
  symlinkSync('../Cellar/spyglass/4.16.1', join(prefix, 'opt/spyglass'));
  brew = join(prefix, 'bin/brew');
  calls = join(dir, 'calls.log');
  writeFileSync(brew, `#!/bin/sh
echo "$*|NOCLEAN=$HOMEBREW_NO_INSTALL_CLEANUP|NI=$NONINTERACTIVE|AUS=$HOMEBREW_AUTO_UPDATE_SECS" >> "${calls}"
if [ "$1" = upgrade ]; then
  [ "$FAKE_UPGRADE_FAIL" = 1 ] && { echo "Error: permission denied @ dir_s_mkdir"; exit 1; }
  mkdir -p "${prefix}/Cellar/spyglass/$FAKE_KEG"
  ln -sfn "../Cellar/spyglass/$FAKE_KEG" "${prefix}/opt/spyglass"
  echo "==> Upgrading spyglass $FAKE_KEG"
fi
exit 0
`);
  chmodSync(brew, 0o755);
  rec = join(dir, 'run/update.json');
  log = join(dir, 'run/update.log');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** 실행기를 띄우고 끝날 때까지 기다린다(테스트는 detached 대신 기다리는 spawn). */
async function runExecutor(opts: { target: string; restartOnly?: boolean; env?: Record<string, string> }) {
  let proc: ReturnType<typeof Bun.spawn> | null = null;
  const r = startBrewSelfUpdate({
    target: opts.target, from: '4.16.1', restartOnly: opts.restartOnly ?? false,
    brew, prefix, recordPath: rec, logPath: log, now: 1_000,
    spawn: (argv, env) => { proc = Bun.spawn(argv, { env: { ...env, ...opts.env }, stdout: 'ignore', stderr: 'ignore' }); },
  });
  if (proc) await (proc as ReturnType<typeof Bun.spawn>).exited;
  return r;
}
const brewCalls = () => (existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []);

describe('brew 실행기', () => {
  it('upgrade → 목표 버전 확인 → services restart, 기록은 restart 단계로 끝난다(완료 판정은 다시 뜬 서버가)', async () => {
    expect((await runExecutor({ target: '4.16.2', env: { FAKE_KEG: '4.16.2' } })).ok).toBe(true);
    expect(brewCalls().map((l) => l.split('|')[0])).toEqual(['upgrade gmoon92/spyglass/spyglass', 'services restart spyglass']);
    expect(brewCalls()[0]).toContain('NOCLEAN=1|NI=1|AUS=300');
    expect(readUpdateRun(rec)).toMatchObject({ target: '4.16.2', from: '4.16.1', channel: 'brew', phase: 'restart', startedAt: 1_000 });
  });

  it('upgrade 가 실패하면 다시 시작하지 않는다 — 옛 버전이 계속 돌고 기록은 brew-failed, 출력은 로그에', async () => {
    await runExecutor({ target: '4.16.2', env: { FAKE_KEG: '4.16.2', FAKE_UPGRADE_FAIL: '1' } });
    expect(brewCalls().map((l) => l.split('|')[0])).toEqual(['upgrade gmoon92/spyglass/spyglass']);
    expect(readUpdateRun(rec)).toMatchObject({ phase: 'failed', failure: { reason: 'brew-failed' } });
    expect(readFileSync(log, 'utf8')).toContain('permission denied');
  });

  it('upgrade 가 성공해도 목표 버전이 깔리지 않았으면(tap 미반영) 다시 시작하지 않는다', async () => {
    await runExecutor({ target: '4.16.2', env: { FAKE_KEG: '4.16.1' } });
    expect(brewCalls().map((l) => l.split('|')[0])).toEqual(['upgrade gmoon92/spyglass/spyglass']);
    expect(readUpdateRun(rec)).toMatchObject({ phase: 'failed', failure: { reason: 'brew-failed' } });
    expect(readFileSync(log, 'utf8')).toContain('expected 4.16.2');
  });

  it('revision(_1) 이 붙은 keg 도 같은 버전으로 본다', async () => {
    await runExecutor({ target: '4.16.2', env: { FAKE_KEG: '4.16.2_1' } });
    expect(readUpdateRun(rec)?.phase).toBe('restart');
  });

  it('이미 설치됨(M3)이면 upgrade 없이 다시 시작만', async () => {
    await runExecutor({ target: '4.16.1', restartOnly: true });
    expect(brewCalls().map((l) => l.split('|')[0])).toEqual(['services restart spyglass']);
    expect(readUpdateRun(rec)?.phase).toBe('restart');
  });

  it('띄우기 전에 기록을 먼저 쓴다 — 바로 다음 GET 이 installing 을 본다', () => {
    let seen: unknown = null;
    startBrewSelfUpdate({ target: '4.16.2', from: '4.16.1', restartOnly: false, brew, prefix, recordPath: rec, logPath: log, now: 5,
      spawn: () => { seen = readUpdateRun(rec); } });
    expect(seen).toMatchObject({ phase: 'install', target: '4.16.2' });
  });

  it('brew 가 없으면 띄우지 않고 실패 기록', () => {
    const r = startBrewSelfUpdate({ target: '4.16.2', from: '4.16.1', restartOnly: false, brew: null, prefix, recordPath: rec, logPath: log,
      spawn: () => { throw new Error('should not spawn'); } });
    expect(r).toMatchObject({ ok: false, reason: 'brew-not-found' });
    expect(readUpdateRun(rec)).toMatchObject({ phase: 'failed', failure: { reason: 'brew-failed' } });
  });

  it('brew 환경: PATH 앞에 brew 폴더, 사용자 값은 유지', () => {
    const env = brewEnv('/opt/homebrew/bin/brew', { PATH: '/x', HOME: '/h' });
    expect(env.PATH.startsWith('/opt/homebrew/bin:/usr/bin:')).toBe(true);
    expect(env.PATH.endsWith(':/x')).toBe(true);
    expect(env.HOME).toBe('/h');
  });
});
