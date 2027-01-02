/**
 * release-scripts.test.ts — 릴리스 스크립트(scripts/release-local.sh·update-tap.sh·bump-version.sh)를 끝까지 돌리는 테스트.
 *
 * 왜 여기 있나: CI(test.yml)는 packages/{storage,server,storage-graph} 만 돌린다. 루트 스크립트 테스트도 server 에 둔다
 *   (선례: i18n-extract-gate.test.ts).
 *
 * 무엇을 고정하나 (4.16.1 draft-first 변경을 손으로 확인했던 것):
 *   - release-local.sh: 릴리스를 draft 로 만들고 → 업로드 → tap 커밋·푸시 → 그 뒤에만 공개한다.
 *     --tap 이 없으면 공개하지 않고 공개 명령을 알려 준다. 이미 있는 릴리스는 다시 만들지 않는다. 공개 실패는 0 이 아닌 값.
 *     사전 확인(tap 이 이미 그 버전·CI run 진행 중·옵션 충돌·tap 경로 문제)에 걸리면 빌드·업로드 전에 멈춘다.
 *   - update-tap.sh: tap-template 에 version·sha256 만 채워 tap 에 쓴다. --check 는 템플릿과 값 말고 다른 곳이 다르면 1.
 *     sha256 이 이상하면 tap 에 쓰지 않는다.
 *   - build-dmg.sh: 디스크 이미지를 떼지 못한 실패만 두 번까지 다시 한다.
 *   - bump-version.sh: 루트·desktop package.json 의 첫 "version" 만 바꾼다. 형식이 틀리면 아무것도 바꾸지 않는다.
 *
 * 실제 GitHub·tap 은 건드리지 않는다:
 *   - 스크립트를 임시 저장소에 복사해 돌린다(스크립트는 자기 위치로 저장소 루트를 정한다).
 *   - PATH 맨 앞의 가짜 gh 가 GitHub 를 흉내 낸다 — 릴리스 존재·draft 를 파일로 남기고, 올린 파일을 보관했다가 download 로 돌려주고,
 *     tap 버전은 로컬 bare 저장소에서 읽는다. 처음 보는 gh 호출은 99 로 실패한다(실제 호출이 새어 나가지 않게).
 *   - tap 은 경로에 gmoon92/homebrew-spyglass 가 들어간 로컬 bare 저장소다(release-local.sh 의 origin 확인 통과용).
 *   - 빌드(build-release-assets.sh)·bun install 은 가짜로 바꾼다 — 빌드 자체는 이 테스트의 대상이 아니다.
 *   - pgrep 도 가짜다. release-local.sh 는 "이 Mac 에서 다른 릴리스 빌드가 도는가" 를 pgrep 으로 기계 전체에서 찾는데,
 *     이 테스트를 두 군데서 동시에 돌리면(check-all 둘, CI 와 로컬) 서로의 가짜 build-release-assets.sh 를 보고 멈췄다
 *     (2026-12-11 check-all 실측: "다른 릴리스 빌드가 이 Mac 에서 돌고 있다" — 상대 테스트의 9.9.9 빌드).
 *     FAKE_PGREP_HIT 를 주면 걸린 것처럼 답한다(가드 자체는 아래 사전 확인 테스트가 지킨다).
 */

import { describe, it, expect, beforeEach, afterEach, setDefaultTimeout } from 'bun:test';
import { spawnSync } from 'child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { releaseNotesIn4 } from './release-notes-sample';

setDefaultTimeout(60_000); // git 을 여러 번 부른다 — 기계가 바쁘면 기본 5초를 넘긴다

const PROJECT_ROOT = resolve(__dirname, '../../../..');
const V = '9.9.9';
const TAG = `v${V}`;
const REPO = 'gmoon92/claude-spyglass';
const PUBLISH_CMD = `gh workflow run release.yml --repo ${REPO} -f tag=${TAG} -f publish_only=true`;

/** 가짜 빌드가 만드는 sha256 — update-tap.sh 가 이 값을 그대로 tap 에 채워야 한다. */
const SHA = {
  srvArm: 'a'.repeat(64),
  srvX64: 'b'.repeat(64),
  appArm: 'c'.repeat(64),
  appX64: 'd'.repeat(64),
};

