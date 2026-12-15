/**
 * hook-detect — 등록 이벤트 수가 화면 상세 목록과 맞는지 (A8).
 *
 * 버그: 상태줄은 "핵심 10개" 기준 "10/10" 인데 상세 목록에는 등록된 이벤트 27개가 보였다.
 *   full 프로필(docs/examples/settings.hooks.full.json)에는 30개가 있어, 27개 설치본은 실제로 3개가 빠져 있었다.
 * detectHookStatus 가 프로필 전체를 기준으로 등록 수·빠진 이벤트를 함께 돌려줘야 한다.
 *
 * HOME 을 임시 폴더로 바꿔 운영 ~/.claude/settings.json 에 닿지 않는다(claude-hooks.test.ts 와 같은 방식).
 * 프로필 경로는 process.cwd() 기준이라 저장소 루트에서 실행한다(bun test 기본).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectHookStatus } from '../hook-detect';
import { getProfilePath } from '../claude-hooks';

const savedHome = process.env.HOME;
let tmpHome = '';

const PROFILE_EVENTS = Object.keys(
  (JSON.parse(readFileSync(getProfilePath('full'), 'utf-8')) as { hooks: Record<string, unknown> }).hooks,
);
const HOOK = [{ matcher: '*', hooks: [{ type: 'command', command: 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh' }] }];

function writeSettings(events: string[]): void {
  const hooks: Record<string, unknown> = {};
  for (const ev of events) hooks[ev] = HOOK;
  mkdirSync(join(tmpHome, '.claude'), { recursive: true });
  writeFileSync(join(tmpHome, '.claude', 'settings.json'), JSON.stringify({ env: { SPYGLASS_DIR: '/x' }, hooks }));
}

beforeEach(() => {
  tmpHome = mkdtempSync(join(tmpdir(), 'spyglass-hook-detect-'));
  process.env.HOME = tmpHome;
});
afterEach(async () => {
  process.env.HOME = savedHome;
  await rm(tmpHome, { recursive: true, force: true });
});

describe('detectHookStatus — 프로필 전체 기준 등록 수', () => {
  it('프로필 이벤트를 모두 등록하면 등록 수 = 프로필 수, 빠진 것 없음', async () => {
    writeSettings(PROFILE_EVENTS);
    const r = await detectHookStatus();
    expect(r.profileEventCount).toBe(PROFILE_EVENTS.length);
    expect(r.totalRegistered).toBe(PROFILE_EVENTS.length);
    expect(r.missingProfileEvents).toEqual([]);
    expect(r.registeredCount).toBe(r.expectedCount);
  });

  it('핵심 이벤트만 있고 나머지가 빠지면 핵심은 다 찼어도 빠진 이벤트를 알려 준다', async () => {
    const missing = PROFILE_EVENTS.slice(-3);
    writeSettings(PROFILE_EVENTS.slice(0, -3).concat(['UserPromptSubmit', 'PreToolUse']));
    const r = await detectHookStatus();
    expect(r.totalRegistered).toBe(new Set(PROFILE_EVENTS.slice(0, -3).concat(['UserPromptSubmit', 'PreToolUse'])).size);
    expect(new Set(r.missingProfileEvents)).toEqual(new Set(missing.filter((e) => !['UserPromptSubmit', 'PreToolUse'].includes(e))));
  });

  it('상세 목록(events)은 프로필의 모든 이벤트를 담는다 — 빠진 것도 미등록 행으로', async () => {
    writeSettings(['UserPromptSubmit']);
    const r = await detectHookStatus();
    const names = new Set(r.events.map((e) => e.event));
    for (const ev of PROFILE_EVENTS) expect(names.has(ev)).toBe(true);
    expect(r.events.filter((e) => e.count > 0).length).toBe(r.totalRegistered);
  });

  it('settings.json 이 없으면 등록 0, 빠진 것 = 프로필 전체', async () => {
    const r = await detectHookStatus();
    expect(r.exists).toBe(false);
    expect(r.totalRegistered).toBe(0);
    expect(r.profileEventCount).toBe(PROFILE_EVENTS.length);
    // 선택 이벤트(UserPromptExpansion — 없으면 정규식)는 빠진 이벤트로 세지 않는다(hook-detect-optional.test.ts).
    expect(r.missingProfileEvents.length).toBe(PROFILE_EVENTS.filter((e) => e !== 'UserPromptExpansion').length);
  });
});

describe('detectHookStatus — 은퇴한 Worktree 이벤트에 남은 spyglass 훅', () => {
  it('WorktreeCreate·WorktreeRemove 에 spyglass 훅이 남아 있으면 retiredEvents 로 알려 주고 등록 수에 넣지 않는다', async () => {
    writeSettings(PROFILE_EVENTS.filter((e) => !e.startsWith('Worktree')).concat(['WorktreeCreate', 'WorktreeRemove']));
    const r = await detectHookStatus();
    expect(r.retiredEvents).toEqual(['WorktreeCreate', 'WorktreeRemove']);
    expect(r.totalRegistered).toBe(PROFILE_EVENTS.filter((e) => !e.startsWith('Worktree')).length);
    expect(r.events.some((e) => e.event.startsWith('Worktree'))).toBe(false);
  });

  it('다른 도구 훅만 걸린 Worktree 이벤트는 문제가 아니다', async () => {
    mkdirSync(join(tmpHome, '.claude'), { recursive: true });
    const hooks = { WorktreeCreate: [{ hooks: [{ type: 'command', command: 'my-worktree-maker' }] }] };
    writeFileSync(join(tmpHome, '.claude', 'settings.json'), JSON.stringify({ hooks }));
    expect((await detectHookStatus()).retiredEvents).toEqual([]);
  });

  it('프로필에 Worktree 이벤트가 없다', () => {
    expect(PROFILE_EVENTS.filter((e) => e.startsWith('Worktree'))).toEqual([]);
  });
});

describe('detectHookStatus — 훅 스크립트가 실제로 있는가 (B1)', () => {
  function writeWith(spyglassDir: string | undefined, command: string): void {
    mkdirSync(join(tmpHome, '.claude'), { recursive: true });
    const env = spyglassDir === undefined ? {} : { SPYGLASS_DIR: spyglassDir };
    const hooks = { UserPromptSubmit: [{ matcher: '*', hooks: [{ type: 'command', command }] }] };
    writeFileSync(join(tmpHome, '.claude', 'settings.json'), JSON.stringify({ env, hooks }));
  }
  function makeScript(dir: string): void {
    mkdirSync(join(dir, 'hooks'), { recursive: true });
    writeFileSync(join(dir, 'hooks', 'spyglass-collect.sh'), '#!/bin/bash\n');
  }

  it('$SPYGLASS_DIR 아래 스크립트가 있으면 빠진 것 없음', async () => {
    const dir = join(tmpHome, 'spyglass');
    makeScript(dir);
    writeWith(dir, 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh');
    const r = await detectHookStatus();
    expect(r.scriptPaths).toEqual([join(dir, 'hooks', 'spyglass-collect.sh')]);
    expect(r.missingScripts).toEqual([]);
  });

  it('폴더를 옮기거나 지워 스크립트가 없으면 그 경로를 알려 준다 — settings.json 문자열은 그대로여도', async () => {
    const dir = join(tmpHome, 'moved-away');
    writeWith(dir, 'bash "${SPYGLASS_DIR}/hooks/spyglass-collect.sh"');
    const r = await detectHookStatus();
    expect(r.totalRegistered).toBe(1);
    expect(r.missingScripts).toEqual([join(dir, 'hooks', 'spyglass-collect.sh')]);
  });

  it('절대 경로·~ 경로도 확인한다', async () => {
    makeScript(join(tmpHome, 'abs'));
    writeWith(undefined, `bash ${join(tmpHome, 'abs', 'hooks', 'spyglass-collect.sh')}`);
    expect((await detectHookStatus()).missingScripts).toEqual([]);
    writeWith(undefined, 'bash ~/gone/hooks/spyglass-collect.sh');
    expect((await detectHookStatus()).missingScripts).toEqual([join(tmpHome, 'gone', 'hooks', 'spyglass-collect.sh')]);
  });

  it('SPYGLASS_DIR 이 settings.json 에 없으면 훅이 빈 값으로 실행되므로 없는 경로로 본다', async () => {
    writeWith(undefined, 'bash $SPYGLASS_DIR/hooks/spyglass-collect.sh');
    const saved = process.env.SPYGLASS_DIR;
    delete process.env.SPYGLASS_DIR;
    try {
      expect((await detectHookStatus()).missingScripts).toEqual(['/hooks/spyglass-collect.sh']);
    } finally {
      if (saved !== undefined) process.env.SPYGLASS_DIR = saved;
    }
  });

  it('모르는 변수가 남으면 판단하지 않는다(오탐 방지)', async () => {
    writeWith(undefined, 'bash $MY_TOOLS/hooks/spyglass-collect.sh');
    const r = await detectHookStatus();
    expect(r.scriptPaths).toEqual([]);
    expect(r.missingScripts).toEqual([]);
  });
});
