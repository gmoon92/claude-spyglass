/**
 * 「또」의 목록과 상세 — 까닭이 같은 것이 한 줄이 되는가, 금 앞뒤를 맞게 세는가, 비밀번호와 키가 나가지 않는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import type { AgainRow } from '@spyglass/types';
import { runMigrations } from '../migrator';
import { getAgainOne } from '../queries/again/one';
import { getAgain } from '../queries/again/read';
import { countSaid } from '../queries/again/said';
import { countWalls } from '../queries/again/walls';
import { createEvent } from '../queries/event';
import { FIND_RECOUNT } from '../queries/find-texts';
import { putAway } from '../queries/now-away';
import { createRequest } from '../queries/request/write';
import { drainRecountQueue } from '../queries/usage/recount-queue';

const HOUR = 3_600_000;
const NOW = new Date(2026, 11, 30, 15).getTime();
/** n 일 전 한낮. */
const ago = (n: number): number => new Date(2026, 11, 30 - n, 12).getTime();
const SED = 'Exit code 1\nsed: illegal option -- z';
const GLOB = 'Exit code 1\nzsh: no matches found: ';
const FAKE_KEY = `sk-ant-api03-${'Zq7'.repeat(12)}`;

let db: Database;
let seq = 0;
beforeEach(() => {
  seq = 0;
  db = new Database(':memory:');
  runMigrations(db);
  // 이레 넘게 쓴 사람
  createEvent(db, { event_id: 'old', event_type: 'Stop', session_id: 'z', timestamp: ago(29), payload: '{}' });
});
afterEach(() => db.close());

