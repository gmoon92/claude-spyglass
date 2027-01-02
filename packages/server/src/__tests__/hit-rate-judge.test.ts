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
    prompt(inp, 'T1', 'human', null, 's0'); skill(inp, 'T1', 'commit', 's0'); bash(inp, 'T1', 'git commit -m a', HUB, 's0');
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'cd /hub && git add . && git commit -m b');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ called_turns: 1, manual_turns: 1, held_turns: 0, hit_rate: 0.5 });
    expect(hitOf(r, 'commit').evidence).toEqual([
      expect.objectContaining({ session_id: 's1', turn_id: 'T2', command_excerpt: 'git commit -m b' }),
    ]);
    expect(r.summary.human_turns).toBe(2);
  });

  it('다른 세션 메시지·예약 실행은 자동 턴이지만 새 묶음을 시작해 사람 턴처럼 판정한다 — 사람 턴 수에는 넣지 않는다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human', null, 's0'); skill(inp, 'T1', 'commit', 's0'); bash(inp, 'T1', 'git commit -m a', HUB, 's0');
    prompt(inp, 'T2', 'auto'); inp.prompts.at(-1)!.instruction = 'peer'; bash(inp, 'T2', 'git commit -m b');
    prompt(inp, 'T3', 'unknown');
    prompt(inp, 'T4', 'auto'); inp.prompts.at(-1)!.instruction = 'scheduled'; bash(inp, 'T4', 'git commit -m c');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ called_turns: 1, manual_turns: 2 });
    expect(r.summary).toMatchObject({ human_turns: 1, instructed_turns: 2, unknown_turns: 1, held_groups: 1, auto_only_turns: 0 });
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

describe('judgeRuleMisses — 서로 다른 보류 묶음 수(held_groups)', () => {
  it('한 묶음이 규칙 둘에 보류되고 출처 모름 묶음이 있어도 묶음 수만큼만 센다', () => {
    const inp = input();
    // T1 사람: 지금 없는 경로에서 커밋·푸시 → commit·push 둘 다 보류(한 묶음).
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'git commit -m a && git push', '/gone/worktree');
    // T2 출처 모름: 푸시 후보 → push 보류이자 출처 모름 묶음.
    prompt(inp, 'T2', 'unknown'); bash(inp, 'T2', 'git push');
    // T3 출처 모름: 규칙 후보 없음 — 출처 모름 묶음이라 보류에 든다.
    prompt(inp, 'T3', 'unknown'); bash(inp, 'T3', 'ls');
    // T4 사람: 판정됨(놓침) — 보류 아님.
    prompt(inp, 'T4', 'human'); bash(inp, 'T4', 'git commit -m b');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit').held_turns).toBe(1);
    expect(hitOf(r, 'push').held_turns).toBe(2);
    expect(r.summary.unknown_turns).toBe(2);
    // 규칙별 합 + 출처 모름(1+2+2=5)이 아니라 T1·T2·T3 세 묶음.
    expect(r.summary.held_groups).toBe(3);
  });

  it('보류가 없으면 0', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'git commit -m a');
    expect(judgeRuleMisses(inp, RULES, { gitRootOf }).summary.held_groups).toBe(0);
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

  it('같은 문서의 규칙이 저장소마다 있어도 문서 하나로 세고, 턴마다 판정은 하나다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'git commit -m a', HUB);
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'git commit -m b', PRODUCT);
    prompt(inp, 'T3', 'human'); bash(inp, 'T3', 'git commit -m c', HUB); bash(inp, 'T3', 'git commit -m d', PRODUCT);
    prompt(inp, 'T4', 'human'); bash(inp, 'T4', 'git commit -m e', '/gone/worktree');
    const rules = [HUB, PRODUCT, '/other'].map((root) => rule('commit', ['git commit'], root));
    const r = judgeRuleMisses(inp, rules, { gitRootOf });
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0]).toMatchObject({ signatures: ['git commit'], manual_turns: 3, held_turns: 1 });
    expect(r.turns.map((t) => [t.turn_id, t.verdict])).toEqual([['T1', 'manual'], ['T2', 'manual'], ['T3', 'manual'], ['T4', 'held']]);
  });
});

