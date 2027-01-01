/** 코드 한 줄을 쓴 기록 찾기(K25). 기록은 모두 지어냈다. */
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { generateKey } from '../crypto';
import { runMigrations } from '../migrator';
import { collectCodeEdits } from '../queries/code-edits';
import { findCodeLine, getCodeChange, getCodeFile } from '../queries/code-history';
import { createEvent } from '../queries/event';
import { createRequest, type CreateRequestParams } from '../queries/request/write';
import { resetEncryptionRuntime } from '../runtime/encryption';

const LINE = 'const shipping = freeFrom(total)';
let blank: Uint8Array;
let db: Database;
// 표를 만드는 일이 시험보다 오래 걸려 한 번만 만들고 베껴 쓴다.
beforeAll(() => {
  const made = new Database(':memory:');
  runMigrations(made);
  blank = made.serialize();
  made.close();
}, 60_000);
beforeEach(() => {
  db = Database.deserialize(blank);
  db.run('PRAGMA foreign_keys = ON');
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', 1), ('b', 'p', 1)");
});
afterEach(() => db.close());

const add = (id: string, timestamp: number, p: Partial<CreateRequestParams>): string => createRequest(db, { id, session_id: 'a', turn_id: 't1', type: 'tool_call', event_type: 'tool', timestamp, ...p });
const edit = (id: string, at: number, lines: string[], { before = '', path = '/repo/cart.js', ...p }: { before?: string; path?: string } & Partial<CreateRequestParams> = {}): string =>
  add(id, at, { tool_name: 'Edit', tool_detail: path, payload: JSON.stringify({ tool_input: {}, tool_response: { originalFile: before, structuredPatch: [{ lines }] } }), ...p });
const write = (id: string, at: number, content: string, path = '/repo/cart.js'): string =>
  add(id, at, { tool_name: 'Write', tool_detail: path, payload: JSON.stringify({ tool_input: { content }, tool_response: { type: 'create', content } }) });
const bash = (id: string, at: number, command: string, description?: string): string =>
  add(id, at, { tool_name: 'Bash', payload: JSON.stringify({ cwd: '/repo', tool_input: { command, description } }) });
const collect = (rows?: number): void => { while (!collectCodeEdits(db, rows)); };
const found = (q: string): string[] => { collect(); const r = findCodeLine(db, q); return [...r.edits, ...r.commands].map((h) => `${h.kind} ${h.id}`); };
const held = (): number => (db.query('SELECT COUNT(*) AS n FROM code_edits').get() as { n: number }).n;

describe('그 줄을 쓴 고침', () => {
  it('더한 줄만이다. 둘레의 줄과 바꾸기 전 파일에 있던 줄은 아니다', () => {
    edit('moved', 1, [` ${LINE}`, '+function freeFrom(total) {', '+  return total >= 30000'], { before: `${LINE}\nfunction freeFrom(total) {` });
    expect([found(LINE), found('function freeFrom(total) {'), found('return total >= 30000')]).toEqual([[], [], ['edit moved']]);
  });

  it('들여쓰기만 다르면 같은 줄이고, 글자 하나라도 다르면 아니다', () => {
    write('made', 1, `{\n    ${LINE}\n}`);
    expect([found(`\t${LINE} `), found(`${LINE};`), found(LINE.toUpperCase())]).toEqual([['edit made'], [], []]);
  });

  it('새것부터 서고, 임시 폴더의 파일은 뒤에 선다', () => {
    write('first', 1, LINE);
    write('second', 2, LINE, '/other/cart.js');
    write('scratch', 3, LINE, '/private/tmp/cart.js');
    expect(found(LINE)).toEqual(['edit second', 'edit first', 'edit scratch']);
  });

  it('막힌 고침은 쓴 것이 아니다. 끝나면 찾는다', () => {
    edit('open', Date.now(), [`+${LINE}`], { event_type: 'pre_tool' });
    expect(found(LINE)).toEqual([]);
    db.run("UPDATE requests SET event_type = 'tool' WHERE id = 'open'");
    expect(found(LINE)).toEqual(['edit open']);
  });

  it('짧은 줄은 찾지 않는다', () => {
    write('made', 1, '  return a\n});');
    collect();
    expect(findCodeLine(db, '});')).toMatchObject({ short: true, edits: [] });
  });
});