const fail = (session: string, at: number, error = SED, command = 'sed -z a.txt', tool = 'Bash'): void => createEvent(db, {
  event_id: `e${seq++}`, event_type: 'PostToolUseFailure', session_id: session, timestamp: at,
  payload: JSON.stringify({ tool_name: tool, error, tool_input: { command } }),
});
const ran = (session: string, at: number, command: string, event_type = 'tool'): void => {
  createRequest(db, {
    id: `r${seq++}`, session_id: session, turn_id: `${session}-t`, timestamp: at, type: 'tool_call', tool_name: 'Bash', event_type,
    payload: JSON.stringify({ tool_input: { command } }),
  });
};
/** 날마다 다른 대화에서 한 번씩. */
const failOn = (days: number[], error = SED): void => days.forEach((d) => fail(`s${d}`, ago(d), error));
const mark = (key: string, how: string, at: number, doc: string | null = '/w/p/CLAUDE.md', line: string | null = '줄 하나'): void => {
  db.query('INSERT INTO again_marks (key, copied_at, how, line, doc_path, found_at, exact) VALUES (?, ?, ?, ?, ?, ?, 1)').run(key, at, how, line, doc, doc && at);
};
const list = () => {
  while (!countWalls(db));
  return getAgain(db, NOW);
};
const only = (): AgainRow => {
  const { rows } = list();
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

describe('목록', () => {
  it('세 대화와 사흘을 넘은 것만 세운다. 깐 지 이레가 안 됐으면 대화만 본다', () => {
    failOn([0, 1]);
    fail('x', ago(0));
    expect(list().rows).toEqual([]);
    db.run("DELETE FROM claude_events WHERE event_id = 'old'");
    expect(only()).toMatchObject({ kind: 'stuck', talks: 3, days: 2, tool: 'Bash' });
  });

  it('이름은 마지막으로 나온 원문 그대로다. 숫자가 달라도 한 줄로 모이고, 키는 가린다', () => {
    const error = (port: number): string => `Exit code 7\ncurl: (7) Failed to connect to 10.0.0.${port} port 80${port} with ${FAKE_KEY}`;
    for (const d of [2, 1, 0]) fail(`s${d}`, ago(d), error(d));
    const { name, id } = only();
    expect(name).toStartWith('curl: (7) Failed to connect to 10.0.0.0 port 800 with ');
    expect(name).not.toContain('Zq7');
    expect(getAgainOne(db, id, NOW)!.kinds).toEqual([{ text: name, times: 3 }]);
  });

  it('까닭이 같으면 원문이 달라도 한 줄이고, 겹친 대화와 날을 두 번 세지 않는다', () => {
    for (const d of [0, 1, 2]) {
      fail(`s${d}`, ago(d), `${GLOB}*.ts`);
      fail(`s${d}`, ago(d) + 1, `${GLOB}--include=*.ts`);
    }
    const row = only();
    expect(row).toMatchObject({ id: 'w.no-glob-match', explain: 'no-glob-match', times: 6, talks: 3, days: 3, clear: 0 });
    expect(row.hits.slice(-4)).toEqual([0, 1, 1, 1]);
    const one = getAgainOne(db, row.id, NOW)!;
    expect(one.kinds.map((k) => k.times)).toEqual([3, 3]);
    expect(one.hits).toHaveLength(6);
    expect(one.ask).toBeNull();
  });

  it('치운 것은 away 로 간다', () => {
    failOn([0, 1, 2]);
    const { id, last } = only();
    putAway(db, { kind: 'wall', key: id, at: last });
    const { rows, away } = getAgain(db, NOW);
    expect([rows.length, away.map((r) => r.id)]).toEqual([0, [id]]);
  });

  it('한 종류의 가장 큰 칸을 모두 같이 쓴다', () => {
    failOn([0, 1, 2]);
    for (const s of ['a', 'b', 'c']) fail(s, ago(1));
    failOn([3, 4, 5], 'Exit code 2\ngrep: unmatched [ in pattern');
    expect(list().rows.map((r) => [r.top, Math.max(...r.hits)])).toEqual([[4, 4], [4, 1]]);
  });
});

describe('금', () => {
  const id = (): string => only().id;

  it('금 뒤로 안 나온 날을 세고, 14일이 비는 칸까지 그린다', () => {
    failOn([12, 11, 10]);
    mark(id(), 'copied', ago(5));
    expect(only()).toMatchObject({ door: 24, goal: 38, ahead: 14, clear: 5, stopped: false, door_at: { how: 'copied', line: '줄 하나', doc: { name: 'CLAUDE.md' } } });
  });

  it('금 뒤로 또 나오면 그날부터 다시 센다', () => {
    failOn([12, 11, 10, 2]);
    mark(id(), 'copied', ago(5));
    expect(only()).toMatchObject({ door: 24, goal: 41, clear: 2, stopped: false });
  });

  it('다시 나온 것은 대화가 아니라 횟수로 센다', () => {
    failOn([12, 11, 10, 2]);
    fail('s2', ago(2) + HOUR);
    mark(id(), 'copied', ago(5));
    const row = only();
    expect([row.back, row.hits[27]]).toEqual([2, 1]);
  });

  it('오늘 넣었으면 넣은 뒤에 나온 것만 다시 나온 것이다. 고른 날은 앞뒤를 모르므로 세지 않는다', () => {
    failOn([3, 2, 1]);
    fail('s0', ago(0) - HOUR);
    const key = id();
    mark(key, 'copied', ago(0));
    expect(only()).toMatchObject({ door: 29, clear: 0, back: 0 });
    fail('s0', ago(0) + HOUR);
    expect(only()).toMatchObject({ clear: 0, back: 1 });
    db.query("UPDATE again_marks SET how = 'picked'").run();
    expect(only().back).toBe(0);
  });

  it.each([[[20, 19, 18, 17, 16], false], [[21, 20, 19, 18, 17, 16], true]])('14일이 비어도 금 앞에 엿새는 나왔어야 멎은 것이다 — %p', (days, stopped) => {
    failOn(days);
    mark(id(), 'picked', ago(14));
    expect(only()).toMatchObject({ door: 15, goal: 29, ahead: 0, clear: 14, can_stop: stopped, stopped });
  });

  it('금이 30일보다 앞이면 칸은 없고 날은 남는다', () => {
    failOn([12, 11, 10]);
    mark(id(), 'copied', ago(40));
    expect(only()).toMatchObject({ door: null, goal: 33, door_at: { day: '2026-11-20' } });
  });

  it('부탁할 글을 복사한 뒤 바뀐 문서는 금이 아니라 물을 것이다', () => {
    failOn([3, 2, 1]);
    mark(id(), 'asked', ago(1), '/w/p/.claude/skills/tablekit/SKILL.md', null);
    expect(only()).toMatchObject({ door: null, door_at: null, copied: { line: null }, maybe: { doc: { name: 'tablekit' } } });
  });
});

describe('상세', () => {
  it('막힌 일과 그다음에 한 일, 통한 것을 읽고 비밀번호와 키는 내보내지 않는다', () => {
    for (const d of [2, 1, 0]) {
      ran(`s${d}`, ago(d) - 1000, `TOKEN=${FAKE_KEY} sed -z a.txt`, 'pre_tool');
      fail(`s${d}`, ago(d), `${SED}\nTOKEN=${FAKE_KEY}`, `TOKEN=${FAKE_KEY} sed -z a.txt`);
      ran(`s${d}`, ago(d) + 1000, 'ls', 'pre_tool');
      ran(`s${d}`, ago(d) + 2000, `TOKEN=${FAKE_KEY} sed -n a.txt`);
    }
    const one = getAgainOne(db, only().id, NOW)!;
    expect(one.hits.map((h) => [h.cell, h.sessionId, h.turnId, h.next?.did, h.next?.failed])).toEqual([[29, 's0', 's0-t', 'ls', true], [28, 's1', 's1-t', 'ls', true], [27, 's2', 's2-t', 'ls', true]]);
    expect(one.hits[0]!.did).toEndWith('sed -z a.txt');
    expect(one.ask!.cases).toHaveLength(3);
    expect(one.ask!.cases[0]!.line).toBe('sed: illegal option -- z');
    expect(one.ask!.worked.map((w) => w.n)).toEqual([1, 2, 3]);
    expect(JSON.stringify(one)).not.toContain('Zq7');
  });

  it('막힌 것과 함께 부른 것은 그다음에 한 일이 아니다. 묶음이 아직 안 끝났으면 막힌 때부터 본다', () => {
    const batchEnd = (session: string, at: number, agent_id?: string): void => createEvent(db, {
      event_id: `b${seq++}`, event_type: 'PostToolBatch', session_id: session, agent_id, timestamp: at, payload: '{"tool_calls":[]}',
    });
    for (const d of [0, 1, 2]) {
      fail(`s${d}`, ago(d));
      ran(`s${d}`, ago(d) + 100, 'sed -z 함께.txt');
      ran(`s${d}`, ago(d) + 200, 'sed -z 함께-둘.txt');
      ran(`s${d}`, ago(d) + 2000, 'sed -n a.txt');
    }
    batchEnd('s0', ago(0) + 300);
    batchEnd('s1', ago(1) + 50, 'other');
    batchEnd('s1', ago(1) + 300);
    const one = getAgainOne(db, only().id, NOW)!;
    expect(one.hits.map((h) => h.next?.did)).toEqual(['sed -n a.txt', 'sed -n a.txt', 'sed -z 함께.txt']);
    expect(one.ask!.worked.map((w) => w.did)).toEqual(['sed -n a.txt', 'sed -n a.txt', 'sed -z 함께.txt']);
  });

  it('부탁할 글은 서로 다른 대화의 새것 셋이고, 울타리는 글 안의 백틱보다 길다', () => {
    failOn([4, 3, 2, 1]);
    fail('s0', ago(0), SED, 'sed -z ```a```');
    fail('s0', ago(0) + 1, SED, 'sed -z b');
    const { ask } = getAgainOne(db, only().id, NOW)!;
    expect(ask!.cases.map((c) => c.day)).toEqual(['2026-12-30', '2026-12-29', '2026-12-28']);
    expect(ask!.cases[0]!.did).toBe('sed -z b');
    expect(ask!.fence).toBe('```');
    fail('s0', ago(0) + 2, SED, 'sed -z ```a```');
    while (!countWalls(db));
    expect(getAgainOne(db, only().id, NOW)!.ask!.fence).toBe('````');
  });

  it('내가 또 한 말은 센 수만큼 그 말을 찾는다', () => {
    db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', ${ago(5)})`);
    const say = (text: string, at: number): void => {
      const row = { session_id: 'a', turn_id: `t${seq}` };
      createRequest(db, { ...row, id: `p${seq++}`, timestamp: at, type: 'prompt', prompt_origin: 'human', preview: text });
      createRequest(db, { ...row, id: `p${seq++}`, timestamp: at + 1, type: 'response', preview: '부탁한 일을 마쳤습니다. 바뀐 곳은 두 군데입니다.' });
    };
    for (const d of [3, 2, 1]) {
      say('회의록 세 줄로 줄여 줘', ago(d));
      say(`${d}번째 표의 글꼴을 바꾸고 싶은데 어디를 보면 될까`.slice(d), ago(d) + HOUR);
    }
    say('회의록 세 줄로 줄여 줘', ago(1) + 2 * HOUR);
    drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
    countSaid(db, NOW);
    const row = list().rows.find((r) => r.name === '회의록 세 줄로 줄여 줘')!;
    expect(row).toMatchObject({ kind: 'said', tool: null, explain: null, times: 4, days: 3 });
    const one = getAgainOne(db, row.id, NOW)!;
    expect(one.hits.map((h) => [h.cell, h.text])).toEqual([28, 28, 27, 26].map((c) => [c, '회의록 세 줄로 줄여 줘']));
    expect(one).toMatchObject({ kinds: [], ask: null });
  });

  it('세어 둔 적이 없는 번호는 없다', () => {
    expect(getAgainOne(db, 'w.nothing', NOW)).toBeNull();
  });
});
