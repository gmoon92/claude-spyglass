/**
 * 훅의 실행 세기 — 조용히 끝난 실행을 알아채는가, 함께 실행된 시간을 두 번 더하지 않는가, 나눠 읽어도 값이 같은가.
 */
import { describe, expect, it } from 'bun:test';
import { chainedAt, newState, tally, type HookDay, type TallyState } from '../tally';

const T0 = Date.parse('2026-12-20T03:00:00.000Z');
const at = (ms: number) => ({ timestamp: new Date(T0 + ms).toISOString() });
const call = (ms: number, id: string, tool = 'Bash', answer = `a-${id}`) => ({ ...at(ms), message: { id: answer, content: [{ type: 'tool_use', id, name: tool }] } });
const result = (ms: number, id: string, failed = false) => ({ ...at(ms), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: failed }] } });
const hook = (ms: number, useId: string, command: string, durationMs: number | undefined, more: object = {}, event = 'PreToolUse', tool = ':Bash') =>
  ({ ...at(ms), attachment: { type: 'hook_success', hookEvent: event, hookName: event + tool, toolUseID: useId, command, durationMs, ...more } });
const late = (durationMs: number, timeoutMs = 10_000) => ({ type: 'hook_cancelled', timedOut: true, durationMs, timeoutMs });

const count = (lines: object[], state: TallyState = newState(), from = 0) => tally(lines as Array<Record<string, unknown>>, state, T0 + 3_600_000, from);
const one = (hooks: HookDay[], command: string) => hooks.find((h) => h.command === command)!;
const waited = (waits: Map<string, number>) => [...waits.values()].reduce((a, v) => a + v, 0);

describe('실행됐어야 할 횟수', () => {
  it('기록이 빈 호출은 첫 기록과 마지막 기록 사이에서만 센다', () => {
    const lines = Array.from({ length: 6 }, (_, i) => call(i * 10_000, `t${i}`));
    const { hooks } = count([lines[0]!, lines[1]!, hook(10_100, 't1', 'check.sh', 50), lines[2]!, lines[3]!, hook(30_100, 't3', 'check.sh', 50), lines[4]!, lines[5]!]);
    expect(one(hooks, 'check.sh')).toMatchObject({ runs: 2, due: 3 });
  });

  it('도구 뒤의 훅은 성공한 호출에만 견준다', () => {
    const post = (ms: number, id: string) => hook(ms, id, 'after.sh', 20, {}, 'PostToolUse');
    const { hooks } = count([
      call(0, 'a'), post(900, 'a'), result(1_000, 'a'), call(10_000, 'b'), result(11_000, 'b', true), call(20_000, 'c'), post(20_900, 'c'), result(21_000, 'c'),
    ]);
    expect(one(hooks, 'after.sh')).toMatchObject({ runs: 2, due: 2 });
  });

  it('답을 마칠 때의 훅은 첨부에서 한 번만 세고, 요약은 견주는 데만 쓴다', () => {
    const { hooks } = count([
      hook(0, 's1', 'say.sh', 40, {}, 'Stop', ''), { ...at(10), subtype: 'stop_hook_summary', hookInfos: [{ command: 'say.sh', durationMs: 40 }, { command: 'quiet.sh' }] },
      { ...at(9_000), subtype: 'stop_hook_summary', hookInfos: [{ command: 'quiet.sh' }] },
    ]);
    expect(one(hooks, 'say.sh')).toMatchObject({ runs: 1, due: 1, ms: [40] });
    expect(one(hooks, 'quiet.sh')).toMatchObject({ runs: 0, due: 2, ms: [] });
  });

  it('알 수 없는 실행 시점은 0 이다', () => {
    expect(one(count([hook(0, 'p', 'note.sh', 30, {}, 'UserPromptSubmit', '')]).hooks, 'note.sh')).toMatchObject({ runs: 1, due: 0, tool: '' });
  });
});