it('프로젝트를 주면 그 프로젝트의 대화에서만 찾는다', () => {
  db.run("UPDATE sessions SET project_name = 'q' WHERE id = 'b'");
  write('here', 1, LINE);
  edit('there', 2, [`+${LINE}`], { session_id: 'b' });
  collect();
  const ids = (project?: string): string[] => findCodeLine(db, LINE, { project }).edits.map((h) => h.id);
  expect([ids(), ids('p'), ids('q'), ids('none')]).toEqual([['there', 'here'], ['here'], ['there'], []]);
});

it('명령은 따로 묶고 파일을 말하지 않는다. 한 줄뿐인 명령은 찾지 않는다', () => {
  bash('run', 1, `cat > cart.js <<'E'\n${LINE}\nE`, '합계를 고친다');
  bash('one', 2, LINE);
  collect();
  expect(findCodeLine(db, LINE)).toMatchObject({ edits: [], commands: [{ id: 'run', path: null, made: false, did: '합계를 고친다' }], total: { edits: 0, commands: 1 } });
});

it('오류로 끝난 명령은 그렇다고 하고, 돌기 전에 막히거나 사람이 멈춘 명령은 찾지 않는다', () => {
  const at = Date.now();
  const command = `cat > cart.js <<'E'\n${LINE}\nE`;
  const call = (id: string): string => add(id, at, { tool_name: 'Bash', tool_use_id: `use-${id}`, event_type: 'pre_tool', payload: JSON.stringify({ tool_input: { command } }) });
  const fail = (id: string, is_interrupt: boolean): void => {
    createEvent(db, { event_id: `e-${id}`, event_type: 'PostToolUseFailure', session_id: 'a', timestamp: at + 1, payload: JSON.stringify({ tool_name: 'Bash', tool_use_id: `use-${id}`, is_interrupt }) });
  };
  for (const id of ['failed', 'stopped', 'blocked']) call(id);
  expect(found(LINE)).toEqual([]);
  fail('failed', false);
  fail('stopped', true);
  collect();
  expect(findCodeLine(db, LINE).commands.map((h) => [h.id, h.failed])).toEqual([['failed', true]]);
});

describe('모으기', () => {
  it('지난 기록은 나눠 모으고, 그동안은 모으는 중이라고 한다. 같은 시각의 것도 빠뜨리지 않는다', () => {
    for (let i = 0; i < 7; i++) write(`w${i}`, i < 4 ? 5 : i, LINE);
    expect(collectCodeEdits(db, 2)).toBe(false);
    expect(findCodeLine(db, LINE).filling).toBe(true);
    for (let i = 0; i < 20 && !collectCodeEdits(db, 4); i++);
    expect(findCodeLine(db, LINE)).toMatchObject({ filling: false, total: { edits: 7 } });
  });

  it('다 모은 뒤에 온 것도 찾는다', () => {
    write('old', 1_000, LINE);
    collect();
    write('new', 2_000, LINE);
    expect(found(LINE)).toEqual(['edit new', 'edit old']);
  });

  it('원본이 지워지면 함께 지워진다', () => {
    write('made', 1, LINE);
    collect();
    expect(held()).toBe(1);
    db.run("DELETE FROM sessions WHERE id = 'a'");
    expect(held()).toBe(0);
  });

  it('깨진 원문은 건너뛴다', () => {
    add('broken', 1, { tool_name: 'Edit', payload: '{' });
    write('made', 2, LINE);
    expect(found(LINE)).toEqual(['edit made']);
  });
});

