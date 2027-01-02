/**
 * this-computer/measure.ts — 도는 대화, 프로세스, 기록을 한 답으로 묶는다
 *
 * 타이머가 없다. 화면이 물을 때만 재므로 패널을 닫으면 아무것도 돌지 않는다. 창 여럿이 함께 물으면 한 번만 잰다.
 * 기록으로 본 「나를 기다림」이 먼저다 — Claude Code 는 허락 창이 떠 있어도 일하는 중으로 적을 수 있다.
 *   그래서 허락한 뒤 도구가 끝날 때까지는 기다리는 것으로 남는다(storage session-state.ts 의 한계와 같다).
 *
 * 호출 흐름: api.ts(GET /api/this-computer) → routes/this-computer.ts → ComputerMeter.measure
 */
import { availableParallelism, totalmem } from 'node:os';
import type { ComputerTalk, ComputerTalkState, ThisComputer } from '@spyglass/types';
import type { NamedTalkRow } from '../routes/this-computer-talks';
import { Hour } from './hour';
import { aliveTalks, allNow, byLoad, cpuNow, loadsOf, ownersOf, type Reading } from './processes';
import type { RunningTalk } from './running-talks';

/** 이 안에 다시 물으면 방금 잰 것을 준다. 화면은 10초마다, 다른 앱을 쓰는 중에는 30초마다 묻는다. */
const FRESH_MS = 3_000;

export interface MeterDeps {
  talks: () => Promise<RunningTalk[] | null>;
  processes: () => Promise<Reading | null>;
  /** ids 가 null 이면 기록으로 보아 열린 대화. */
  names: (ids: string[] | null) => Promise<NamedTalkRow[]>;
  cores?: number;
  memory?: number;
}

const ORDER: ReadonlyArray<ComputerTalkState | null> = ['working', 'waiting', 'idle', null];
const byState = (a: ComputerTalk, b: ComputerTalk): number => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || byLoad(a, b);

/** 한 대화를 창 둘에서 열 수 있다. 하나라도 일하면 일하는 중이다. */
function statesOf(talks: readonly RunningTalk[]): Map<string, ComputerTalkState | null> {
  const states = new Map<string, ComputerTalkState | null>();
  for (const { sessionId, state } of talks) {
    const held = states.get(sessionId) ?? null;
    states.set(sessionId, ORDER.indexOf(state) < ORDER.indexOf(held) ? state : held);
  }
  return states;
}

export class ComputerMeter {
  private before: Reading | null = null;
  private last: { at: number; answer: Promise<ThisComputer> } | null = null;
  private readonly hour = new Hour();

  constructor(private readonly deps: MeterDeps) {}

  measure(now: number = Date.now()): Promise<ThisComputer> {
    if (this.last && now - this.last.at < FRESH_MS) return this.last.answer;
    const mine = { at: now, answer: this.read() };
    this.last = mine;
    mine.answer.catch(() => { if (this.last === mine) this.last = null; });
    return mine.answer;
  }

  private async read(): Promise<ThisComputer> {
    const { talks: readTalks, processes: readProcesses, names, cores = availableParallelism(), memory = totalmem() } = this.deps;
    // 차례를 지킨다 — 대화를 나중에 읽으면 그사이 켠 대화가 목록에 없는 프로세스를 가리킨다.
    const written = await readTalks();
    const reading = await readProcesses();
    const alive = written && reading ? aliveTalks(written, reading.processes) : null;
    const share = reading && cpuNow(reading, this.before);
    const shareOf = (pid: number): number => (share ? share(pid) / cores : 0);
    const loads = alive && reading ? loadsOf(ownersOf(alive, reading.processes), reading.processes, shareOf) : null;
    // 처음 묻는 때에는 견줄 것이 없어 프로세스를 더한다.
    const used = reading && (allNow(reading, this.before) ?? sum([...reading.processes.keys()].map(shareOf)));
    if (reading) this.before = reading;

    const states = statesOf(alive ?? []);
    const rows = await names(alive && [...states.keys()]);
    const talks = rows.map((row): ComputerTalk => {
      const { sessionId, name, project, projectAliasNo, aliasNo, full, basis } = row;
      const state = row.state === 'waiting' ? 'waiting' : states.get(sessionId) ?? row.state;
      const load = loads?.get(sessionId);
      return {
        sessionId, name, project, projectAliasNo, aliasNo, full, basis, state,
        since: state === 'working' ? row.askedAt : row.restedAt, doing: state === 'working' ? row.doing : null,
        cpu: load ? round(load.cpu) : null, memory: load?.memory ?? null,
        programs: (load?.programs ?? []).map((p) => ({ ...p, cpu: round(p.cpu) })), path: [],
      };
    });

    const all = used === null ? null : round(Math.min(100, used));
    const claude = loads && round(Math.min(all ?? 100, sum([...loads.values()].map((l) => l.cpu))));
    const asOf = reading?.at ?? Date.now();
    if (all !== null) this.hour.add(asOf, { all, claude, states: new Map(talks.map((t) => [t.sessionId, t.state])) });
    return {
      asOf, memory, all, claude, hour: this.hour.values().map((m) => ({ ...m, all: round(m.all), claude: m.claude === null ? null : round(m.claude) })),
      talks: talks.map((t) => ({ ...t, path: this.hour.pathOf(t.sessionId) })).sort(byState),
    };
  }
}

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);
const round = (n: number): number => Math.round(n * 10) / 10;
