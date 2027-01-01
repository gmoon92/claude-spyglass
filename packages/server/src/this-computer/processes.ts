/**
 * this-computer/processes.ts — 프로세스 목록을 한 번 읽어 대화마다 더한다
 *
 * 환경 변수와 명령의 내용은 읽지 않는다 — 비밀값이 있을 수 있다. 이름도 comm 이 아니라 ucomm 이다.
 * comm 은 프로그램이 스스로 바꿀 수 있어 명령의 내용이 섞이지만, ucomm 은 커널이 적은 실행 파일의 이름이다.
 *
 * 쓴 몫은 지난번에 읽은 뒤로 쓴 CPU 시간으로 센다. ps 의 pcpu 는 지나온 것을 섞은 값이라 방금 무거워진 대화가 늦게 오른다.
 * 견줄 지난번이 없을 때만 pcpu 를 쓴다. 두 번 읽는 사이에 켜졌다 꺼진 명령은 세지 못한다 — ps 의 -S 도 그 시간을 주지 않는다.
 * 그래서 이 컴퓨터 전체가 쓰는 몫은 프로세스를 더하지 않고 코어의 시간으로 센다(커널의 몫도 여기에만 있다).
 */
import { cpus } from 'node:os';
import type { ComputerProgram } from '@spyglass/types';
import { parseStart, type RunningTalk } from './running-talks';

export interface Process {
  parent: number;
  name: string;
  startedAt: number;
  /** byte */
  memory: number;
  /** 켠 뒤로 쓴 CPU 시간(ms). */
  used: number;
  /** ps 가 준 몫. 코어 하나가 100 이다. */
  pcpu: number;
}
export type Processes = ReadonlyMap<number, Process>;
/** 모든 코어가 켠 뒤로 일한 시간과 쉰 시간(ms). */
export interface CoreTime { busy: number; idle: number }
export interface Reading { at: number; processes: Processes; cores: CoreTime }

const PS = ['/bin/ps', '-Axo', 'pid=,ppid=,pcpu=,time=,rss=,lstart=,ucomm='];
const LINE = /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+([\d:.-]+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.+?)\s*$/;
/** 두 쪽 모두 초까지만 적는다. */
const SAME_START_MS = 1_000;
/** 너무 가까우면 CPU 시간의 눈금(0.01초)이 크게 보이고, 너무 멀면 지금의 값이 아니다. */
const COMPARE_MIN_MS = 1_000;
const COMPARE_MAX_MS = 30_000;
/** Claude Code 의 실행 파일은 이름이 판 번호다. */
const nameOf = (file: string): string => (/^\d+\.\d+\.\d+/.test(file) ? 'claude' : file);
/** `분:초.00`, 또는 `시:분:초`. */
const parseUsed = (text: string): number => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;

export function parseProcesses(text: string): Map<number, Process> {
  const all = new Map<number, Process>();
  for (const line of text.split('\n')) {
    const m = LINE.exec(line);
    if (m) {
      all.set(Number(m[1]), {
        parent: Number(m[2]), pcpu: Number(m[3]), used: parseUsed(m[4]) || 0, memory: Number(m[5]) * 1024, startedAt: parseStart(m[6]), name: nameOf(m[7]),
      });
    }
  }
  return all;
}

function readCores(): CoreTime {
  const sum: CoreTime = { busy: 0, idle: 0 };
  for (const { times } of cpus()) {
    sum.idle += times.idle;
    sum.busy += times.user + times.nice + times.sys + times.irq;
  }
  return sum;
}

/** 읽지 못하면 null. */
export async function readProcesses(): Promise<Reading | null> {
  try {
    const ps = Bun.spawn(PS, { env: { LC_ALL: 'C', TZ: 'UTC' }, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 5_000 });
    const processes = parseProcesses(await new Response(ps.stdout).text());
    return (await ps.exited) === 0 && processes.size > 0 ? { at: Date.now(), processes, cores: readCores() } : null;
  } catch { return null; }
}

const isComparable = (ms: number): boolean => ms >= COMPARE_MIN_MS && ms <= COMPARE_MAX_MS;

/** 이 컴퓨터가 쓰는 몫(0~100). 견줄 지난번이 없으면 null. */
export function allNow({ at, cores }: Reading, before: Reading | null): number | null {
  if (!before || !isComparable(at - before.at)) return null;
  const busy = cores.busy - before.cores.busy;
  const whole = busy + cores.idle - before.cores.idle;
  return whole > 0 ? (busy / whole) * 100 : null;
}

/** 프로세스마다 지금 쓰는 몫. 코어 하나가 100 이다. */
export function cpuNow({ at, processes }: Reading, before: Reading | null): (pid: number) => number {
  const ms = before ? at - before.at : 0;
  return (pid) => {
    const p = processes.get(pid);
    if (!p) return 0;
    if (!before || !isComparable(ms)) return p.pcpu;
    const was = before.processes.get(pid);
    return (Math.max(0, p.used - (was?.startedAt === p.startedAt ? was.used : 0)) / ms) * 100;
  };
}

/** 적힌 것 가운데 정말 살아 있는 대화. 번호가 같아도 시작한 때가 다르면 다른 프로그램이다. */
export const aliveTalks = (talks: readonly RunningTalk[], processes: Processes): RunningTalk[] => talks.filter((t) => {
  const p = processes.get(t.pid);
  return p !== undefined && Math.abs(p.startedAt - t.startedAt) <= SAME_START_MS;
});

/** 프로세스마다 그것을 켠 대화. 대화가 켠 다른 대화는 그 대화의 것으로만 센다. */
export function ownersOf(talks: readonly RunningTalk[], processes: Processes): Map<number, string> {
  const owners = new Map<number, string | null>(talks.map((t) => [t.pid, t.sessionId]));
  for (const pid of processes.keys()) {
    const climbed: number[] = [];
    let at = pid;
    while (!owners.has(at) && processes.has(at)) {
      owners.set(at, null); // 부모가 서로를 가리켜도 멈춘다
      climbed.push(at);
      at = processes.get(at)!.parent;
    }
    for (const p of climbed) owners.set(p, owners.get(at) ?? null);
  }
  return new Map([...owners].filter((o): o is [number, string] => o[1] !== null));
}

export interface Load { cpu: number; memory: number; programs: ComputerProgram[] }

/** 대화마다 켠 것을 모두 더한다. cpu 는 이 컴퓨터를 100 으로 본 몫이다. */
export function loadsOf(owners: ReadonlyMap<number, string>, processes: Processes, shareOf: (pid: number) => number): Map<string, Load> {
  const loads = new Map<string, Load>();
  for (const [pid, sessionId] of owners) {
    const p = processes.get(pid);
    if (!p) continue;
    const load = loads.get(sessionId) ?? { cpu: 0, memory: 0, programs: [] };
    loads.set(sessionId, load);
    let program = load.programs.find((x) => x.name === p.name);
    if (!program) load.programs.push(program = { name: p.name, count: 0, cpu: 0, memory: 0 });
    program.count += 1;
    for (const sum of [load, program]) { sum.cpu += shareOf(pid); sum.memory += p.memory; }
  }
  for (const load of loads.values()) load.programs.sort(byLoad);
  return loads;
}

export const byLoad = (a: { cpu: number | null; memory: number | null }, b: { cpu: number | null; memory: number | null }): number =>
  (b.cpu ?? 0) - (a.cpu ?? 0) || (b.memory ?? 0) - (a.memory ?? 0);
