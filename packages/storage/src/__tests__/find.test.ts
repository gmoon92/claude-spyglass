/**
 * 찾기(GET /api/find 의 조회) — 낱말을 글자 그대로 찾고, 기본 범위와 쪽·날짜의 수가 서로 맞는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { generateKey } from '../crypto';
import { runMigrations } from '../migrator';
import { findTexts, parseBefore, type FindOptions } from '../queries/find';
import { FIND_RECOUNT, FIND_TEXTS_COVERED_KEY } from '../queries/find-texts';
import { setMetadata } from '../queries/metadata';
import { createRequest, type CreateRequestParams } from '../queries/request/write';
import { drainRecountQueue } from '../queries/usage/recount-queue';
import { resetEncryptionRuntime } from '../runtime/encryption';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at, hub_role) VALUES ('mine', 'p', 1, NULL), ('lead', 'p', 1, 'main'), ('worker', 'p', 1, 'worker')`);
});
afterEach(() => db.close());

const T = new Date(2026, 11, 20, 12).getTime();
const DAY = 86_400_000;
const add = (p: Partial<CreateRequestParams> & { id: string }): string =>
  createRequest(db, { session_id: 'mine', timestamp: T, type: 'prompt', turn_id: p.id, ...p });
const say = (id: string, prompt: string, p: Partial<CreateRequestParams> = {}): string =>
  add({ id, prompt_origin: 'human', preview: prompt.slice(0, 2_000), payload: JSON.stringify({ prompt }), ...p });
const answer = (id: string, preview: string, p: Partial<CreateRequestParams> = {}): string => add({ id, type: 'response', preview, ...p });
const edit = (id: string, path: string, p: Partial<CreateRequestParams> = {}): string =>
  add({ id, type: 'tool_call', event_type: 'tool', tool_name: 'Edit', tool_detail: path, ...p });

const find = (q: string, o: Partial<FindOptions> = {}) => {
  drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; });
  return findTexts(db, { q, limit: 50, ...o });
};
const ids = (q: string, o: Partial<FindOptions> = {}): string[] => find(q, o).rows.map((r) => r.id);

describe('낱말', () => {
  it('% 와 _ 와 \\ 는 글자다', () => {
    say('percent', '100% 끝');
    say('digits', '1000번 끝', { timestamp: T - 1 });
    say('under', 'a_b', { timestamp: T - 2 });
    say('plain', 'axb', { timestamp: T - 3 });
    say('back', 'c\\d', { timestamp: T - 4 });
    expect(ids('100%')).toEqual(['percent']);
    expect(ids('%')).toEqual(['percent']);
    expect(ids('_')).toEqual(['under']);
    expect(ids('a_b')).toEqual(['under']);
    expect(ids('\\')).toEqual(['back']);
  });

  it('두 글자 낱말도 찾고, 여럿이면 모두 든 것만 찾는다. 영문은 크고 작음을 가리지 않는다', () => {
    say('both', 'API 표를 정리해 줘');
    say('one', 'api 배포', { timestamp: T - 1 });
    expect(ids('배포')).toEqual(['one']);
    expect(ids('정리 표')).toEqual(['both']);
    expect(ids('Api')).toEqual(['both', 'one']);
    expect(ids('없는말')).toEqual([]);
    expect(ids('   ')).toEqual([]);
  });

  it('자모가 나뉜 글과 낱말도 찾는다', () => {
    say('nfd', '배포 문서'.normalize('NFD'));
    expect(ids('배포')).toEqual(['nfd']);
    expect(ids('배포'.normalize('NFD'))).toEqual(['nfd']);
  });
});

describe('범위', () => {
  it('답은 워커가 아닌 대화의 턴 마지막 것만 준다. all 이면 모두 준다', () => {
    answer('middle', '배포 중', { turn_id: 't', timestamp: T });
    answer('last', '배포 끝', { turn_id: 't', timestamp: T + 1 });
    answer('lead', '배포 정리', { session_id: 'lead', timestamp: T + 2 });
    answer('worker', '배포 보고', { session_id: 'worker', timestamp: T + 3 });
    expect(ids('배포')).toEqual(['lead', 'last']);
    expect(find('배포').days).toEqual([{ day: '2026-12-20', n: 2 }]);
    expect(ids('배포', { all: true })).toEqual(['worker', 'lead', 'last', 'middle']);
    expect(find('배포', { all: true }).days).toEqual([{ day: '2026-12-20', n: 4 }]);
  });

  it('파일은 마지막으로 고친 때 한 줄이고, 임시 폴더의 것은 all 일 때만 준다', () => {
    edit('a1', '/repo/login.ts');
    edit('a2', '/repo/login.ts', { timestamp: T + DAY });
    edit('tmp', '/private/tmp/login.ts', { timestamp: T + 1 });
    const { rows, days } = find('login', { kind: 'file' });
    expect(rows.map((r) => [r.id, r.path])).toEqual([['a2', '/repo/login.ts']]);
    expect(days).toEqual([{ day: '2026-12-21', n: 1 }]);
    expect(ids('login', { kind: 'file', all: true })).toEqual(['a2', 'tmp']);
  });

  it('이름이 찾는 말과 똑같은 파일은 더 새 줄보다 위다. 쪽을 넘겨도 한 번만 나온다', () => {
    edit('same', '/repo/src/Cart.ts');
    edit('longer', '/repo/src/shopping-cart.ts', { timestamp: T + 2 });
    say('talk', 'cart.ts 를 고쳐 줘', { timestamp: T + 1 });
    expect(ids('cart.ts')).toEqual(['same', 'longer', 'talk']);
    expect(ids('src/cart.ts')).toEqual(['same']);
    expect(ids('cart')).toEqual(['longer', 'talk', 'same']);
    const first = find('cart.ts', { limit: 1 });
    expect(first.rows.map((r) => r.id)).toEqual(['same', 'longer']);
    expect(ids('cart.ts', { before: first.next! })).toEqual(['talk']);
    expect(first.days).toEqual([{ day: '2026-12-20', n: 3 }]);
  });

  it('프로젝트를 주면 그 대화에서만 찾는다. 합친 옛 이름도 같다', () => {
    db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('old', 'p-old', 1), ('other', 'q', 1)");
    db.run("INSERT INTO project_aliases (alias, project_name) VALUES ('p-old', 'p')");
    say('a', '배포');
    say('b', '배포', { session_id: 'old', timestamp: T - 1 });
    say('c', '배포', { session_id: 'other', timestamp: T - 2 });
    for (const project of ['p', 'p-old']) expect(ids('배포', { project })).toEqual(['a', 'b']);
    expect(ids('배포', { project: '없음' })).toEqual([]);
  });

  it('종류를 고르면 그것만 준다', () => {
    say('m', '배포해 줘');
    answer('r', '배포했다', { timestamp: T + 1 });
    expect(ids('배포')).toEqual(['r', 'm']);
    expect(ids('배포', { kind: 'mine' })).toEqual(['m']);
    for (const kind of [undefined, 'mine', 'file'] as const) expect(find('배포', { kind }).kinds).toEqual({ mine: 1, answer: 1, decision: 0, file: 0 });
  });
});

describe('쪽과 날', () => {
  it('같은 시각의 줄이 쪽의 끝에 걸려도 빠지거나 겹치지 않는다. 날마다의 수는 쪽과 상관없다', () => {
    for (let i = 0; i < 7; i++) say(`p${i}`, '배포', { timestamp: i < 5 ? T : T - DAY });
    const seen: string[] = [];
    let before: string | undefined;
    do {
      const { rows, next, days } = find('배포', { limit: 2, before });
      expect(days).toEqual([{ day: '2026-12-20', n: 5 }, { day: '2026-12-19', n: 2 }]);
      seen.push(...rows.map((r) => r.id));
      before = next ?? undefined;
    } while (before);
    expect(seen).toEqual(['p4', 'p3', 'p2', 'p1', 'p0', 'p6', 'p5']);
    expect(ids('배포', { before: String(T) })).toEqual(['p6', 'p5']);
  });

  it('한 물음 창의 물음 여럿이 쪽에 걸려도 빠지지 않는다', () => {
    const questions = ['배포 가', '배포 나', '배포 다'].map((question) => ({ question }));
    add({ id: 'q', type: 'tool_call', event_type: 'tool', tool_name: 'AskUserQuestion', payload: JSON.stringify({ tool_input: { questions } }) });
    const first = find('배포', { limit: 2 });
    expect(first.rows.map((r) => r.text)).toEqual(['배포 가', '배포 나']);
    expect(find('배포', { limit: 2, before: first.next! }).rows.map((r) => r.text)).toEqual(['배포 다']);
  });

  it('읽을 수 없는 자리는 거절한다', () => {
    for (const raw of ['x', '-1', '1.2', '1.x.a']) expect(parseBefore(raw)).toBeNull();
  });
});

describe('보여 줄 글', () => {
  it('앞에 키가 있어도 mark 가 찾은 낱말을 가리키고, 잘린 키가 남지 않는다', () => {
    const key = 'sk-sample-not-real-0123456789';
    answer('near', `키는 ${key} 이고 로그인은 됩니다`);
    for (let n = 0; n < 40; n++) answer(`far-${n}`, `${'가 '.repeat(300 + n)}${key} 로그인 ${'나 '.repeat(300)}`);
    const { rows } = find('로그인', { limit: 50 });
    expect(rows).toHaveLength(41);
    for (const row of rows) {
      expect(row.text.substr(...row.mark)).toBe('로그인');
      expect(row.text).not.toMatch(/sample|real|0123|6789/);
    }
  });

  it('키로 찾으면 가린 자리를 가리킨다', () => {
    answer('k', '키는 sk-sample-not-real-0123456789 이다');
    const [row] = find('sk-sample-not-real-0123456789').rows;
    expect(row!.text.substr(...row!.mark)).toBe('[가림]');
  });

  it('긴 답은 찾은 자리 둘레만 주고, mark 가 그 안의 낱말을 가리킨다', () => {
    answer('long', `${'가😀'.repeat(300)}Login${'나😀'.repeat(300)}`);
    const [row] = find('login').rows;
    expect(row!.cut).toBe(true);
    expect(row!.text.length).toBeLessThanOrEqual(300);
    expect(row!.text.substr(...row!.mark)).toBe('Login');
    expect(row!.text.isWellFormed()).toBe(true);
  });

  it('잘린 글은 문장이나 낱말의 처음부터 준다', () => {
    const tail = ' 뒤에 이어지는 글입니다.'.repeat(40);
    answer('sentence', `${'앞 글입니다. '.repeat(50)}합계를 login 에서 고쳤습니다.${tail}`);
    answer('word', `${'앞에서이어지는글 '.repeat(50)}login 입니다${tail}`, { turn_id: 'w', timestamp: T - 1 });
    answer('dash', `${'가'.repeat(400)} - 나머지 login${tail}`, { turn_id: 'd', timestamp: T - 2 });
    const rows = find('login').rows;
    expect(rows.map((r) => r.text.slice(0, 8))).toEqual(['합계를 logi', '앞에서이어지는글', '나머지 logi']);
    expect(rows.map((r) => r.text.substr(...r.mark))).toEqual(['login', 'login', 'login']);
  });

  it('짧은 글은 그대로 준다', () => {
    say('m', '로그인 시간을\n늘려 줘');
    expect(find('시간').rows[0]).toEqual({
      kind: 'mine', id: 'm', at: T, sessionId: 'mine', turnId: 'm', project: 'p', text: '로그인 시간을\n늘려 줘', cut: false, mark: [4, 2], path: null,
    });
  });
});

describe('찾는 기간', () => {
  it('담은 글의 가장 앞을 알리고, 채우는 중이면 채운 데까지를 알린다', () => {
    expect(find('가')).toMatchObject({ from: null, filling: false });
    say('m', '가');
    expect(find('나')).toMatchObject({ from: T, filling: false });
    setMetadata(db, FIND_TEXTS_COVERED_KEY, '500');
    expect(find('가')).toMatchObject({ from: 500, filling: true });
  });
});

describe('암호 저장', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.SPYGLASS_ENCRYPTION = 'on';
    process.env.SPYGLASS_ENCRYPTION_KEY = generateKey().toString('base64');
    resetEncryptionRuntime();
  });
  afterEach(() => {
    for (const k of ['SPYGLASS_ENCRYPTION', 'SPYGLASS_ENCRYPTION_KEY']) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    resetEncryptionRuntime();
  });

  it('암호문에서도 같은 것을 찾는다', () => {
    say('a', 'API 100% 배포');
    say('b', 'api 1000 배포', { timestamp: T - 1 });
    expect(ids('api 배포')).toEqual(['a', 'b']);
    expect(ids('100%')).toEqual(['a']);
    expect(find('배포').rows[0]).toMatchObject({ text: 'API 100% 배포', mark: [9, 2] });
  });
});