describe('judgeRuleMisses — 저장소마다 내용이 다른 규칙', () => {
  it('찾는 명령은 그 규칙이 있는 저장소 안에서만 본다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'git cz', HUB);
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'git commit -m a', PRODUCT);
    const rules = [rule('commit', ['git commit'], HUB), rule('commit', ['git cz'], PRODUCT)];
    expect(judgeRuleMisses(inp, rules, { gitRootOf }).docs[0]).toMatchObject({ signatures: ['git commit', 'git cz'], manual_turns: 0 });
    prompt(inp, 'T3', 'human'); bash(inp, 'T3', 'git commit -m b', HUB);
    prompt(inp, 'T4', 'human'); bash(inp, 'T4', 'git cz', PRODUCT);
    const r = judgeRuleMisses(inp, rules, { gitRootOf });
    expect(r.turns.map((t) => [t.turn_id, t.verdict])).toEqual([['T3', 'manual'], ['T4', 'manual']]);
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

// 기획 대장 결정(msg_87c37bc374f9) 1 — 지침 적용 중: 같은 세션에서 앞서 그 스킬을 불렀고 그 뒤로 압축이 없었으면,
//   손으로 한 실행도 지침이 컨텍스트에 남아 적용 중인 것으로 보고 "불림(guided)" 으로 센다.
// 결정 2 — 로컬 주소 제외: 대상이 localhost·127.0.0.1·[::1] 인 실행은 서명 판정에서 뺀다.
describe('judgeRuleMisses — 지침 적용 중·로컬 주소', () => {
  it('앞서 부르고 압축이 없었으면 손 실행은 지침 적용 중(불림에 포함)', () => {
    const inp = input();
    prompt(inp, 'T1', 'human'); skill(inp, 'T1', 'commit');
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'git commit -m b');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ called_turns: 2, guided_turns: 1, manual_turns: 0, hit_rate: 1 });
    expect(hitOf(r, 'commit').evidence).toEqual([]);
  });

  // 압축되면 글이 빠지고 Claude Code 가 일부만 다시 싣는다. 다시 실린 것이 보일 때만 사용 중이고, 아니면 어느 쪽으로도 세지 않는다.
  const MIN = 60_000;
  const marks = (inp: JudgeInput, ...at: Array<[number, boolean]>): void => { inp.compactions = at.map(([t, begins]) => ({ session_id: 's1', at: t, begins })); };
  /** 0분에 부르고 10분에 직접 실행한다. 압축은 그 사이에 끼운다. */
  const between = (): JudgeInput => ({
    prompts: [{ session_id: 's1', turn_id: 'T1', timestamp: 0, origin: 'human', direct_doc: null }, { session_id: 's1', turn_id: 'T2', timestamp: 9 * MIN, origin: 'human', direct_doc: null }],
    skills: [{ session_id: 's1', turn_id: 'T1', name: 'commit', timestamp: 1 }],
    commands: [{ session_id: 's1', turn_id: 'T2', timestamp: 10 * MIN, command: 'git commit -m b', cwd: HUB }],
  });

  it.each([
    ['다시 실림', new Set(['commit']), { called_turns: 2, guided_turns: 1, manual_turns: 0, held_turns: 0, compacted_turns: 0, hit_rate: 1 }],
    ['다른 것만 다시 실림', new Set(['push']), { called_turns: 1, guided_turns: 0, manual_turns: 0, held_turns: 1, compacted_turns: 1, hit_rate: 1 }],
    ['볼 수 없음', null, { called_turns: 1, guided_turns: 0, manual_turns: 0, held_turns: 1, compacted_turns: 1, hit_rate: 1 }],
  ])('앞서 부르고 압축됨 — %s', (_, names, want) => {
    const inp = between();
    marks(inp, [5 * MIN, true], [5 * MIN + 30_000, false]);
    const r = judgeRuleMisses(inp, RULES, { gitRootOf, reloaded: () => names });
    expect(hitOf(r, 'commit')).toMatchObject(want);
    expect(hitOf(r, 'commit').evidence).toEqual([]);
    expect(r.turns.find((t) => t.turn_id === 'T2')).toMatchObject(want.compacted_turns ? { verdict: 'held', held_why: 'compacted' } : { verdict: 'guided', held_why: null });
    expect(r.summary.held_groups).toBe(want.held_turns);
  });

  it.each([
    ['시작이 적힘', [[5 * MIN, true], [5 * MIN + 30_000, false]], { from: 5 * MIN, begun: true }],
    ['오래 걸린 압축은 끝에서 60초 앞까지', [[3 * MIN, true], [5 * MIN, false]], { from: 4 * MIN, begun: true }],
    ['시작이 안 적힘', [[5 * MIN - 100, false], [5 * MIN, false]], { from: 4 * MIN, begun: false }],
    ['시작이 안 적혔고 바로 앞에 다른 압축', [[5 * MIN - 40_000, false], [5 * MIN, false]], { from: 5 * MIN, begun: false }],
  ] as Array<[string, Array<[number, boolean]>, object]>)('다시 실린 것을 찾는 자리 — %s', (_, at, want) => {
    const inp = between();
    marks(inp, ...at);
    const asked: unknown[] = [];
    judgeRuleMisses(inp, RULES, { gitRootOf, reloaded: (session, span, before) => { asked.push([session, span, before]); return null; } });
    expect(asked).toEqual([['s1', { at: at.at(-1)![0], ...want }, 10 * MIN]]);
  });

  it('압축이 도는 동안 실행한 명령은 압축하기 전의 것이다. 끝났다는 표시가 끝내 없으면 모른다', () => {
    const inp = between();
    marks(inp, [9.5 * MIN, true], [12 * MIN, false]);
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf }), 'commit')).toMatchObject({ guided_turns: 1, compacted_turns: 0 });
    marks(inp, [5 * MIN, true], [6 * MIN, false], [9.5 * MIN, true], [12 * MIN, false]); // 앞의 압축은 이미 끝났다
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf }), 'commit')).toMatchObject({ guided_turns: 0, compacted_turns: 1 });
    marks(inp, [9.5 * MIN, true]);
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf }), 'commit')).toMatchObject({ guided_turns: 0, compacted_turns: 1 });
    marks(inp, [9.5 * MIN, true], [12 * MIN, true]);
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf }), 'commit')).toMatchObject({ guided_turns: 0, compacted_turns: 1 });
  });

  it('조회 기간보다 앞에서 부른 것도 부른 것이다. 그 사이의 압축 기록이 지워졌을 수 있으면 세지 않는다', () => {
    const inp = { ...between(), skills: [], earlier: [{ session_id: 's1', name: 'commit', at: MIN }, { session_id: 's2', name: 'push', at: MIN }] };
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf, knownFrom: 2 * MIN }), 'commit')).toMatchObject({ guided_turns: 0, compacted_turns: 1, manual_turns: 0 });
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf, knownFrom: 0 }), 'commit')).toMatchObject({ guided_turns: 1, manual_turns: 0 });
    inp.commands[0]!.command = 'git push';
    expect(hitOf(judgeRuleMisses(inp, RULES, { gitRootOf, knownFrom: 0 }), 'push')).toMatchObject({ called_turns: 0, manual_turns: 1 });
  });

  it('그 세션에서 한 번도 안 불렀으면 놓침(다른 세션의 호출은 무관)', () => {
    const inp = input();
    prompt(inp, 'T1', 'human', null, 's2'); skill(inp, 'T1', 'commit', 's2');
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'git commit -m b');
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    expect(hitOf(r, 'commit')).toMatchObject({ guided_turns: 0, manual_turns: 1 });
  });

  it('대상이 로컬 주소인 실행은 서명 판정에서 뺀다', () => {
    const inp = input();
    const rules = [rule('notify', ['curl'], null)];
    prompt(inp, 'T1', 'human'); bash(inp, 'T1', 'curl -s http://127.0.0.1:45277/health');
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', 'curl http://localhost/api && curl -s "http://[::1]:8080/x"');
    prompt(inp, 'T3', 'human'); bash(inp, 'T3', 'curl -X POST https://chat.example.com/hook');
    const r = judgeRuleMisses(inp, rules, { gitRootOf });
    expect(hitOf(r, 'notify')).toMatchObject({ manual_turns: 1, held_turns: 0 });
    expect(hitOf(r, 'notify').evidence.map((e) => e.turn_id)).toEqual(['T3']);
  });
});

