/**
 * 훅 경로 — brew·DMG 판이 동봉한 훅 파일(SPYGLASS_HOOKS_ROOT)로 설치·진단하는지.
 *
 * 배경: 설치(claude-hooks)와 진단(hook-detect)이 process.cwd() 기준 저장소 경로만 봤다. brew·DMG 판은
 *   서버가 저장소 밖에서 뜨므로 프로필을 못 읽고, settings.json 의 SPYGLASS_DIR 도 엉뚱한 곳을 가리켰다.
 *   패키징(78c8380)이 <ROOT>/spyglass-collect.sh·settings.hooks.full.json 을 동봉하고 SPYGLASS_HOOKS_ROOT 를 주입한다.
 *
 * 계약: SPYGLASS_DIR = dirname(SPYGLASS_HOOKS_ROOT) — 프로필 명령 `bash $SPYGLASS_DIR/hooks/spyglass-collect.sh` 가
 *   그대로 동봉 스크립트를 가리킨다. 파일이 없으면 설치는 쓰기 전에 실패하고 진단이 "찾을 수 없음" 을 알린다.
 *
 * HOME 을 임시 폴더로 바꿔 운영 ~/.claude/settings.json 에 쓰지 않는다 — 설치 테스트는 쓰기 *전에* 대상 경로가
 * 임시 HOME 아래인지 먼저 확인한다(아니면 설치하지 않고 실패).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { applyHookProfile, getProfilePath, getSettingsPath, resolveHookPaths } from '../claude-hooks';
import { detectHookStatus } from '../hook-detect';
import { sourceRoot } from '../../runtime/install-layout';

// git 판 소스 위치는 cwd 가 아니라 서버 코드 위치(install-layout.sourceRoot) — 저장소 밖에서 띄워도 같다(B6).
const REPO_ROOT = sourceRoot();
const REPO_PROFILE = join(REPO_ROOT, 'docs', 'examples', 'settings.hooks.full.json');
const REPO_SCRIPT = join(REPO_ROOT, 'hooks', 'spyglass-collect.sh');

const saved = { home: process.env.HOME, root: process.env.SPYGLASS_HOOKS_ROOT };
let tmp = '';
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'spyglass-hook-paths-'));
  process.env.HOME = join(tmp, 'home');
  mkdirSync(process.env.HOME, { recursive: true });
});
afterEach(async () => {
  process.env.HOME = saved.home;
  if (saved.root === undefined) delete process.env.SPYGLASS_HOOKS_ROOT;
  else process.env.SPYGLASS_HOOKS_ROOT = saved.root;
  await rm(tmp, { recursive: true, force: true });
});

/** 설치 대상이 임시 HOME 아래인지 — 아니면 운영 파일을 덮을 수 있으므로 설치 전에 멈춘다. */
function assertIsolated(): void {
  expect(getSettingsPath()).toBe(join(tmp, 'home', '.claude', 'settings.json'));
}

/** 배포판처럼 <tmp>/app/hooks 에 두 파일을 동봉한다. */
function bundle(withFiles = true): string {
  const root = join(tmp, 'app', 'hooks');
  mkdirSync(root, { recursive: true });
  if (withFiles) {
    copyFileSync(REPO_SCRIPT, join(root, 'spyglass-collect.sh'));
    copyFileSync(REPO_PROFILE, join(root, 'settings.hooks.full.json'));
  }
  return root;
}

describe('resolveHookPaths', () => {
  it('주입이 없으면(git 판) 저장소 루트 기준', () => {
    delete process.env.SPYGLASS_HOOKS_ROOT;
    const p = resolveHookPaths();
    expect(p).toMatchObject({ source: 'repo', spyglassDir: REPO_ROOT, script: REPO_SCRIPT, profile: REPO_PROFILE, missing: [] });
    expect(getProfilePath('full')).toBe(REPO_PROFILE);
  });

  it('git 판을 저장소 밖에서 띄워도(cwd 가 다른 폴더) 저장소의 훅 파일을 가리킨다', () => {
    delete process.env.SPYGLASS_HOOKS_ROOT;
    const cwd = process.cwd();
    process.chdir(tmp);
    try {
      expect(resolveHookPaths()).toMatchObject({ source: 'repo', spyglassDir: REPO_ROOT, script: REPO_SCRIPT, missing: [] });
    } finally {
      process.chdir(cwd);
    }
  });

  it('SPYGLASS_HOOKS_ROOT 가 있으면 동봉 경로, SPYGLASS_DIR 은 그 상위', () => {
    const root = bundle();
    process.env.SPYGLASS_HOOKS_ROOT = root;
    const p = resolveHookPaths();
    expect(p).toMatchObject({
      source: 'bundled',
      spyglassDir: dirname(root),
      script: join(root, 'spyglass-collect.sh'),
      profile: join(root, 'settings.hooks.full.json'),
      missing: [],
    });
  });
});

describe('동봉 경로로 설치', () => {
  it('settings.json 의 SPYGLASS_DIR 이 동봉 폴더 상위 → 훅 명령이 동봉 스크립트를 가리킨다', async () => {
    const root = bundle();
    process.env.SPYGLASS_HOOKS_ROOT = root;
    assertIsolated();
    await applyHookProfile('full');
    const s = JSON.parse(readFileSync(getSettingsPath(), 'utf-8')) as {
      env: { SPYGLASS_DIR: string };
      hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>>;
    };
    expect(s.env.SPYGLASS_DIR).toBe(dirname(root));
    const cmd = s.hooks.PreToolUse[0].hooks[0].command;
    const resolved = cmd.replace('$SPYGLASS_DIR', s.env.SPYGLASS_DIR).replace(/^bash\s+/, '');
    expect(resolved).toBe(join(root, 'spyglass-collect.sh'));
    expect(existsSync(resolved)).toBe(true);
  });

  it('동봉 파일이 없으면 settings.json 을 쓰기 전에 실패한다(조용한 실패 금지)', async () => {
    process.env.SPYGLASS_HOOKS_ROOT = bundle(false);
    assertIsolated();
    await expect(applyHookProfile('full')).rejects.toThrow(/hook files not found/);
    expect(existsSync(getSettingsPath())).toBe(false);
  });
});

describe('동봉 경로로 진단', () => {
  it('파일이 있으면 프로필 이벤트 수를 동봉 프로필에서 읽는다', async () => {
    process.env.SPYGLASS_HOOKS_ROOT = bundle();
    const r = await detectHookStatus();
    expect(r.profileEventCount).toBeGreaterThan(0);
    expect(r.hookFiles).toMatchObject({ source: 'bundled', missing: [] });
  });

  it('파일이 없으면 진단이 빠진 파일을 알린다', async () => {
    const root = bundle(false);
    process.env.SPYGLASS_HOOKS_ROOT = root;
    const r = await detectHookStatus();
    expect(r.hookFiles.missing.sort()).toEqual([join(root, 'settings.hooks.full.json'), join(root, 'spyglass-collect.sh')].sort());
    expect(r.profileEventCount).toBeNull();
  });
});
