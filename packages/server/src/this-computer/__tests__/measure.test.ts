/** 도는 대화, 프로세스, 기록을 한 답으로 묶기. 모두 지어낸 값이다. */
import { expect, it } from 'bun:test';
import type { NamedTalkRow } from '../../routes/this-computer-talks';
import { ComputerMeter, type MeterDeps } from '../measure';
import type { Process } from '../processes';
import type { RunningTalk } from '../running-talks';

const proc = (parent: number, name: string, pcpu: number): Process => ({ parent, name, startedAt: 0, memory: 1_000, used: 0, pcpu });
const row = (sessionId: string, state: NamedTalkRow['state'] = null): NamedTalkRow => ({
  sessionId, name: `이름 ${sessionId}`, project: 'p', projectAliasNo: 1, aliasNo: 2, full: 0.4, basis: { max: 400_000, why: 'default' }, state, askedAt: 100, restedAt: 200, doing: 'a.md',
});
const talk = (pid: number, sessionId: string, state: RunningTalk['state']): RunningTalk => ({ pid, sessionId, startedAt: 0, state });
const MINUTE = 60_000;

function meter(over: Partial<MeterDeps> = {}) {
  let at = 10 * MINUTE;
  let reads = 0;
  const made = new ComputerMeter({
    talks: async () => [talk(10, 'quiet', 'idle'), talk(20, 'busy', 'working')],
    processes: async () => {
      reads += 1;
      return { at, cores: { busy: 0, idle: 0 }, processes: new Map([[10, proc(1, 'claude', 40)], [20, proc(1, 'claude', 20)], [21, proc(20, 'java', 100)], [30, proc(1, 'Mail', 40)]]) };
    },
    names: async (ids) => (ids ?? ['seen']).map((id) => row(id)),
    cores: 4, memory: 8_000, ...over,
  });
  return { measure: (next = at) => { at = next; return made.measure(next); }, reads: () => reads };
}

it('모든 코어를 100 으로 본 몫을 주고, 일하는 것을 먼저 세운다', async () => {
  const got = await meter().measure();
  expect([got.all, got.claude, got.memory]).toEqual([50, 40, 8_000]);
  expect(got.talks.map((t) => [t.sessionId, t.state, t.cpu, t.since, t.doing])).toEqual([['busy', 'working', 30, 100, 'a.md'], ['quiet', 'idle', 10, 200, null]]);
  expect(got.talks[0].programs.map((p) => p.name)).toEqual(['java', 'claude']);
});

it('기록이 나를 기다린다고 하면 그것을 따른다', async () => {
  const got = await meter({ names: async () => [row('busy', 'waiting')] }).measure();
  expect(got.talks.map((t) => [t.state, t.since])).toEqual([['waiting', 200]]);
});

it('도는 대화를 알 수 없으면 0 이 아니라 null 이고, 이름과 하는 일은 기록에서 준다', async () => {
  const got = await meter({ talks: async () => null, names: async (ids) => (ids === null ? [row('seen', 'working')] : []) }).measure();
  expect([got.all, got.claude]).toEqual([50, null]);
  expect(got.talks.map((t) => [t.sessionId, t.cpu, t.memory, t.doing])).toEqual([['seen', null, null, 'a.md']]);
});

it('프로세스를 못 읽으면 맥 전체의 값도 null 이고 지난 한 시간에 넣지 않는다', async () => {
  const got = await meter({ processes: async () => null }).measure();
  expect([got.all, got.claude, got.hour]).toEqual([null, null, []]);
});

it('도는 대화가 없으면 0 과 빈 목록', async () => {
  const got = await meter({ talks: async () => [], names: async () => [] }).measure();
  expect([got.claude, got.talks]).toEqual([0, []]);
});

it('잇달아 물으면 한 번만 잰다', async () => {
  const m = meter();
  await Promise.all([m.measure(), m.measure(), m.measure(10 * MINUTE + 1_000)]);
  expect(m.reads()).toBe(1);
  await m.measure(10 * MINUTE + 5_000);
  expect(m.reads()).toBe(2);
});

it('지난 한 시간은 1분마다 하나이고, 재지 않은 분은 없으며, 한 시간이 지나면 버린다', async () => {
  const m = meter();
  await m.measure();
  await m.measure(10 * MINUTE + 5_000);
  const later = await m.measure(13 * MINUTE);
  expect(later.hour.map((h) => h.at / MINUTE)).toEqual([10, 13]);
  expect(later.talks[0].path).toEqual(['working', 'working']);
  expect((await m.measure(71 * MINUTE)).hour.map((h) => h.at / MINUTE)).toEqual([13, 71]);
});

it('실패한 답은 들고 있지 않는다', async () => {
  let broken = true;
  const m = meter({ names: async () => { if (broken) throw new Error('busy'); return []; } });
  await expect(m.measure()).rejects.toThrow('busy');
  broken = false;
  expect((await m.measure(10 * MINUTE + 1)).talks).toEqual([]);
});
