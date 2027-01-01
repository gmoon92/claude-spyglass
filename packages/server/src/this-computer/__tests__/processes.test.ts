/** 프로세스 목록 읽기와 대화마다 더하기. 모두 지어낸 프로세스다. */
import { describe, expect, it } from 'bun:test';
import { aliveTalks, allNow, cpuNow, loadsOf, ownersOf, parseProcesses, type Reading } from '../processes';
import { parseStart, type RunningTalk } from '../running-talks';

const START = 'Fri Jan  1 09:00:00 2027';
const line = (pid: number, parent: number, used: string, name: string, pcpu = '0.0', start = START): string =>
  `${pid} ${parent}   ${pcpu} ${used}  1024 ${start}     ${name}`;
const talk = (pid: number, sessionId: string, start = START): RunningTalk => ({ pid, sessionId, startedAt: parseStart(start), state: 'working' });
const reading = (at: number, ...lines: string[]): Reading => ({ at, processes: parseProcesses(lines.join('\n')), cores: { busy: 0, idle: 0 } });

describe('parseProcesses', () => {
  it('빈칸이 든 이름과 긴 CPU 시간을 읽고, 모르는 줄은 건너뛴다', () => {
    const all = parseProcesses([line(10, 1, '61:02.50', 'Some Helper', '12.5'), 'garbage', line(11, 10, '1:00:01.00', 'java')].join('\n'));
    expect(all.get(10)).toEqual({ parent: 1, name: 'Some Helper', pcpu: 12.5, used: 3_662_500, memory: 1024 * 1024, startedAt: Date.UTC(2027, 0, 1, 9) });
    expect(all.get(11)?.used).toBe(3_601_000);
    expect(all.size).toBe(2);
  });

  it('판 번호가 이름인 실행 파일은 claude 로 적는다', () => {
    expect(parseProcesses(line(10, 1, '0:00.00', '9.8.7')).get(10)?.name).toBe('claude');
  });
});

describe('cpuNow', () => {
  const was = reading(0, line(10, 1, '0:10.00', 'java', '3.0'));

  it('지난번 뒤로 쓴 시간을 지난 시간으로 나눈다', () => {
    expect(cpuNow(reading(5_000, line(10, 1, '0:20.00', 'java', '3.0')), was)(10)).toBe(200);
  });

  it('그사이 켠 것과 번호가 다시 쓰인 것은 처음부터 센다', () => {
    const now = reading(5_000, line(10, 1, '0:05.00', 'node', '3.0', 'Fri Jan  1 09:30:00 2027'), line(11, 1, '0:02.50', 'bun'));
    expect(cpuNow(now, was)(10)).toBe(100);
    expect(cpuNow(now, was)(11)).toBe(50);
  });

  it.each([['지난번이 없으면', null, 5_000], ['너무 가까우면', was, 500], ['너무 멀면', was, 60_000]])('%s ps 가 준 몫을 쓴다', (_name, before, at) => {
    expect(cpuNow(reading(at, line(10, 1, '0:20.00', 'java', '3.0')), before)(10)).toBe(3);
  });
});

describe('allNow', () => {
  const at = (ms: number, busy: number, idle: number): Reading => ({ at: ms, processes: new Map(), cores: { busy, idle } });

  it('지난번 뒤로 코어가 일한 시간의 몫이다', () => {
    expect(allNow(at(5_000, 130, 1_010), at(0, 100, 1_000))).toBe(75);
  });

  it('견줄 지난번이 없거나 너무 멀면 null', () => {
    expect(allNow(at(5_000, 130, 1_010), null)).toBeNull();
    expect(allNow(at(60_000, 130, 1_010), at(0, 100, 1_000))).toBeNull();
  });
});

describe('대화마다 더하기', () => {
  const { processes } = reading(0,
    line(1, 0, '0:00.00', 'launchd'), line(10, 1, '0:00.00', '9.8.7', '10.0'), line(11, 10, '0:00.00', 'bash'),
    line(12, 11, '0:00.00', 'java', '50.0'), line(13, 11, '0:00.00', 'java', '30.0'),
    line(20, 11, '0:00.00', '9.8.7', '5.0'), line(21, 20, '0:00.00', 'bun', '7.0'), line(30, 1, '0:00.00', 'Mail', '9.0'));

  it('켠 것까지 더하고, 대화가 켠 다른 대화는 그 대화의 것으로만 센다', () => {
    const owners = ownersOf([talk(10, 'a'), talk(20, 'b')], processes);
    const loads = loadsOf(owners, processes, (pid) => processes.get(pid)!.pcpu);
    expect(loads.get('a')?.cpu).toBe(90);
    expect(loads.get('a')?.programs.map((p) => [p.name, p.count, p.cpu])).toEqual([['java', 2, 80], ['claude', 1, 10], ['bash', 1, 0]]);
    expect(loads.get('b')?.cpu).toBe(12);
    expect(owners.has(30)).toBe(false);
  });

  it('부모가 서로를 가리켜도 멈춘다', () => {
    const loop = parseProcesses([line(5, 6, '0:00.00', 'x'), line(6, 5, '0:00.00', 'y')].join('\n'));
    expect(ownersOf([], loop).size).toBe(0);
  });

  it('꺼진 대화와 번호만 같은 다른 프로그램은 뺀다', () => {
    const talks = [talk(10, 'a'), talk(99, 'gone'), talk(20, 'old', 'Thu Dec 31 09:00:00 2026')];
    expect(aliveTalks(talks, processes).map((t) => t.sessionId)).toEqual(['a']);
  });
});