describe('걸린 시간', () => {
  it('함께 실행된 훅은 가장 긴 것만 기다린 시간이고, 없앴을 때의 몫은 둘째와의 차이다', () => {
    const { hooks, waits } = count([call(0, 'a'), hook(5_000, 'a', 'slow.sh', 3_000), hook(5_000, 'a', 'fast.sh', 1_000)]);
    expect(waited(waits)).toBe(3_000);
    expect([one(hooks, 'slow.sh').saved, one(hooks, 'fast.sh').saved]).toEqual([2_000, 0]);
  });

  it('나란히 부른 도구의 훅이 겹친 시간은 한 번만 센다', () => {
    const { waits } = count([call(0, 'a', 'Bash', 'm'), call(0, 'b', 'Bash', 'm'), hook(4_000, 'a', 'x.sh', 3_000), hook(5_000, 'b', 'x.sh', 3_000)]);
    expect(waited(waits)).toBe(4_000);
  });

  it('도구를 부른 때보다 앞에서 기다렸다고 하지 않는다', () => {
    expect(waited(count([call(0, 'a'), hook(2_000, 'a', 'x.sh', 9_000)]).waits)).toBe(2_000);
  });

  it('도구가 없는 훅은 대화의 바로 앞 기록보다 앞에서 기다렸다고 하지 않는다. 훅의 시간은 적힌 그대로다', () => {
    const said = { ...at(1_000), uuid: 'u1' };
    const { hooks, waits } = count([said, { ...hook(3_000, 's', 'load.sh', 9_000, {}, 'SessionStart', ''), uuid: 'u2' }, { ...hook(3_500, 's', 'note.sh', 400, {}, 'SessionStart', ''), uuid: 'u3' }]);
    expect(waited(waits)).toBe(2_000);
    expect(one(hooks, 'load.sh')).toMatchObject({ ms: [9_000], saved: 8_600 });
  });

  it('함께 실행된 훅은 끝난 때가 몇 분 벌어져도 한 묶음이다', () => {
    const { hooks, waits } = count([call(0, 'a'), hook(1_000, 'a', 'fast.sh', 1_000), hook(200_000, 'a', 'slow.sh', 200_000), result(201_000, 'a'), call(300_000, 'b')]);
    expect(waited(waits)).toBe(200_000);
    expect([one(hooks, 'slow.sh').saved, one(hooks, 'fast.sh').saved]).toEqual([199_000, 0]);
  });

  it('짧은 묶음을 품은 긴 묶음의 앞부분도 기다린 시간이다', () => {
    const { waits } = count([call(0, 'a', 'Bash', 'm'), call(0, 'b', 'Bash', 'm'), hook(6_000, 'a', 'x.sh', 1_000), hook(7_000, 'b', 'x.sh', 7_000)]);
    expect(waited(waits)).toBe(7_000);
  });

  it('맥이 잠든 시간은 세지 않는다. 조금 늦게 끝난 것은 적힌 그대로다', () => {
    const { hooks } = count([
      hook(0, 'a', 'x.sh', 0, late(4_000_000)), hook(1_000_000, 'b', 'x.sh', 0, late(10_030)), hook(2_000_000, 'c', 'y.sh', 900_000),
    ], newState());
    expect(one(hooks, 'x.sh')).toMatchObject({ runs: 2, late: 2, ms: [10_000, 10_030] });
    expect(one(hooks, 'y.sh')).toMatchObject({ runs: 1, ms: [] });
  });

  it('시간이 안 적힌 실행은 0초로 세지 않는다', () => {
    expect(one(count([hook(0, 'a', 'x.sh', undefined)]).hooks, 'x.sh')).toMatchObject({ runs: 1, ms: [], slow: [] });
  });
});

describe('세지 않는 것', () => {
  it('뒤에서 도는 훅과 서브에이전트의 줄', () => {
    expect(count([hook(0, 'a', 'x.sh', 10, { type: 'async_hook_response' }), { ...hook(0, 'a', 'x.sh', 10), isSidechain: true }]).hooks).toEqual([]);
  });

  it('30일보다 앞의 기록은 값에 넣지 않는다', () => {
    const { hooks, waits } = count([hook(0, 'a', 'x.sh', 10)], newState(), T0 + 1);
    expect([hooks.length, waited(waits)]).toEqual([0, 0]);
  });

  it('명령에 든 비밀번호와 키는 가린다', () => {
    expect(count([hook(0, 'a', 'notify.sh --token abcd1234efgh', 10)]).hooks[0]!.command).toBe('notify.sh --token [가림]');
  });
});

it('풀어 보지 않는 줄에서는 대화에 이어진 기록의 때만 꺼낸다', () => {
  const line = (o: object) => chainedAt(Buffer.from(JSON.stringify(o)));
  expect(line({ uuid: 'u', ...at(0), message: { content: '합계를 고쳐 줘' } })).toMatchObject(at(0));
  expect([{ type: 'queue-operation', ...at(0) }, { uuid: 'u', isSidechain: true, ...at(0) }, { uuid: 'u', attachment: { type: 'async_hook_response' }, ...at(0) }].map(line)).toEqual([null, null, null]);
});

it('끝에 남은 묶음은 뒤에 기록이 오거나 10분이 지나야 센다', () => {
  const state = newState();
  const step = (lines: object[], ms: number) => tally(lines as Array<Record<string, unknown>>, state, T0 + ms, 0).hooks.length;
  expect([step([call(0, 'a'), hook(1_000, 'a', 'x.sh', 500)], 60_000), step([], 500_000), step([], 602_000), step([], 900_000)]).toEqual([0, 0, 1, 0]);
});

it('어디서 나눠 읽어도 값이 같다', () => {
  const lines = Array.from({ length: 12 }, (_, i) => [
    call(i * 3_000, `t${i}`), hook(i * 3_000 + 500, `t${i}`, 'a.sh', 400), hook(i * 3_000 + 500, `t${i}`, 'b.sh', 100 + i), result(i * 3_000 + 900, `t${i}`),
  ]).flat();
  const sum = (parts: object[][]) => {
    let state = newState();
    const all = parts.map((part, i) => {
      const end = i === parts.length - 1 ? T0 + 3_600_000 : null;
      const r = tally(part as Array<Record<string, unknown>>, state, end, 0);
      state = JSON.parse(JSON.stringify(state)) as TallyState;
      return r;
    });
    const hooks = ['a.sh', 'b.sh'].map((c) => all.flatMap((r) => r.hooks).filter((h) => h.command === c)
      .reduce((a, h) => ({ runs: a.runs + h.runs, due: a.due + h.due, saved: a.saved + h.saved, ms: [...a.ms, ...h.ms] }), { runs: 0, due: 0, saved: 0, ms: [] as number[] }));
    return { hooks, waited: all.reduce((a, r) => a + waited(r.waits), 0) };
  };
  const whole = sum([lines]);
  expect(whole.hooks[0]).toMatchObject({ runs: 12, due: 12 });
  for (let cut = 1; cut < lines.length; cut++) expect(sum([lines.slice(0, cut), lines.slice(cut)])).toEqual(whole);
});