const FAKE_GH = `#!/usr/bin/env bash
# 가짜 gh — 상태는 $FAKE_GH_STORE 의 파일(exists·draft·올린 파일), 호출은 $FAKE_GH_LOG 에 한 줄씩.
echo "gh $*" >> "$FAKE_GH_LOG"
case "$1 $2" in
  "run list") printf '%s' "\${FAKE_GH_ACTIVE_RUNS:-}" ;;
  "api repos/gmoon92/homebrew-spyglass/contents/Formula/spyglass.rb") git --git-dir="$FAKE_TAP_REMOTE" show main:Formula/spyglass.rb ;;
  "api repos/gmoon92/claude-spyglass/actions/workflows/test.yml/runs?"*) printf '7\\t1\\tcompleted\\t%s\\n' "\${FAKE_GH_TESTS:-success}" ;;
  "api repos/gmoon92/claude-spyglass/actions/runs/7/attempts/1/jobs?"*)
    sed -n '/^EXPECTED=(/,/^)/s/^  "\\(.*\\)"$/\\1/p' "$FAKE_GATE" | while IFS= read -r n; do printf '%s\\t%s\\n' "\${FAKE_GH_TESTS:-success}" "$n"; done ;;
  "release view")
    if [[ " $* " == *" --json assets "* ]]; then # 올라간 파일의 digest — FAKE_GH_STALE 로 이름이 맞는 파일은 옛 산출물이다
      cd "$FAKE_GH_STORE/assets" && for f in *.sha256; do
        [[ "$f" == \${FAKE_GH_STALE:--} ]] && echo "\${f%.sha256} sha256:0" || echo "\${f%.sha256} sha256:$(cut -d' ' -f1 "$f")"
      done; exit 0
    fi
    [[ -f "$FAKE_GH_STORE/exists" ]] ;;
  "release create")
    touch "$FAKE_GH_STORE/exists"
    for a in "$@"; do [[ "$a" == "--draft" ]] && touch "$FAKE_GH_STORE/draft"; done
    true ;;
  "release upload")
    [[ -f "$FAKE_GH_STORE/exists" ]] || exit 1
    for a in "\${@:3}"; do [[ -f "$a" ]] && cp "$a" "$FAKE_GH_STORE/assets/"; done ;;
  "release download")
    [[ -f "$FAKE_GH_STORE/exists" ]] || exit 1
    dir=""; prev=""; for a in "$@"; do [[ "$prev" == "--dir" ]] && dir="$a"; prev="$a"; done
    mkdir -p "$dir" && cp "$FAKE_GH_STORE"/assets/*.sha256 "$dir"/ ;;
  "release edit")
    [[ "\${FAKE_GH_EDIT_FAIL:-}" == "1" ]] && exit 1
    [[ " $* " == *" --draft=false "* ]] && rm -f "$FAKE_GH_STORE/draft"
    true ;;
  *) echo "fake gh: unexpected call: $*" >&2; exit 99 ;;
esac
`;

const FAKE_BUILD = `#!/usr/bin/env bash
# 가짜 build-release-assets.sh — 산출물 6개와 .sha256 을 만든다.
set -euo pipefail
V="$1"; D=dist/release-assets; mkdir -p "$D"
w() { echo "$1  $2" > "$D/$2.sha256"; echo x > "$D/$2"; }
w ${SHA.srvArm} "spyglass-$V-darwin-arm64.tar.gz"
w ${SHA.srvX64} "spyglass-$V-darwin-x64.tar.gz"
w ${SHA.appArm} "spyglass-app-$V-arm64.zip"
w ${SHA.appX64} "spyglass-app-$V-x64.zip"
w ${SHA.srvArm} "spyglass-app-$V-arm64.dmg"
w ${SHA.srvX64} "spyglass-app-$V-x64.dmg"
`;

interface Sandbox {
  dir: string;
  repo: string;
  tap: string;
  tapRemote: string;
  store: string;
  log: string;
  env: Record<string, string>;
}

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv() });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

/** 사용자 git 설정(서명·훅)에 흔들리지 않게 — 전역·시스템 설정을 읽지 않는다. */
function gitEnv(extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
    ...extra,
  };
}

