/** 물어 둔 채 꺼진 대화(this-computer/closed-talks.ts). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createEvent, getNow, runMigrations } from '@spyglass/storage';
import { readAlertFacts } from '../../alerts/facts';
import { closedSince, withoutClosedTalks } from '../closed-talks';
import type { Process, Reading } from '../processes';
import type { RunningTalk } from '../running-talks';

const MIN = 60_000;
const NOW = 10_000 * MIN;
const OPENED = NOW - 300 * MIN;
const ASKED = NOW - 120 * MIN;
let db: Database;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'shop', 0)");
  createEvent(db, { event_id: 'e1', event_type: 'PermissionRequest', session_id: 's1', timestamp: ASKED, payload: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rm -r out' } }) });
});
afterEach(() => db.close());

const file = (pid: number, sessionId = 's1', startedAt = OPENED): RunningTalk => ({ pid, sessionId, startedAt, state: 'waiting' });
const running = (...list: Array<[pid: number, startedAt: number]>): Reading => ({
  at: NOW, cores: { busy: 0, idle: 0 },
  processes: new Map(list.map(([pid, startedAt]) => [pid, { parent: 1, name: 'claude', startedAt, memory: 0, used: 0, pcpu: 0 } satisfies Process])),
});
/** 감시가 한 번 본 뒤에 남은 물음: 알림이 보는 것과 「오늘」이 보는 것. */
async function left(talks: RunningTalk[] | null, processes: Reading | null): Promise<[number, number]> {
  const facts = await withoutClosedTalks(db, readAlertFacts(db, NOW), { talks: async () => talks, processes: async () => processes });
  return [facts.asks.length, getNow(db, { now: NOW, since: NOW }).waiting.length];
}

describe('꺼진 것이 확실하면 뺀다', () => {
  it('적힌 프로세스가 없다', async () => {
    expect(await left([file(10)], running([11, OPENED]))).toEqual([0, 0]);
  });
  it('컴퓨터를 다시 켜 같은 번호를 물은 뒤에 시작한 프로그램이 쓴다', async () => {
    expect(await left([file(10)], running([10, NOW - 5 * MIN]))).toEqual([0, 0]);
  });
});

describe('확실하지 않으면 둔다', () => {
  it.each<[string, RunningTalk[] | null, Reading | null]>([
    ['켜져 있다', [file(10)], running([10, OPENED])],
    ['꺼진 창이 있어도 다른 창에서 켜져 있다', [file(10), file(11)], running([11, OPENED])],
    ['적힌 파일이 없다', [file(10, 'other')], running([10, OPENED])],
    ['시작한 때가 어긋나지만 묻기 전부터 켜져 있다', [file(10)], running([10, OPENED - 9 * 60 * MIN])],
    ['파일을 읽지 못한다', null, running([11, OPENED])],
    ['프로세스를 읽지 못한다', [file(10)], null],
  ])('%s', async (_, talks, processes) => {
    expect(await left(talks, processes)).toEqual([1, 1]);
  });
});

it('물음이 없으면 프로세스를 읽지 않는다', async () => {
  const facts = { ...readAlertFacts(db, NOW), asks: [] };
  const unused = () => Promise.reject(new Error('unused'));
  expect(await withoutClosedTalks(db, facts, { talks: unused, processes: unused })).toBe(facts);
});

describe('잰 답에 없는 대화', () => {
  const measured = (claude: number | null, ...ids: string[]) => ({ asOf: NOW, claude, talks: ids.map((sessionId) => ({ sessionId })) as never });
  const closed = (written: RunningTalk[] | null, computer: Parameters<typeof closedSince>[2]) => [...closedSince(['s1'], written, computer)];
  it('파일이 있는데 잰 대화에 없으면 꺼졌다', () => expect(closed([file(10)], measured(0))).toEqual(['s1']));
  it('켜졌거나, 재지 못했거나, 파일이 없거나, 잰 뒤에 켰으면 꺼졌다고 하지 않는다', () => {
    expect(closed([file(10)], measured(3, 's1'))).toEqual([]);
    expect([closed([file(10)], null), closed([file(10)], measured(null)), closed(null, measured(0))]).toEqual([[], [], []]);
    expect(closed([file(10, 's2')], measured(0))).toEqual([]);
    expect(closed([file(10), file(12, 's1', NOW + 1)], measured(0))).toEqual([]);
  });
});
