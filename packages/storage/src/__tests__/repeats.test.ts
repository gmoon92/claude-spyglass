/**
 * 되풀이한 부탁(GET /api/repeats 의 조회) — 여러 날에 비슷하게 한 말만 묶고, 그 턴에서 불린 스킬을 붙이는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { generateKey } from '../crypto';
import { runMigrations } from '../migrator';
import { FIND_RECOUNT } from '../queries/find-texts';
import { putAway } from '../queries/now-away';
import { getRepeats } from '../queries/repeats';
import { createRequest } from '../queries/request/write';
import { deleteOldData } from '../queries/session/retention';
import { drainRecountQueue } from '../queries/usage/recount-queue';
import { resetEncryptionRuntime } from '../runtime/encryption';

let db: Database;
let seq = 0;
beforeEach(() => {
  seq = 0;
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at, hub_role) VALUES ('mine', 'p', 1, NULL), ('script', 'p', 1, NULL), ('worker', 'p', 1, 'worker')`);
});
afterEach(() => db.close());

const T = new Date(2026, 11, 20, 12).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 말 하나와 그 턴에서 불린 스킬. 턴의 이름은 id 와 같다. */
const say = (preview: string, at: number, { skills = [], session = 'mine' }: { skills?: string[]; session?: string } = {}): string => {
  const id = `p${seq++}`;
  createRequest(db, { id, session_id: session, turn_id: id, timestamp: at, type: 'prompt', prompt_origin: 'human', preview });
  skills.forEach((tool_detail, i) => createRequest(db, {
    id: `${id}-s${i}`, session_id: session, turn_id: id, timestamp: at + 1, type: 'tool_call', event_type: 'tool', tool_name: 'Skill', tool_detail,
  }));
  return id;
};
const repeats = () => {
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  return getRepeats(db);
};
const texts = (): string[][] => repeats().map((r) => r.asks.map((a) => a.text));

describe('묶기', () => {
  it('이틀 이상, 세 번 이상 비슷하게 한 말을 한 그대로 새것부터 준다', () => {
    say('회의록 세 줄로 줄여 줘', T);
    say('로그인 화면 색을 파랗게', T + 1);
    say('회의록 세줄로 줄여줘!', T + HOUR);
    expect(texts()).toEqual([]);
    say('이 회의록도 세 줄로 줄여 줘', T + DAY);
    expect(repeats()).toMatchObject([{
      count: 3, days: 2, doc: null, missed: 0,
      asks: [
        { at: T + DAY, sessionId: 'mine', turnId: 'p3', text: '이 회의록도 세 줄로 줄여 줘', called: false },
        { text: '회의록 세줄로 줄여줘!' }, { text: '회의록 세 줄로 줄여 줘' },
      ],
    }]);
  });

  it('같은 날에만 한 말은 몇 번이든 묶지 않는다', () => {
    for (let i = 0; i < 5; i++) say('회의록 세 줄로 줄여 줘', T + i * HOUR);
    expect(texts()).toEqual([]);
  });

  it('10분 안에 똑같이 또 친 것은 한 번이다', () => {
    for (const at of [T, T + 60_000, T + DAY]) say('회의록 세 줄로 줄여 줘', at);
    expect(texts()).toEqual([]);
    say('회의록 세 줄로 줄여 줘', T + DAY + HOUR);
    expect(repeats()[0]!.count).toBe(3);
  });

  it('많이 한 부탁부터 준다', () => {
    for (let i = 0; i < 3; i++) say('배포 결과를 표로 알려 줘', T + i * DAY + HOUR);
    for (let i = 0; i < 4; i++) say('회의록 세 줄로 줄여 줘', T + i * DAY);
    expect(repeats().map((r) => r.count)).toEqual([4, 3]);
  });
});

describe('부탁이 아닌 것', () => {
  const thrice = (text: string, o = {}): void => { for (let i = 0; i < 3; i++) say(text, T + i * DAY, o); };

  it.each(['응 그렇게 진행해', '추천대로 해 줘', '계속 진행해줘', 'yes, go ahead please', '/commit 나눠서 올려 줘', 'https://example.com/a/b'])('%s', (text) => {
    thrice(text);
    expect(texts()).toEqual([]);
  });

  it('워커가 받은 말과 스크립트가 넣은 말은 넣지 않는다', () => {
    db.run(`INSERT INTO proxy_requests (id, timestamp, method, path, session_id, client_user_agent)
      VALUES ('x', ?, 'POST', '/v1/messages', 'script', 'claude-cli/2.1 (external, sdk-cli)')`, [T]);
    thrice('회의록 세 줄로 줄여 줘', { session: 'worker' });
    thrice('회의록 세 줄로 줄여 줘', { session: 'script' });
    expect(texts()).toEqual([]);
  });

  it('긴 클래스 이름이 같은 것으로는 묶지 않는다. 제품 이름은 낱말로 본다', () => {
    ['OrderPaymentRetryPolicy 로 가자', '아니 OrderPaymentRetryPolicy 는 빼', 'OrderPaymentRetryPolicy 가 왜 필요해'].forEach((t, i) => say(t, T + i * DAY));
    expect(texts()).toEqual([]);
    ['IntelliJ 켜 봐', 'IntelliJ 좀 켜 봐', 'IntelliJ 켜 봐 지금'].forEach((t, i) => say(t, T + i * DAY + HOUR));
    expect(repeats().map((r) => r.count)).toEqual([3]);
  });

  it('붙여 넣은 글이 같은 것으로는 묶지 않는다', () => {
    const paste = '<pasted_content id="a1">서버 시작 로그 첫 줄과 둘째 줄</pasted_content id="a1">';
    ['왜 느린지 찾아 줘', '표로 정리해 볼래', '영어로 옮겨 놓자'].forEach((t, i) => say(`${t} ${paste}`, T + i * DAY));
    expect(texts()).toEqual([]);
  });
});