// 5.1 E4 — 묶음별 판정(turns): 턴 단위 히트 요약 365일 저장의 원천. 집계(docs·summary)와 같은 판정에서 나온다.
describe('judgeRuleMisses — 묶음별 판정 turns(E4)', () => {
  it('묶음 × 문서마다 한 행, verdict 별 수가 문서 집계와 같다', () => {
    const inp = input();
    prompt(inp, 'T1', 'human', null, 's0'); skill(inp, 'T1', 'commit', 's0');   // commit called
    prompt(inp, 'T2', 'human'); bash(inp, 'T2', `cd /hub && git commit -m ${'x'.repeat(200)}`); // commit manual
    prompt(inp, 'T3', 'human', 'push');                                          // push direct
    prompt(inp, 'T4', 'human'); bash(inp, 'T4', 'git push', null);              // push held(cwd 모름)
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    const of = (doc: string, v: string) => r.turns.filter((t) => t.doc === doc && t.verdict === v).length;
    for (const d of r.docs) {
      expect(of(d.doc, 'called') + of(d.doc, 'guided') + of(d.doc, 'direct'), d.doc).toBe(d.called_turns);
      expect(of(d.doc, 'manual'), d.doc).toBe(d.manual_turns);
      expect(of(d.doc, 'guided'), d.doc).toBe(d.guided_turns);
      expect(of(d.doc, 'direct'), d.doc).toBe(d.direct_turns);
    }
    const manual = r.turns.find((t) => t.verdict === 'manual')!;
    expect(manual).toMatchObject({ session_id: 's1', turn_id: 'T2', doc: 'commit', origin: 'human' });
    // 원문 재저장 금지(CON-031) — 발췌는 120자 조각만.
    expect(manual.excerpt!.length).toBeLessThanOrEqual(120);
    expect(r.turns.filter((t) => t.verdict !== 'manual').every((t) => t.excerpt === null)).toBe(true);
  });

  it('보류는 held_groups 와 같은 뜻 — 출처 모름 묶음이 규칙 둘에 걸려도 묶음 하나', () => {
    const inp = input();
    prompt(inp, 'U1', 'unknown'); bash(inp, 'U1', 'git commit -m a && git push');  // 두 규칙에 걸림
    prompt(inp, 'U2', 'unknown');                                                    // 규칙과 무관한 출처 모름
    prompt(inp, 'H1', 'human'); bash(inp, 'H1', 'git push', null);                  // 사람 묶음 보류
    const r = judgeRuleMisses(inp, RULES, { gitRootOf });
    const heldGroups = new Set(r.turns.filter((t) => t.verdict === 'held').map((t) => `${t.session_id}/${t.turn_id}`));
    expect(heldGroups.size).toBe(r.summary.held_groups);
    expect(r.turns.filter((t) => t.turn_id === 'U2')).toEqual([expect.objectContaining({ doc: '', verdict: 'held', origin: 'unknown' })]);
  });
});

describe('judgeRuleMisses — 계산량', () => {
  it('규칙이 많아도 명령 원문은 한 번만 푼다', () => {
    const readsWith = (rules: number): number => {
      const inp = input();
      prompt(inp, 'T1', 'human');
      let reads = 0;
      inp.commands.push({
        session_id: 's1', turn_id: 'T1', timestamp: ts, cwd: HUB,
        get command() { reads += 1; return 'git commit -m a'; },
      });
      const r = judgeRuleMisses(inp, Array.from({ length: rules }, (_, i) => rule(`d${i}`, ['git commit', `x${i}`])), { gitRootOf });
      expect(r.docs.every((d) => d.manual_turns === 1)).toBe(true);
      return reads;
    };
    expect(readsWith(30)).toBe(readsWith(1));
  });
});
