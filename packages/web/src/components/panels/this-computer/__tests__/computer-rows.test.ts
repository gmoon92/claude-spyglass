/** 이 컴퓨터의 값을 그릴 모양으로. 모두 지어낸 값이다. */
import { describe, expect, it } from 'vitest';
import type { ComputerTalk, ThisComputer } from '@spyglass/types';
import { longResting as inTrim } from '../../../../../../types/src/this-computer';
import { counts, hourShape, isPartHour, longResting, stripsOf, sumOf, talksIn } from '../computer-rows';

const MINUTE = 60_000;
const NOW = 1_000 * MINUTE;
const talk = (sessionId: string, more: Partial<ComputerTalk> = {}): ComputerTalk => ({
  sessionId, name: sessionId, project: null, projectAliasNo: null, aliasNo: null, state: 'idle', since: NOW, doing: null, full: null, basis: null, cpu: 0, memory: 100, programs: [], path: [], ...more,
});
const value = (more: Partial<ThisComputer> = {}): ThisComputer => ({ asOf: NOW, memory: 1_000, all: 40, claude: 20, hour: [], talks: [], ...more });
const minute = (ago: number, claude: number | null = 20, all = 40) => ({ at: NOW - ago * MINUTE, claude, all });

it('묶음은 주어진 차례로, 비면 뺀다. 상태를 모르는 대화는 쉬는 것과 함께 둔다', () => {
  const talks = [talk('a', { state: 'working' }), talk('b'), talk('c', { state: null })];
  expect(counts(talks, ['waiting', 'working', 'idle'])).toEqual([{ group: 'working', n: 1 }, { group: 'idle', n: 2 }]);
  expect(talksIn(talks, 'idle').map((t) => t.sessionId)).toEqual(['b', 'c']);
});

it('세 시간 넘게 쉬는 대화만 메모리를 더한다', () => {
  const since = NOW - 180 * MINUTE;
  const given = value({ talks: [
    talk('long', { since }), talk('soon', { since: since + 1 }), talk('busy', { since, state: 'working' }), talk('unknown', { since, memory: null }), talk('no-time', { since: null }),
  ] });
  const got = longResting(given);
  expect(inTrim(given)).toEqual(got); // 「다듬기」의 서버 쪽 기준과 같다
  expect([got.talks.map((t) => t.sessionId), got.memory]).toEqual([['long'], 100]);
});

it('잰 것만 더하고, 하나도 못 쟀으면 0 이라고 하지 않는다', () => {
  expect(sumOf([talk('a', { cpu: 3 }), talk('b', { cpu: null })], 'cpu')).toBe(3);
  expect(sumOf([talk('a', { cpu: null })], 'cpu')).toBeNull();
});

describe('지난 한 시간의 띠', () => {
  it('이어진 같은 상태를 묶고, 재지 않은 때는 비운다', () => {
    const hour = [minute(60), minute(59), minute(58), minute(30), minute(29)];
    const strips = stripsOf(talk('a', { path: ['idle', 'working', 'working', 'working', null] }), value({ hour }));
    expect(strips.map((s) => [s.state, s.minutes])).toEqual([['idle', 1], ['working', 2], ['working', 1]]);
    expect(strips[0].from).toBe(0);
    expect(strips[2].from).toBe(50);
  });
});

describe('지난 한 시간의 그림', () => {
  it('재지 않은 사이는 잇지 않고, 바쁜 때에도 꼭대기를 넘지 않는다', () => {
    const shape = hourShape(value({ hour: [minute(40), minute(39), minute(2, 50, 96)] }), 60);
    expect(shape.top).toBe(96);
    expect(shape.runs).toHaveLength(2);
    expect(shape.runs[1].all.startsWith('M96.67 0.00')).toBe(true);
  });

  it('Claude 의 몫을 모르면 그 선만 없다', () => {
    const [run] = hourShape(value({ hour: [minute(2, null)] }), 60).runs;
    expect([run.claude, run.edge]).toEqual([null, null]);
    expect(run.all).not.toBe('');
  });

  it('한 시간을 다 재지 못했으면 그렇다고 안다', () => {
    expect(isPartHour(value({ hour: [minute(20)] }))).toBe(true);
    expect(isPartHour(value({ hour: [minute(59)] }))).toBe(false);
  });
});
