/**
 * hook-detect — 직접 호출 이벤트(UserPromptExpansion)는 「있으면 쓰고 없으면 정규식」 (5.2 scope 2번).
 *
 * 핵심 셋(EXPECTED_EVENTS)에 넣어 진단 목록에 보이게 하되, 없다고 문제로 판정하지 않는다:
 *   등록 수 = 기대 수 판정(web settings/logic.ts)과 빠진 이벤트(status/evaluate.ts profile-incomplete)에서 뺀다.
 * 기존 사용자는 이 이벤트 없이 설치했을 수 있다 — 훅 목록이 바뀌어 상태 줄이 「훅 누락」 이 되면 안 된다(기획 위험).
 *
 * HOME 을 임시 폴더로 바꿔 운영 ~/.claude/settings.json 에 닿지 않는다(hook-detect.test.ts 와 같은 방식).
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
  tmpHome = mkdtempSync(join(tmpdir(), 'spyglass-hook-optional-'));
  process.env.HOME = tmpHome;
});
afterEach(async () => {
  process.env.HOME = savedHome;
  await rm(tmpHome, { recursive: true, force: true });
});

describe('UserPromptExpansion — 핵심 셋에 보이되 없어도 문제 아님', () => {
  it('full 프로필에 있다(설치 미리보기·[고치기] 가 이 프로필로 합친다)', () => {
    expect(PROFILE_EVENTS).toContain('UserPromptExpansion');
  });

  it('진단 목록의 핵심 행(expected)으로 보인다', async () => {
    writeSettings(PROFILE_EVENTS);
    const r = await detectHookStatus();
    expect(r.events.find((e) => e.event === 'UserPromptExpansion')).toMatchObject({ expected: true, count: 1 });
  });

  it('이 이벤트만 빠진 설치본: 등록 수 = 기대 수, 빠진 이벤트 없음', async () => {
    writeSettings(PROFILE_EVENTS.filter((e) => e !== 'UserPromptExpansion'));
    const r = await detectHookStatus();
    expect(r.events.find((e) => e.event === 'UserPromptExpansion')).toMatchObject({ expected: true, count: 0 });
    expect(r.registeredCount).toBe(r.expectedCount);
    // 상태 판정(status/evaluate.ts profile-incomplete)·화면 ok(web settings/logic.ts)는 이 두 값만 본다.
    expect(r.missingProfileEvents).toEqual([]);
  });

  it('다른 핵심 이벤트가 빠지면 여전히 알린다(선택 이벤트만 뺀다)', async () => {
    writeSettings(PROFILE_EVENTS.filter((e) => e !== 'UserPromptExpansion' && e !== 'PostCompact'));
    const r = await detectHookStatus();
    expect(r.registeredCount).toBe(r.expectedCount - 1);
    expect(r.missingProfileEvents).toEqual(['PostCompact']);
  });
});
