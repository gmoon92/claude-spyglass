/** this-computer/hour.ts — 지난 한 시간을 1분마다 하나로 모아 메모리에만 둔다. 기록에 쓰지 않는다. */
import type { ComputerTalkState, ThisComputer } from '@spyglass/types';

const MINUTE_MS = 60_000;
const MINUTES = 60;

type States = ReadonlyMap<string, ComputerTalkState | null>;
interface Minute { at: number; count: number; all: number; claude: number; claudeCount: number; states: Map<string, ComputerTalkState | null> }

export class Hour {
  private minutes: Minute[] = [];

  add(now: number, { all, claude, states }: { all: number; claude: number | null; states: States }): void {
    const at = now - (now % MINUTE_MS);
    this.minutes = this.minutes.filter((m) => m.at > at - MINUTES * MINUTE_MS && m.at <= at);
    let minute = this.minutes.at(-1);
    if (minute?.at !== at) this.minutes.push(minute = { at, count: 0, all: 0, claude: 0, claudeCount: 0, states: new Map() });
    minute.count += 1;
    minute.all += all;
    if (claude !== null) { minute.claude += claude; minute.claudeCount += 1; }
    for (const [id, state] of states) minute.states.set(id, state);
  }

  values(): ThisComputer['hour'] {
    return this.minutes.map((m) => ({ at: m.at, all: m.all / m.count, claude: m.claudeCount > 0 ? m.claude / m.claudeCount : null }));
  }

  pathOf(sessionId: string): Array<ComputerTalkState | null> {
    return this.minutes.map((m) => m.states.get(sessionId) ?? null);
  }
}