function writeExec(path: string, body: string): void {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

function makeSandbox(): Sandbox {
  const dir = mkdtempSync(join(tmpdir(), 'spyglass-release-test-'));
  const repo = join(dir, 'repo');
  const bin = join(dir, 'bin');
  const store = join(dir, 'gh-store');
  const tapRemote = join(dir, 'remote', 'gmoon92', 'homebrew-spyglass.git');
  const tap = join(dir, 'tap');
  const log = join(dir, 'gh.log');
  mkdirSync(join(repo, 'scripts'), { recursive: true });
  mkdirSync(bin);
  mkdirSync(join(store, 'assets'), { recursive: true });
  mkdirSync(join(dir, 'tmp'));
  writeFileSync(log, '');

  // 가짜 도구
  writeExec(join(bin, 'gh'), FAKE_GH);
  writeExec(join(bin, 'bun'), '#!/bin/sh\nexit 0\n');
  // 가짜 pgrep — 기계의 다른 프로세스(동시에 도는 같은 테스트 포함)를 보지 않는다.
  writeExec(join(bin, 'pgrep'), '#!/bin/sh\nif [ -n "$FAKE_PGREP_HIT" ]; then echo "$FAKE_PGREP_HIT"; exit 0; fi\nexit 1\n');

  // 스크립트 저장소 — 실제 스크립트·템플릿 + 가짜 빌드, 태그 v9.9.9
  for (const s of ['release-local.sh', 'release-notes.sh', 'check-release-notes.mjs', 'update-tap.sh', 'bump-version.sh', 'release-gate.sh']) {
    cpSync(join(PROJECT_ROOT, 'scripts', s), join(repo, 'scripts', s));
  }
  cpSync(join(PROJECT_ROOT, 'tap-template'), join(repo, 'tap-template'), { recursive: true });
  writeExec(join(repo, 'scripts', 'build-release-assets.sh'), FAKE_BUILD);
  mkdirSync(join(repo, 'docs', 'releases'), { recursive: true });
  writeFileSync(join(repo, 'docs', 'releases', `${TAG}.md`), releaseNotesIn4(TAG));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  git(repo, 'tag', TAG);

  // tap — 템플릿 그대로(템플릿의 version) 를 main 에 올린 bare 저장소와 그 클론
  mkdirSync(join(dir, 'remote', 'gmoon92'), { recursive: true });
  git(dir, 'init', '-q', '--bare', '-b', 'main', tapRemote);
  git(dir, 'clone', '-q', tapRemote, tap);
  git(tap, 'checkout', '-q', '-b', 'main');
  cpSync(join(PROJECT_ROOT, 'tap-template', 'Formula'), join(tap, 'Formula'), { recursive: true });
  cpSync(join(PROJECT_ROOT, 'tap-template', 'Casks'), join(tap, 'Casks'), { recursive: true });
  git(tap, 'add', '-A');
  git(tap, 'commit', '-qm', 'tap init');
  git(tap, 'push', '-q', '-u', 'origin', 'main');

  const env = gitEnv({
    PATH: `${bin}:${process.env.PATH}`,
    TMPDIR: join(dir, 'tmp'),
    FAKE_GH_STORE: store,
    FAKE_GH_LOG: log,
    FAKE_TAP_REMOTE: tapRemote,
    FAKE_GATE: join(repo, 'scripts', 'release-gate.sh'),
  });
  return { dir, repo, tap, tapRemote, store, log, env };
}

function run(sb: Sandbox, script: string, args: string[], extraEnv: Record<string, string> = {}) {
  const r = spawnSync('bash', [join(sb.repo, 'scripts', script), ...args], {
    cwd: sb.repo,
    encoding: 'utf8',
    env: { ...sb.env, ...extraEnv },
    timeout: 60_000,
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/** 가짜 gh 호출 중 릴리스를 바꾸는 것만, 순서대로 — "create --draft" 처럼 앞 두 낱말 + 핵심 플래그. */
function releaseCalls(sb: Sandbox): string[] {
  return readFileSync(sb.log, 'utf8').split('\n').filter((l) => l.startsWith('gh release ')).map((l) => {
    const [, , verb] = l.split(' ');
    if (verb === 'create') return l.includes(' --draft') ? 'create --draft' : 'create';
    if (verb === 'edit') return l.includes('--draft=false') ? 'edit --draft=false' : 'edit';
    return verb;
  });
}

function remoteFormula(sb: Sandbox): string {
  return git(sb.dir, '--git-dir', sb.tapRemote, 'show', 'main:Formula/spyglass.rb');
}

function worktreeCount(sb: Sandbox): number {
  return git(sb.repo, 'worktree', 'list').split('\n').length;
}

describe('release-local.sh — draft 로 만들고 tap 뒤에 공개', () => {
  let sb: Sandbox;
  beforeEach(() => { sb = makeSandbox(); });
  afterEach(() => { rmSync(sb.dir, { recursive: true, force: true }); });

  it('--tap: draft 생성 → 업로드 → (tap 이 sha 를 내려받음) → 공개, tap 원격에 그 버전·sha256 이 올라간다', () => {
    const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap]);
    expect(r.status).toBe(0);
    expect(releaseCalls(sb)).toEqual(['view', 'create --draft', 'upload', 'download', 'view', 'edit --draft=false']);
    expect(existsSync(join(sb.store, 'draft'))).toBe(false); // 공개됨
    expect(readFileSync(sb.log, 'utf8')).toContain(' --latest');

    const formula = remoteFormula(sb);
    expect(formula).toContain(`  version "${V}"`);
    expect(formula).toContain(`sha256 "${SHA.srvArm}"`);
    expect(formula).toContain(`sha256 "${SHA.srvX64}"`);
    const cask = git(sb.dir, '--git-dir', sb.tapRemote, 'show', 'main:Casks/spyglass-app.rb');
    expect(cask).toContain(`"${SHA.appArm}"`);
    expect(cask).toContain(`"${SHA.appX64}"`);
    expect(git(sb.dir, '--git-dir', sb.tapRemote, 'log', '-1', '--format=%s', 'main')).toBe(`chore(tap): spyglass ${V} 로 갱신`);

    expect(worktreeCount(sb)).toBe(1); // 임시 워크트리 정리
  }, 60_000);

  it('공개는 tap 푸시 뒤에만 — tap 푸시가 실패하면 draft 로 남고 0 이 아닌 값', () => {
    // 원격이 받지 않게: tap 클론의 origin 을 없는 경로로(이름에 gmoon92/homebrew-spyglass 는 남겨 사전 확인은 통과)
    git(sb.tap, 'remote', 'set-url', '--push', 'origin', join(sb.dir, 'missing', 'gmoon92', 'homebrew-spyglass.git'));
    const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap]);
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('tap 단계 실패');
    expect(r.out).toContain(PUBLISH_CMD);
    expect(releaseCalls(sb)).not.toContain('edit --draft=false');
    expect(existsSync(join(sb.store, 'draft'))).toBe(true);
  }, 60_000);

  it('산출물이 .sha256 과 다르면(다시 올리다 끊긴 초안) tap 을 건드리지 않고 draft 로 남긴다', () => {
    const before = remoteFormula(sb);
    const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap], { FAKE_GH_STALE: '*-x64.dmg.sha256' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain(`spyglass-app-${V}-x64.dmg 이 없거나 .sha256 과 다르다`);
    expect(existsSync(join(sb.store, 'draft'))).toBe(true);
    expect(remoteFormula(sb)).toBe(before);
  }, 60_000);

  it('--tap 없음: draft 로 두고 공개 명령을 알려 준다', () => {
    const r = run(sb, 'release-local.sh', [V]);
    expect(r.status).toBe(0);
    expect(releaseCalls(sb)).toEqual(['view', 'create --draft', 'upload']);
    expect(existsSync(join(sb.store, 'draft'))).toBe(true);
    expect(r.out).toContain(PUBLISH_CMD);
  }, 60_000);

  it('시험이 통과하지 않았으면 tap 을 건드리지 않고 draft 로 남긴다', () => {
    const before = remoteFormula(sb);
    const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap], { FAKE_GH_TESTS: 'failure' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('unit (server): failure');
    expect(r.out).toContain(PUBLISH_CMD);
    expect(releaseCalls(sb)).toEqual(['view', 'create --draft', 'upload']);
    expect(existsSync(join(sb.store, 'draft'))).toBe(true);
    expect(remoteFormula(sb)).toBe(before);
  }, 60_000);

  it('이미 있는 릴리스는 다시 만들지 않고 올린 뒤 공개한다', () => {
    writeFileSync(join(sb.store, 'exists'), '');
    const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap]);
    expect(r.status).toBe(0);
    expect(releaseCalls(sb)).toEqual(['view', 'upload', 'download', 'view', 'edit --draft=false']);
  }, 60_000);

  it('공개 실패는 0 이 아닌 값 + 공개 명령만 다시 하라는 안내(tap 은 끝난 상태)', () => {
    const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap], { FAKE_GH_EDIT_FAIL: '1' });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('공개 실패');
    expect(remoteFormula(sb)).toContain(`  version "${V}"`);
    expect(worktreeCount(sb)).toBe(1);
  }, 60_000);

  describe('사전 확인 — 걸리면 빌드·업로드 전에 멈춘다', () => {
    it('tap 이 이미 그 버전이면 거부(다시 올리면 sha256 이 바뀌어 brew 설치가 깨진다)', () => {
      expect(run(sb, 'release-local.sh', [V, '--tap', sb.tap]).status).toBe(0);
      writeFileSync(sb.log, '');
      const again = run(sb, 'release-local.sh', [V, '--tap', sb.tap]);
      expect(again.status).toBe(1);
      expect(again.out).toContain(`tap 이 이미 ${V}`);
      expect(releaseCalls(sb)).toEqual([]);
    }, 60_000);

    it('이 Mac 에서 다른 릴리스 빌드가 돌고 있으면 거부(가짜 pgrep 이 걸렸다고 답함)', () => {
      const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap], { FAKE_PGREP_HIT: '4242 /usr/bin/env bash ./scripts/build-release-assets.sh 9.9.8' });
      expect(r.status).toBe(1);
      expect(r.out).toContain('다른 릴리스 빌드');
      expect(releaseCalls(sb)).toEqual([]);
    });

    it('CI 릴리스 run 이 진행 중이면 거부', () => {
      const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap], {
        FAKE_GH_ACTIVE_RUNS: '123\trelease\tin_progress\tv9.9.9\thttps://example.invalid/run/123',
      });
      expect(r.status).toBe(1);
      expect(r.out).toContain('CI 릴리스 run');
      expect(releaseCalls(sb)).toEqual([]);
    }, 60_000);

    it('--no-upload 와 --tap 은 함께 쓸 수 없다', () => {
      const r = run(sb, 'release-local.sh', [V, '--no-upload', '--tap', sb.tap]);
      expect(r.status).toBe(1);
      expect(readFileSync(sb.log, 'utf8')).toBe('');
    });

    it('tap 저장소에 커밋 안 된 변경이 있으면 거부', () => {
      writeFileSync(join(sb.tap, 'Formula', 'spyglass.rb'), '# dirty\n', { flag: 'a' });
      const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap]);
      expect(r.status).toBe(1);
      expect(r.out).toContain('커밋 안 된 변경');
      expect(readFileSync(sb.log, 'utf8')).toBe('');
    });

    it('origin 이 homebrew-spyglass 가 아닌 tap 경로는 거부', () => {
      git(sb.tap, 'remote', 'set-url', 'origin', join(sb.dir, 'remote', 'someone', 'other.git'));
      const r = run(sb, 'release-local.sh', [V, '--tap', sb.tap]);
      expect(r.status).toBe(1);
      expect(r.out).toContain('origin');
      expect(readFileSync(sb.log, 'utf8')).toBe('');
    });

    it('태그가 없으면 거부', () => {
      const r = run(sb, 'release-local.sh', ['9.9.8']);
      expect(r.status).not.toBe(0);
      expect(r.out).toContain('태그 v9.9.8');
      expect(releaseCalls(sb)).toEqual([]);
    });
  });
});

