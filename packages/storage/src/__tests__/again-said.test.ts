/**
 * 내가 또 한 말 세기 — 다시 묶어도 같은 줄로 남는가, 옛 말이 지워진 뒤 한 번 더 한 말을 놓치지 않는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { AGAIN_ASK_OPENERS } from '@spyglass/types';
import { runMigrations } from '../migrator';
import { countSaid } from '../queries/again/said';
import { FIND_RECOUNT } from '../queries/find-texts';
import { putAway, putAwayKeys } from '../queries/now-away';
import { getRepeats } from '../queries/repeats';
import { createRequest } from '../queries/request/write';
import { deleteOldData } from '../queries/session/retention';
import { drainRecountQueue } from '../queries/usage/recount-queue';

const T = new Date(2026, 11, 20, 12).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ASK = '회의록 세 줄로 줄여 줘';

let db: Database;
let seq = 0;
let clock = T + 100 * DAY;
beforeEach(() => {
  seq = 0;
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', ${T}), ('b', 'p', ${T})`);
});
afterEach(() => db.close());

const say = (text: string, at: number, session = 'a'): void => {
  const id = `p${seq++}`;
  const row = { session_id: session, turn_id: id };
  createRequest(db, { ...row, id, timestamp: at, type: 'prompt', prompt_origin: 'human', preview: text });
  createRequest(db, { ...row, id: `${id}-a`, timestamp: at + 1, type: 'response', preview: '부탁한 일을 마쳤습니다. 바뀐 곳은 두 군데입니다.' });
};
/** 지난번에서 한 시간이 지난 뒤에 센다. */
const count = (): void => {
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  countSaid(db, clock += HOUR);
};
const groups = () => db.query("SELECT key, text FROM again_groups WHERE kind = 'said' ORDER BY id").all() as Array<{ key: string; text: string | null }>;
const days = () => db.query('SELECT day, session_id, n FROM again_days ORDER BY day, session_id').values();
const thrice = (text = ASK): void => { for (let i = 0; i < 3; i++) say(text, T + i * DAY); };

describe('내가 또 한 말', () => {
  it('날과 대화마다 번 수를 적고, 다시 묶으면 새 수로 바꾼다', () => {
    thrice();
    say(ASK, T + HOUR);
    say(ASK, T + DAY + HOUR, 'b');
    count();
    expect(groups()).toHaveLength(1);
    expect(days()).toEqual([['2026-12-20', 'a', 2], ['2026-12-21', 'a', 1], ['2026-12-21', 'b', 1], ['2026-12-22', 'a', 1]]);
    db.run("DELETE FROM requests WHERE id = 'p2'");
    say('배포 결과를 표로 알려 줘', T + 3 * DAY);
    count();
    expect(days()).toEqual([['2026-12-20', 'a', 2], ['2026-12-21', 'a', 1], ['2026-12-21', 'b', 1]]);
  });

  it('새 말이 와도 한 시간 안에는 다시 묶지 않는다', () => {
    thrice();
    count();
    say(ASK, T + 3 * DAY);
    drainRecountQueue(db, [FIND_RECOUNT], 10_000, () => {});
    countSaid(db, clock + HOUR - 1);
    expect(days()).toHaveLength(3);
    countSaid(db, clock + HOUR);
    expect(days()).toHaveLength(4);
  });

  it('비슷한 새 말이 더 많아져 대표가 바뀌어도 열쇠는 그대로다', () => {
    thrice();
    count();
    const { key } = groups()[0]!;
    for (let i = 3; i < 8; i++) say('회의록 세 줄로 짧게 줄여 줘', T + i * DAY);
    count();
    expect(groups()).toEqual([{ key, text: '회의록 세 줄로 짧게 줄여 줘' }]);
    expect(days()).toHaveLength(8);
  });

  it('옛 말이 지워진 뒤 한 번만 또 해도 같은 줄에 더하고, 앞의 수는 남는다', () => {
    thrice();
    count();
    say('회의록 세 줄로 또 줄여 줘', T + 40 * DAY);
    say('로그인 화면 색을 파랗게', T + 40 * DAY);
    deleteOldData(db, T + 30 * DAY);
    expect(groups()[0]!.text).toBeNull();
    count();
    expect(groups().map((g) => g.text)).toEqual(['회의록 세 줄로 또 줄여 줘']);
    expect(days().map(([day]) => day)).toEqual(['2026-12-20', '2026-12-21', '2026-12-22', '2027-01-29']);
  });

  it('다른 가운데 말로 뺀 것을 이 묶음의 열쇠로 바꿔 적는다', () => {
    thrice();
    count();
    const { key } = groups()[0]!;
    for (let i = 3; i < 8; i++) say('회의록 세 줄로 짧게 줄여 줘', T + i * DAY);
    drainRecountQueue(db, [FIND_RECOUNT], 10_000, () => {});
    const shown = getRepeats(db)[0]!.key;
    expect(shown).not.toBe(key);
    putAway(db, { kind: 'repeat', key: shown, at: T });
    count();
    expect(putAwayKeys(db, 'repeat')).toEqual([key]);
  });

  it('복사한 부탁할 글을 붙여 넣은 것은 세지 않는다', () => {
    thrice(`${AGAIN_ASK_OPENERS[0]}\n\n회의록 도구에서 막혔어`);
    count();
    expect(groups()).toEqual([]);
  });
});