describe('고침 하나', () => {
  it('그때의 내 요청, 앞뒤의 답, 바뀐 줄을 준다. 다른 차례와 다른 에이전트의 답은 섞지 않는다', () => {
    add('ask', 1, { type: 'prompt', prompt_origin: 'human', preview: '배송비를 빼 줘', payload: JSON.stringify({ prompt: '배송비를 빼 줘' }) });
    const say = (id: string, at: number, text: string, p: Partial<CreateRequestParams> = {}): string => add(id, at, { type: 'response', event_type: 'assistant_response', preview: text, ...p });
    say('before', 2, '고치겠습니다');
    say('agent', 3, '살펴봤습니다', { agent_id: 'x' });
    edit('made', 4, [' let total = 0', '-return total', `+${LINE}`, '\\ No newline at end of file']);
    say('other', 5, '다음 차례입니다', { turn_id: 't2' });
    collect();
    expect(getCodeChange(db, 'made', LINE)).toMatchObject({
      ask: '배송비를 빼 줘', askBy: 'me', said: { before: '고치겠습니다', after: null }, cut: false,
      diff: [{ mark: ' ', text: 'let total = 0', hit: false }, { mark: '-', text: 'return total', hit: false }, { mark: '+', text: LINE, hit: true }],
    });
    expect([getCodeChange(db, 'made', 'return total'), getCodeChange(db, 'none', LINE)]).toEqual([null, null]);
  });

  it('긴 것은 둘레만 주고, 열쇠는 가린다', () => {
    const key = `sk-ant-api03-${'a'.repeat(40)}`;
    write('made', 1, [...Array.from({ length: 40 }, (_, i) => `// ${i}`), LINE, `const key = '${key}'`].join('\n'));
    collect();
    const change = getCodeChange(db, 'made', LINE)!;
    expect([change.cut, change.diff.length < 30, JSON.stringify(change).includes(key)]).toEqual([true, true, false]);
  });

  it('여러 줄에 걸친 키는 머리가 둘레 밖에 있어도 가린다. 파일로 볼 때도 그렇다', () => {
    const body = Array.from({ length: 30 }, (_, i) => `${i % 10}${'Ab1c'.repeat(16)}`.slice(0, 64));
    const text = ['-----BEGIN PRIVATE KEY-----', ...body, '-----END PRIVATE KEY-----', LINE].join('\n');
    write('made', 1, text);
    bash('run', 2, `cat > cart.js <<'E'\n${text}\nE`);
    collect();
    const given = [getCodeChange(db, 'made', LINE), getCodeChange(db, 'run', LINE), getCodeFile(db, { path: '/repo/cart.js', isSame: () => true }, text)];
    expect(given.map((g) => body.some((b) => JSON.stringify(g).includes(b.slice(0, 20))))).toEqual([false, false, false]);
    expect(given[2]).toMatchObject({ lines: { length: 33 } });
  });
});

it('파일은 줄마다 마지막으로 쓴 고침을 준다. 고침이 없으면 그 파일을 다룬 명령이고, 이름만 같은 파일의 명령은 아니다', () => {
  write('made', 1, `${LINE}\nexport function cartTotal(items) {`);
  edit('fixed', 2, [`+${LINE}`]);
  write('elsewhere', 3, 'export function cartTotal(items) {', '/other/cart.js');
  bash('run', 4, `cat > cart.js <<'E'\n${LINE}\nfor (const item of items) {\nE`);
  bash('namesake', 5, `cat > lib/cart.js <<'E'\n${LINE}\nfor (const item of items) {\nE`);
  bash('unnamed', 6, "cat > x.js <<'E'\nlet coupons = readCoupons()\nE");
  collect();
  const text = [LINE, 'export function cartTotal(items) {', 'for (const item of items) {', 'let coupons = readCoupons()', '}'].join('\n');
  const { lines, hits, edits } = getCodeFile(db, { path: '/repo/cart.js', isSame: (path) => path === '/repo/cart.js' }, text);
  expect(lines.map((l) => (l.hit === null ? null : hits[l.hit]!.id))).toEqual(['fixed', 'made', 'run', null, null]);
  expect(edits.map((e) => e.id)).toEqual(['fixed', 'made']);
});

describe('암호로 두는 기록', () => {
  const NAMES = ['SPYGLASS_ENCRYPTION', 'SPYGLASS_ENCRYPTION_KEY', 'HOME'] as const;
  const was = NAMES.map((name) => process.env[name]);
  const use = (...values: Array<string | undefined>): void => {
    NAMES.forEach((name, i) => { if (values[i] === undefined) delete process.env[name]; else process.env[name] = values[i]; });
    resetEncryptionRuntime();
  };
  afterEach(() => use(...was));
  const marks = (): Array<string | null> => (db.query('SELECT hex(marks) AS m, marks IS NULL AS open FROM code_edits ORDER BY at').all() as Array<{ m: string; open: number }>).map(({ m, open }) => (open ? null : m));

  it('지문도 열쇠로 만들고, 열쇠가 없으면 기다렸다가 센다', () => {
    const key = generateKey().toString('base64');
    write('plain', 1, LINE);
    use('on', key, '/none');
    write('sealed', 2, LINE);
    use(undefined, undefined, '/none');
    collect();
    expect(marks()).toEqual([expect.any(String), null]);
    use('on', key, '/none');
    expect(found(LINE)).toEqual(['edit sealed', 'edit plain']);
    const [plain, sealed] = marks();
    expect(sealed).not.toBe(plain);
  });
});