describe('update-tap.sh — tap-template 에 version·sha256 만 채운다', () => {
  let sb: Sandbox;
  let shaDir: string;
  beforeEach(() => {
    sb = makeSandbox();
    shaDir = join(sb.dir, 'sha');
    mkdirSync(shaDir);
    const w = (name: string, sha: string) => writeFileSync(join(shaDir, `${name}.sha256`), `${sha}  ${name}\n`);
    w(`spyglass-${V}-darwin-arm64.tar.gz`, SHA.srvArm);
    w(`spyglass-${V}-darwin-x64.tar.gz`, SHA.srvX64);
    w(`spyglass-app-${V}-arm64.zip`, SHA.appArm);
    w(`spyglass-app-${V}-x64.zip`, SHA.appX64);
  });
  afterEach(() => { rmSync(sb.dir, { recursive: true, force: true }); });

  it('채운 결과가 템플릿과 같은 모양이고(--check 통과) 값이 들어간다', () => {
    const r = run(sb, 'update-tap.sh', [V, sb.tap], { UPDATE_TAP_SHA_DIR: shaDir });
    expect(r.status).toBe(0);
    const f = readFileSync(join(sb.tap, 'Formula', 'spyglass.rb'), 'utf8');
    expect(f).toContain(`  version "${V}"`);
    expect(f).toContain(`sha256 "${SHA.srvArm}"`);
    expect(f).toContain(`sha256 "${SHA.srvX64}"`);
    const c = readFileSync(join(sb.tap, 'Casks', 'spyglass-app.rb'), 'utf8');
    expect(c).toContain(`  version "${V}"`);
    expect(c).not.toContain('REPLACE_WITH_');
    expect(run(sb, 'update-tap.sh', ['--check', sb.tap]).status).toBe(0);
    expect(readFileSync(sb.log, 'utf8')).toBe(''); // UPDATE_TAP_SHA_DIR 면 gh 를 부르지 않는다
  });

  it('--check: tap 을 직접 고쳐 템플릿과 version·sha256 말고 다른 곳이 다르면 1', () => {
    expect(run(sb, 'update-tap.sh', ['--check', sb.tap]).status).toBe(0);
    writeFileSync(join(sb.tap, 'Formula', 'spyglass.rb'), '# hand edit\n', { flag: 'a' });
    const r = run(sb, 'update-tap.sh', ['--check', sb.tap]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('tap-template 과 다르다');
  });

  it('tap 을 더 새 버전에서 옛 버전으로 되돌리지 않는다(정식은 같은 번호의 rc 보다 새 버전)', () => {
    const formula = join(sb.tap, 'Formula', 'spyglass.rb');
    const template = readFileSync(formula, 'utf8');
    const from = (version: string) => {
      writeFileSync(formula, template.replace(/^  version ".*"$/m, version && `  version "${version}"`));
      const r = run(sb, 'update-tap.sh', [V, sb.tap], { UPDATE_TAP_SHA_DIR: shaDir });
      return { ...r, updated: readFileSync(formula, 'utf8').includes(`  version "${V}"`) };
    };
    for (const older of ['9.9.8', `${V}-rc.1`, V]) expect([older, from(older).status]).toEqual([older, 0]);
    for (const refused of ['9.10.0-rc.1', '10.0.0', '']) expect([refused, from(refused).status]).toEqual([refused, 1]);
    const r = from('9.10.0');
    expect(r.out).toContain('더 새 버전(9.10.0)');
    expect(r.updated).toBe(false);
  });

  it('sha256 이 이상하면 tap 에 쓰지 않는다', () => {
    writeFileSync(join(shaDir, `spyglass-app-${V}-x64.zip.sha256`), 'not-a-sha  x\n');
    const before = readdirSync(join(sb.tap, 'Formula')).map((n) => readFileSync(join(sb.tap, 'Formula', n), 'utf8'));
    const r = run(sb, 'update-tap.sh', [V, sb.tap], { UPDATE_TAP_SHA_DIR: shaDir });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('sha256 이 이상하다');
    expect(readdirSync(join(sb.tap, 'Formula')).map((n) => readFileSync(join(sb.tap, 'Formula', n), 'utf8'))).toEqual(before);
  });
});

describe('bump-version.sh — 루트·desktop package.json 의 버전을 맞춘다', () => {
  let sb: Sandbox;
  const rootPkg = () => join(sb.repo, 'package.json');
  const deskPkg = () => join(sb.repo, 'packages', 'desktop', 'package.json');
  beforeEach(() => {
    sb = makeSandbox();
    mkdirSync(join(sb.repo, 'packages', 'desktop'), { recursive: true });
    // 첫 "version" 만 바꾸는지 — 의존성 안의 "version" 은 그대로여야 한다.
    writeFileSync(rootPkg(), '{\n  "name": "root",\n  "version": "1.0.0",\n  "x": { "version": "keep" }\n}\n');
    writeFileSync(deskPkg(), '{\n  "name": "desktop",\n  "version": "0.9.0"\n}\n');
  });
  afterEach(() => { rmSync(sb.dir, { recursive: true, force: true }); });

  it('두 파일의 첫 "version" 을 같은 값으로 바꾸고 나머지는 그대로', () => {
    const r = run(sb, 'bump-version.sh', ['4.17.0']);
    expect(r.status).toBe(0);
    expect(readFileSync(rootPkg(), 'utf8')).toBe('{\n  "name": "root",\n  "version": "4.17.0",\n  "x": { "version": "keep" }\n}\n');
    expect(JSON.parse(readFileSync(deskPkg(), 'utf8')).version).toBe('4.17.0');
  });

  it('X.Y.Z 가 아니면 아무것도 바꾸지 않는다', () => {
    const before = [readFileSync(rootPkg(), 'utf8'), readFileSync(deskPkg(), 'utf8')];
    for (const bad of ['4.17', 'v4.17.0', '4.17.0-rc1']) {
      expect(run(sb, 'bump-version.sh', [bad]).status).not.toBe(0);
    }
    expect([readFileSync(rootPkg(), 'utf8'), readFileSync(deskPkg(), 'utf8')]).toEqual(before);
  });
});

describe('build-dmg.sh — 디스크 이미지를 떼지 못하면 그 단계만 다시 한다', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'spyglass-dmg-test-'));
    for (const d of ['scripts', 'bin', 'packages/desktop', 'node_modules/.bin', 'dist/desktop']) mkdirSync(join(dir, d), { recursive: true });
    cpSync(join(PROJECT_ROOT, 'scripts/build-dmg.sh'), join(dir, 'scripts/build-dmg.sh'));
    writeExec(join(dir, 'bin/sleep'), '#!/bin/sh\n');
  });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  /** 처음 failures 번은 message 를 내고 실패하는 가짜 electron-builder 로 돌린다. */
  function build(failures: number, message: string): { status: number | null; calls: string[]; dmg: boolean } {
    const dmg = join(dir, `dist/desktop/spyglass-app-${V}-x64.dmg`);
    writeExec(join(dir, 'node_modules/.bin/electron-builder'), `#!/bin/sh
echo "$*" >> '${dir}/calls'
[ -e '${dmg}' ] && { echo 'leftover dmg'; exit 9; }
echo x > '${dmg}'
[ "$(wc -l < '${dir}/calls')" -gt ${failures} ] && exit 0
echo '${message}' >&2; exit 1
`);
    const r = spawnSync('bash', [join(dir, 'scripts/build-dmg.sh'), V, 'x64'], { encoding: 'utf8', env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` } });
    return { status: r.status, calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n'), dmg: existsSync(dmg) };
  }
  const BUSY = 'hdiutil: could not eject "disk2" - Resource busy';

  it('두 번 막혀도 세 번째에 되면 성공이다 — 이미 만든 앱으로 dmg 만 만든다', () => {
    const r = build(2, BUSY);
    expect({ status: r.status, times: r.calls.length, dmg: r.dmg }).toEqual({ status: 0, times: 3, dmg: true });
    expect(r.calls[0]).toContain('--mac dmg --x64 --prepackaged ../../dist/desktop/mac/Claude Spyglass.app');
  });

  it('계속 막히면 두 번만 다시 하고 실패한다', () => {
    const r = build(9, BUSY);
    expect({ failed: r.status !== 0, times: r.calls.length }).toEqual({ failed: true, times: 3 });
  });

  it('다른 실패는 다시 하지 않는다', () => {
    const r = build(1, 'No space left on device');
    expect({ failed: r.status !== 0, times: r.calls.length }).toEqual({ failed: true, times: 1 });
  });
});

describe('릴리스 워크플로 — 시험이 통과해야 tap 을 갱신하고 공개한다', () => {
  const workflow = (name: string) =>
    Bun.YAML.parse(readFileSync(join(PROJECT_ROOT, '.github/workflows', name), 'utf8')) as Record<string, any>;
  /** 조건식을 그대로 계산한다 — 여기 쓴 문법(==, &&, ||, !, 문자열)은 JS 와 뜻이 같다. */
  const evaluate = (expr: string, ctx: Record<string, unknown>) =>
    new Function(...Object.keys(ctx), `return (${expr.replace(/^\$\{\{|\}\}$/g, '')})`)(...Object.values(ctx));

  it('tap 잡은 시험이 success 이고 빌드가 success(또는 이어서 공개)일 때만 돈다', () => {
    const { jobs } = workflow('release.yml');
    expect(jobs.tests.steps.at(-1).run).toContain('scripts/release-gate.sh');
    expect(jobs.tests.if).toBeUndefined();
    expect(jobs.tap.needs).toEqual(['build', 'tests']);
    const runs = (tests: string, build: string, publish_only: boolean, cancelled = false) => evaluate(jobs.tap.if, {
      cancelled: () => cancelled, inputs: { publish_only }, needs: { tests: { result: tests }, build: { result: build } },
    });
    expect(runs('success', 'success', false)).toBe(true);
    expect(runs('success', 'skipped', true)).toBe(true);
    expect(runs('success', 'success', false, true)).toBe(false);
    expect(runs('success', 'skipped', false)).toBe(false);
    for (const result of ['failure', 'cancelled', 'skipped']) {
      expect(runs(result, 'success', false)).toBe(false);
      expect(runs(result, 'skipped', true)).toBe(false);
      if (result !== 'skipped') expect(runs('success', result, true)).toBe(false);
    }
  });

  /** 워크플로 단계의 셸을 GitHub 처럼(bash -eo pipefail) 그대로 돌린다. */
  const step = (name: string, job: string, title: string): string => {
    const found = workflow(name).jobs[job].steps.find((s: { name?: string }) => s.name === title);
    if (!found) throw new Error(`${name} ${job} 에 '${title}' 단계가 없다`);
    return found.run;
  };
  const shell = (script: string, cwd: string, env: Record<string, string>) => {
    const r = spawnSync('bash', ['-eo', 'pipefail', '-c', script], { cwd, encoding: 'utf8', env, timeout: 60_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  };

  it('정식 판은 Latest 로, 시험판은 시험판으로 나간다', () => {
    const sb = makeSandbox();
    try {
      const create = step('release.yml', 'create-release', 'Create release if absent');
      const at = (TAG: string) => {
        rmSync(join(sb.store, 'exists'), { force: true });
        writeFileSync(sb.log, '');
        expect(shell(create, sb.repo, { ...sb.env, TAG, GITHUB_REPOSITORY: REPO }).status).toBe(0);
        return readFileSync(sb.log, 'utf8').split('\n').find((l) => l.startsWith('gh release create'));
      };
      expect(at('v5.8.0')).toBe(`gh release create v5.8.0 --repo ${REPO} --title v5.8.0 --generate-notes --draft`);
      expect(at('v5.8.0-rc.1')).toContain('--prerelease');

      // 공개 단계 — 정식 판은 Latest 로 못 박고, 시험판에는 붙이지 않는다.
      const publish = step('release.yml', 'tap', 'Publish release (after tap)');
      const edited = (RELEASE_TAG: string) => {
        writeFileSync(sb.log, '');
        expect(shell(publish, sb.repo, { ...sb.env, RELEASE_TAG, GITHUB_REPOSITORY: REPO, RUNNER_TEMP: sb.dir }).status).toBe(0);
        return readFileSync(sb.log, 'utf8').trim();
      };
      expect(edited('v5.8.0')).toBe(`gh release edit v5.8.0 --repo ${REPO} --notes-file ${sb.dir}/release-notes.md --draft=false --latest`);
      expect(edited('v5.8.0-rc.1')).not.toContain('--latest');
    } finally {
      rmSync(sb.dir, { recursive: true, force: true });
    }
  });

  it('네 언어가 모자란 배포 노트면 태그를 만들지 않고, 갖추면 만든다', () => {
    const sb = makeSandbox();
    try {
      const tagStep = step('auto-release.yml', 'tag', 'Create tag from package.json version');
      const next = 'v9.9.10';
      const notes = join(sb.repo, 'docs', 'releases', `${next}.md`);
      git(sb.repo, 'remote', 'add', 'origin', sb.tapRemote);
      mkdirSync(join(sb.repo, 'packages', 'desktop'), { recursive: true });
      for (const f of ['package.json', 'packages/desktop/package.json']) writeFileSync(join(sb.repo, f), '{"version":"9.9.10"}');
      const run = () => shell(tagStep, sb.repo, { ...sb.env, GITHUB_SHA: 'HEAD', GITHUB_OUTPUT: join(sb.dir, 'out') });
      const made = () => git(sb.repo, 'tag', '--list', next);

      expect(run().status).not.toBe(0);
      writeFileSync(notes, releaseNotesIn4(next).replace('## 日本語', '## Japanese'));
      expect(run().status).not.toBe(0);
      expect(made()).toBe('');

      writeFileSync(notes, releaseNotesIn4(next));
      const ok = run();
      expect([ok.status, ok.out]).toEqual([0, expect.stringContaining(`${next} 생성`)]);
      expect(made()).toBe(next);
    } finally {
      rmSync(sb.dir, { recursive: true, force: true });
    }
  });

  it('태그와 릴리스를 지우거나 옮기는 명령이 릴리스 길 어디에도 없다', () => {
    const files = [
      ...readdirSync(join(PROJECT_ROOT, '.github/workflows')).map((n) => join('.github/workflows', n)),
      ...readdirSync(join(PROJECT_ROOT, 'scripts')).filter((n) => n.endsWith('.sh') && n !== 'test-release-automation.sh').map((n) => join('scripts', n)),
    ];
    const risky = /git\b[^|&;]*\btag\s+(-\w*[dfm]|--delete|--force)|git\b[^|&;]*\bpush\b[^|&;]*(\s-\w*[fd]\b|--force|--delete|--tags|--mirror|\s:|\s\+)|gh release delete|git\/refs/;
    const hits = files.flatMap((f) => readFileSync(join(PROJECT_ROOT, f), 'utf8').split('\n')
      .filter((l) => !/^\s*#/.test(l) && risky.test(l)).map((l) => `${f}: ${l.trim()}`));
    expect(hits).toEqual([]);
    // 검사식이 정말 잡는지
    for (const bad of ['git tag -f v1.0.0', 'git -C x tag -d v1.0.0', 'git push -f origin v1.0.0', 'git push origin :refs/tags/v1.0.0', 'git push origin --delete v1.0.0', 'gh release delete v1.0.0']) {
      expect([bad, risky.test(bad)]).toEqual([bad, true]);
    }
  });

  it('main 의 다음 push 는 앞 커밋의 시험을 취소하지 않고, PR 의 새 push 는 앞 실행을 취소한다', () => {
    const { concurrency } = workflow('test.yml');
    const expr = concurrency.group.match(/\$\{\{([^}]*event_name[^}]*)\}\}/)[1];
    const group = (event_name: string, ref: string, sha: string) => evaluate(expr, { github: { event_name, ref, sha } });
    expect(concurrency['cancel-in-progress']).toBe(true);
    expect(group('push', 'refs/heads/main', 'a')).not.toBe(group('push', 'refs/heads/main', 'b'));
    expect(group('pull_request', 'refs/pull/1/merge', 'a')).toBe(group('pull_request', 'refs/pull/1/merge', 'b'));
    expect(group('pull_request', 'refs/pull/1/merge', 'a')).not.toBe(group('pull_request', 'refs/pull/2/merge', 'a'));
  });

  it('release.yml 을 부르는 워크플로는 시험 기록을 읽을 권한을 준다', () => {
    for (const name of ['auto-release.yml', 'release-fallback.yml']) {
      const w = workflow(name);
      const callers = Object.values<any>(w.jobs).filter((j) => j.uses === './.github/workflows/release.yml');
      expect(callers).toHaveLength(1);
      expect((callers[0].permissions ?? w.permissions).actions).toBe('read');
    }
  });
});
