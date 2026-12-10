/**
 * hit-rate/judge — 사람 턴 묶음 단위 놓침 판정 (HR2, ADR-009 2·3·4, CON-030)
 *
 * 묶음 = 사람 턴 + 다음 사람 턴 전까지의 자동 턴(자동 알림이 턴을 끊기 때문).
 *  - 묶음 안에 규칙 스킬 호출(또는 `/이름` 직접 호출)이 있으면 불림, 서명 명령만 있으면 놓침.
 *  - 자동 턴만 있는 묶음(세션 첫 사람 턴 전)은 제외. 출처를 모르는 묶음·저장소를 못 정한 명령은 보류.
 * 턴 출처 분류 자체는 DF3 hook/prompt-origin.ts 와 그 테스트가 고정한다.
 *  - 규칙 파일 저장소 밖에서 실행한 명령은 세지 않는다.
 */

import { describe, it, expect } from 'bun:test';
import { judgeRuleMisses, type JudgeInput } from '../hit-rate/judge';
import { directDocOf, directDocOfPrompt } from '../hit-rate/direct-call';
import type { HitRule } from '../hit-rate/rules';

const HUB = '/hub';
const PRODUCT = '/hub/workspace/product';
const rule = (doc: string, signatures: string[], repo_root: string | null = HUB): HitRule => ({
  doc, kind: 'skill', signatures, source_file: `${HUB}/CLAUDE.md`, sentence: '', repo_root,
});
const RULES = [rule('commit', ['git commit']), rule('push', ['git push'])];

// 디렉터리 → 저장소 루트. 없는 경로(지운 워크트리)는 undefined = 판정 불가.
const ROOTS: Record<string, string> = { [HUB]: HUB, [`${HUB}/docs`]: HUB, [PRODUCT]: PRODUCT };
const gitRootOf = (dir: string): string | null | undefined => ROOTS[dir];

function input(): JudgeInput {
  return { prompts: [], skills: [], commands: [] };
}
let ts = 0;
const prompt = (inp: JudgeInput, turn: string, origin: 'human' | 'auto' | 'unknown', directDoc: string | null = null, session = 's1'): void => {
  inp.prompts.push({ session_id: session, turn_id: turn, timestamp: (ts += 1000), origin, direct_doc: directDoc });
};
const bash = (inp: JudgeInput, turn: string, command: string | null, cwd: string | null = HUB, session = 's1'): void => {
  inp.commands.push({ session_id: session, turn_id: turn, timestamp: (ts += 10), command, cwd });
};
const skill = (inp: JudgeInput, turn: string, name: string, session = 's1'): void => {
  inp.skills.push({ session_id: session, turn_id: turn, name });
};
const hitOf = (r: ReturnType<typeof judgeRuleMisses>, doc: string) => r.docs.find((d) => d.doc === doc)!;