describe('맡은 문서', () => {
  const ask = (i: number, skills: string[] = []): string => say('변경한 것 나눠서 커밋해 줘', T + i * DAY, { skills });

  it('가장 많이 불린 스킬을 붙이고, 그 자리에서 불리지 않은 수를 센다', () => {
    ask(0, ['commit', 'push']);
    ask(1);
    ask(2, ['commit']);
    const [r] = repeats();
    expect(r).toMatchObject({ doc: { kind: 'skill', name: 'commit' }, missed: 1 });
    expect(r!.asks.map((a) => a.called)).toEqual([true, false, true]);
  });

  it('넷 가운데 한 번 불린 스킬은 이 부탁의 문서로 보지 않는다', () => {
    for (let i = 0; i < 4; i++) ask(i, i === 0 ? ['weather'] : []);
    expect(repeats()).toMatchObject([{ doc: null, missed: 0 }]);
  });
});

describe('이건 아님', () => {
  it('뺀 묶음은 같은 말을 또 해도 나오지 않는다', () => {
    for (let i = 0; i < 3; i++) say('회의록 세 줄로 줄여 줘', T + i * DAY);
    putAway(db, { kind: 'repeat', key: repeats()[0]!.key, at: T + 3 * DAY });
    expect(texts()).toEqual([]);
    for (let i = 4; i < 7; i++) say('회의록 세 줄로 짧게 줄여 줘', T + i * DAY);
    expect(texts()).toEqual([]);
  });

  it('그 말의 기록이 기한이 지나 모두 지워져도 다시 나오지 않는다. 다른 부탁은 나온다', () => {
    for (let i = 0; i < 3; i++) say('회의록 세 줄로 줄여 줘', T + i * DAY);
    putAway(db, { kind: 'repeat', key: repeats()[0]!.key, at: T + 3 * DAY });
    for (let i = 40; i < 43; i++) {
      say('이 회의록도 세 줄로 줄여 줘', T + i * DAY);
      say('배포 결과를 표로 알려 줘', T + i * DAY);
    }
    deleteOldData(db, T + 30 * DAY);
    expect(repeats().map((r) => r.asks[0]!.text)).toEqual(['배포 결과를 표로 알려 줘']);
  });

  it('비슷한 다른 부탁까지 빼지 않는다', () => {
    for (let i = 0; i < 4; i++) say('회의록 세 줄로 줄여 줘', T + i * DAY);
    for (let i = 0; i < 3; i++) say('배포 결과 세 줄로 줄여 줘', T + i * DAY);
    const two = repeats();
    expect(two).toHaveLength(2);
    for (const [i, r] of two.entries()) {
      db.run('DELETE FROM put_away');
      putAway(db, { kind: 'repeat', key: r.key, at: T });
      expect(texts()).toEqual([two[1 - i]!.asks.map((a) => a.text)]);
    }
  });

  it('긴 말도 알아본다. 열쇠에는 말의 글이 없고 200자를 넘지 않는다', () => {
    const long = Array.from({ length: 24 }, (_, i) => `항목${String.fromCharCode(0xac00 + i * 97)}${i}`).join(' ');
    for (let i = 0; i < 3; i++) say(long, T + i * DAY);
    const { key } = repeats()[0]!;
    expect(key).toMatch(/^[\w.-]{1,200}$/);
    putAway(db, { kind: 'repeat', key, at: T });
    expect(texts()).toEqual([]);
  });
});

describe('암호', () => {
  const saved = { on: process.env.SPYGLASS_ENCRYPTION, key: process.env.SPYGLASS_ENCRYPTION_KEY };
  const set = (name: string, v: string | undefined): void => { if (v === undefined) delete process.env[name]; else process.env[name] = v; };
  const turn = (on: string | undefined, key: string | undefined): void => {
    set('SPYGLASS_ENCRYPTION', on);
    set('SPYGLASS_ENCRYPTION_KEY', key);
    resetEncryptionRuntime();
  };
  afterEach(() => turn(saved.on, saved.key));

  it('암호로 저장한 말도 묶는다. 열쇠가 없으면 비어 있다', () => {
    turn('1', generateKey().toString('base64'));
    for (let i = 0; i < 3; i++) say('회의록 세 줄로 줄여 줘', T + i * DAY);
    expect(repeats()[0]!.asks[0]!.text).toBe('회의록 세 줄로 줄여 줘');
    turn('1', generateKey().toString('base64'));
    expect(texts()).toEqual([]);
  });

  it('암호를 켜기 앞뒤에 뺀 것을 모두 알아본다', () => {
    turn(undefined, undefined);
    for (let i = 0; i < 3; i++) say('회의록 세 줄로 줄여 줘', T + i * DAY);
    const plain = repeats()[0]!.key;
    turn('1', generateKey().toString('base64'));
    const sealed = repeats()[0]!.key;
    expect(sealed).not.toBe(plain);
    for (const key of [plain, sealed]) {
      db.run('DELETE FROM put_away');
      putAway(db, { kind: 'repeat', key, at: T });
      expect(texts()).toEqual([]);
    }
  });
});