describe('judgeRuleMisses — 묶음 판정', () => {
  it('스킬과 명령이 같은 묶음이면 불림, 명령만이면 놓침', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); skill(inp, 'T1', 'commit'); bash(inp, 'T1', 'git commit -m a');
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'cd /hub && git add . && git commit -m b');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ called_turns: 1, manual_turns: 1, held_turns: 0, hit_rate: 0.5 });
    expect(hitOf(r, 'commit').evidence).toEqual([
      expect.objectContaining({ session_id: 's1', turn_id: 'T2', command_excerpt: 'git commit -m b' }),
    ]);
    expect(r.summary.human_turns).toBe(2);
  });

  it('자동 턴(알림)이 끼어도 같은 묶음 — 사람 턴의 스킬이 뒤 자동 턴의 명령을 덮는다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); skill(inp, 'T1', 'push');
    prompt(inp, 'T2', 'auto'); bash(inp, 'T2', 'git push origin main');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'push')).toMatchObject({ called_turns: 1, manual_turns: 0 });
    expect(r.summary.human_turns).toBe(1);
  });

  it('첫 사람 턴 전의 자동 턴만 있는 묶음은 제외', () => {
    const inp = input();
    prompt(inp, 'T1', 'auto'); bash(inp, 'T1', 'git push');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'push')).toMatchObject({ called_turns: 0, manual_turns: 0, held_turns: 0, hit_rate: null });
    expect(r.summary).toMatchObject({ human_turns: 0, auto_only_turns: 1 });
  });

  it('출처를 모르는 묶음은 놓침이 아니라 보류', () => {
    const inp = input();
    prompt(inp, 'T1', 'unknown'); bash(inp, 'T1', 'git push');
    prompt(inp, 'T2', 'auto'); bash(inp, 'T2', 'git commit -m x');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'push')).toMatchObject({ manual_turns: 0, held_turns: 1 });
    expect(hitOf(r, 'commit')).toMatchObject({ manual_turns: 0, held_turns: 1 });
    expect(r.summary.unknown_turns).toBe(1);
  });

  it('`/이름` 직접 호출은 불림이고 따로 센다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human', 'commit'); bash(inp, 'T1', 'git commit -m a');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ called_turns: 1, direct_turns: 1, manual_turns: 0 });
  });

  it('세션이 다르면 다른 묶음', () => {
    const inp = input();
    prompt(inp, 'A1', 'human', null, 'sA'); skill(inp, 'A1', 'push', 'sA');
    prompt(inp, 'B1', 'auto', null, 'sB'); bash(inp, 'B1', 'git push', HUB, 'sB');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'push')).toMatchObject({ called_turns: 1, manual_turns: 0 });
    expect(r.summary).toMatchObject({ human_turns: 1, auto_only_turns: 1 });
  });
});

describe('judgeRuleMisses — 저장소 범위(R3)', () => {
  it('규칙 저장소 밖(제품 레포)에서 실행한 명령은 세지 않는다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'git commit -m a', PRODUCT);
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', `cd ${PRODUCT} && git push`);
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ manual_turns: 0, held_turns: 0 });
    expect(hitOf(r, 'push')).toMatchObject({ manual_turns: 0, held_turns: 0 });
  });

  it('상대 cd 는 cwd 에 이어 붙인다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'cd docs && git commit -m a', HUB);
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf }), 'commit').manual_turns).toBe(1);
  });

  it('저장소를 못 정하면(없는 경로·cwd 없음) 보류', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'git commit -m a', '/gone/worktree');
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'git push', null);
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ manual_turns: 0, held_turns: 1 });
    expect(hitOf(r, 'push')).toMatchObject({ manual_turns: 0, held_turns: 1 });
  });

  it('원문이 없는(만료) 명령은 판정에 쓰지 않는다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', null);
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf }), 'commit')).toMatchObject({ manual_turns: 0, held_turns: 0 });
  });

  it('사용자 전역 규칙(repo_root null)은 모든 저장소에 적용', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'git push', PRODUCT);
    const r = judgeRuleMisses(inp, [rule('push', ['git push'], null)], { gitRootOf });
    expect(hitOf(r, 'push').manual_turns).toBe(1);
  });
});

describe('directDocOf — 직접 호출 이름', () => {
  it('`/이름` 으로 시작할 때만(경로 제외)', () => {
    expect(directDocOf('/commit 메시지는 짧게')).toBe('commit');
    expect(directDocOf('/push')).toBe('push');
    expect(directDocOf('/Users/me/a.txt 열어 줘')).toBeNull();
    expect(directDocOf('커밋 /commit')).toBeNull();
    expect(directDocOf(null)).toBeNull();
  });

  it('저장된 slash_command(DF4)가 있으면 그것이 먼저', () => {
    expect(directDocOfPrompt('push', '<command-name>/push</command-name>')).toBe('push');
    expect(directDocOfPrompt('/push', null)).toBe('push');
    expect(directDocOfPrompt(null, '/commit')).toBe('commit');
    expect(directDocOfPrompt(null, '커밋해 줘')).toBeNull();
  });
});
