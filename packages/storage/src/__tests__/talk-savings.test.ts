/** 줄일 수 있는 사용량(K26). 기록은 모두 지어냈다. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { splitConversation } from '../artifacts';
import { runMigrations } from '../migrator';
import { storeProxyPayloadChunks } from '../queries/proxy-payload';
import { createRequest } from '../queries/request/write';
import { getTalkSavings, LONG_OUTPUT } from '../queries/talk-savings';

const MINUTE = 60_000;
let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('a', 'p', 1)");
});
afterEach(() => db.close());

interface Call { read: number; write: number; input?: number; output?: number; model?: string; tools?: readonly object[]; rules?: string; messages?: number; preview?: string }
/** 몇 분째에 보낸 호출. 응답 번호는 m<분>. */
const call = (min: number, { read, write, input = 0, output = 0, model = 'model-a', tools = [{ name: 'Bash' }], rules = 'r1', messages = min + 1, preview = '' }: Call): void => {
  db.query(`INSERT INTO proxy_requests (id, timestamp, method, path, status_code, session_id, api_request_id, model, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, tools_count, tool_names, system_hash, messages_count, request_preview)
    VALUES (?, ?, 'POST', '/v1/messages', 200, 'a', ?, ?, ?, ?, ?, ?, 2, '', ?, ?, ?)`)
    .run(`c${min}`, min * MINUTE, `m${min}`, model, input, output, write, read, rules, messages, preview);
  storeProxyPayloadChunks(db, `c${min}`, splitConversation(JSON.stringify({ messages: [], tools }))!.chunks, min);
};
let seq = 0;
/** 그 호출이 부른 도구. */
const tool = (min: number, tool_name: string, tool_input: object, tool_response: object, tool_detail?: string): void => {
  createRequest(db, {
    id: `t${seq++}`, session_id: 'a', turn_id: `turn${min}`, timestamp: min * MINUTE + 1000, type: 'tool_call', event_type: 'tool', tool_name, tool_detail,
    api_request_id: `m${min}`, payload: JSON.stringify({ tool_input, tool_response }),
  });
};
const bash = (min: number, command: string, chars: number, more: object = {}): void => tool(min, 'Bash', { command }, { stdout: 'x'.repeat(chars), stderr: '', ...more });
const text = (n: number, mark = ''): string => Array.from({ length: n }, (_, i) => `line ${i} of a made-up file ${mark}`).join('\n');
const readFile = (min: number, content: string, start = 1, totalLines = 200): void =>
  tool(min, 'Read', { file_path: '/repo/a.ts' }, { type: 'text', file: { content, startLine: start, totalLines } }, '/repo/a.ts');
const parts = () => getTalkSavings(db, 'a')!.parts;

it('모르는 대화면 null, 찾은 것이 없으면 빈 목록', () => {
  expect(getTalkSavings(db, 'none')).toBeNull();
  call(0, { read: 0, write: 20_000 });
  call(1, { read: 20_000, write: 1_000 });
  expect(getTalkSavings(db, 'a')).toMatchObject({ weight: 0, parts: [], unread: 0 });
});

describe('긴 명령 출력', () => {
  it('문턱을 넘는 만큼만, 들어온 호출과 그 뒤 압축 전까지의 호출에서 센다', () => {
    call(0, { read: 0, write: 20_000 });
    bash(0, 'make report', 20_000);
    call(1, { read: 20_000, write: 10_000 });
    call(2, { read: 30_000, write: 100 });
    call(3, { read: 30_100, write: 100 });
    call(4, { read: 0, write: 8_000, messages: 1 });
    call(5, { read: 8_000, write: 100 });
    const extra = 10_000 - LONG_OUTPUT;
    expect(parts()).toEqual([{
      cause: 'output', weight: extra * 1.25 + 2 * extra * 0.1, tokens: extra, read: 2 * extra, written: extra, times: 1,
      items: [expect.objectContaining({ at: MINUTE, text: 'make report', tokens: extra, carried: 2, model: 'model-a' })],
    }]);
  });

  it('파일로 빠져 앞부분만 들어간 출력과 그림은 세지 않는다', () => {
    call(0, { read: 0, write: 20_000 });
    bash(0, 'big', 20_000, { persistedOutputPath: '/tmp/out.txt' });
    call(1, { read: 20_000, write: 10_000 });
    bash(1, 'picture', 20_000, { isImage: true });
    call(2, { read: 30_000, write: 10_000 });
    expect(parts()).toEqual([]);
  });

  it('명령의 비밀번호와 키는 가린다', () => {
    call(0, { read: 0, write: 20_000 });
    bash(0, 'deploy --password made-up-pass1', 20_000);
    call(1, { read: 20_000, write: 10_000 });
    expect(parts()[0]!.items[0]!.text).toBe('deploy --password [가림]');
  });
});

describe('같은 파일 다시 읽기', () => {
  const twice = (between: () => void, second = text(100), start = 1, total = 200): void => {
    call(0, { read: 0, write: 20_000 });
    readFile(0, text(100));
    call(1, { read: 20_000, write: 2_000 });
    between();
    readFile(1, second, start, total);
    call(2, { read: 22_000, write: 2_000 });
  };

  it('이미 본 줄을 그대로 다시 읽으면 센다', () => {
    twice(() => {});
    expect(parts()).toMatchObject([{ cause: 'reread', times: 1, items: [{ text: '/repo/a.ts', lines: [1, 100], before_at: 1000, tokens: expect.any(Number) }] }]);
  });

  it('그사이 고쳤거나, 글이나 길이가 바뀌었거나, 다른 부분이면 세지 않는다', () => {
    for (const again of [
      () => twice(() => tool(1, 'Edit', { file_path: '/repo/a.ts' }, {}, '/repo/a.ts')),
      () => twice(() => {}, text(100, 'new')),
      () => twice(() => {}, text(100), 1, 201),
      () => twice(() => {}, text(100), 101),
    ]) {
      db.run('DELETE FROM proxy_requests');
      db.run('DELETE FROM requests');
      again();
      expect(parts()).toEqual([]);
    }
  });

  it('압축으로 앞의 글이 빠진 뒤에 읽은 것은 세지 않는다', () => {
    call(0, { read: 0, write: 20_000 });
    readFile(0, text(100));
    call(1, { read: 20_000, write: 2_000 });
    call(2, { read: 0, write: 8_000, messages: 1 });
    readFile(2, text(100));
    call(3, { read: 8_000, write: 2_000 });
    expect(parts()).toEqual([]);
  });
});

describe('끊긴 캐시', () => {
  const broken = (min: number, more: Partial<Call> = {}): void => {
    call(0, { read: 0, write: 50_000 });
    call(min, { read: 0, write: 51_000, messages: 2, ...more });
  };

  it.each([
    ['한 시간 넘게 쉼', 61, {}, { why: 'idle', rest_min: 61 }],
    ['보낸 도구가 바뀜', 1, { tools: [{ name: 'Bash' }, { name: 'Edit' }] }, { why: 'setup' }],
    ['규칙이 바뀜', 1, { rules: 'r2' }, { why: 'setup' }],
    ['까닭의 후보가 둘', 61, { model: 'model-b' }, { why: 'unknown' }],
  ] as const)('%s', (_name, min, more, expected) => {
    broken(min, more);
    expect(parts()).toMatchObject([{ cause: 'cache', times: 1, tokens: 50_000, weight: 57_500, items: [expected] }]);
  });

  it.each([
    ['한 시간을 안 쉼', 30, {}],
    ['모델만 바뀜', 1, { model: 'model-b' }],
    ['나중에 불러온 도구만 늘어남', 1, { tools: [{ name: 'Bash' }, { name: 'Edit', defer_loading: true }] }],
  ] as const)('쉰 것도 규칙이나 도구가 바뀐 것도 아니면 세지 않는다: %s', (_name, min, more) => {
    broken(min, more);
    expect(parts()).toEqual([]);
  });

  it('압축하거나 되감아 글이 빠진 것은 끊긴 것이 아니다', () => {
    broken(61, { write: 9_000 });
    expect(parts()).toEqual([]);
    db.run('DELETE FROM proxy_requests');
    broken(61, { messages: 0 });
    expect(parts()).toEqual([]);
  });

  it('압축 요약 요청은 앞뒤를 잇지 않는다', () => {
    call(0, { read: 0, write: 50_000 });
    call(1, { read: 0, write: 52_000, preview: 'CRITICAL: Respond with TEXT ONLY. made up' });
    call(2, { read: 50_000, write: 100 });
    expect(parts()).toEqual([]);
  });
});

it('줄일 수 있는 몫을 들어온 요청이 아니라 쓰인 요청에 나눈다', () => {
  for (const min of [0, 1, 2]) createRequest(db, { id: `p${min}`, session_id: 'a', turn_id: `turn${min}`, timestamp: min * MINUTE - 1, type: 'prompt', event_type: 'prompt' });
  call(0, { read: 0, write: 20_000 });
  bash(0, 'make report', 20_000);
  call(1, { read: 20_000, write: 10_000 });
  call(2, { read: 30_000, write: 100 });
  const { cells, top } = getTalkSavings(db, 'a')!;
  expect(cells.map((c) => [c.turnId, c.nth, c.turns, c.weight, c.output])).toEqual([
    ['turn0', 1, 1, 25_000, 0], ['turn1', 2, 1, 14_500, 6_250], ['turn2', 3, 1, 3_125, 500],
  ]);
  expect(top).toBe(25_000);
});

it('끊긴 호출에서는 긴 출력의 몫을 더 세지 않고, 합이 쓴 양을 넘지 않는다', () => {
  call(0, { read: 0, write: 20_000 });
  bash(0, 'make report', 20_000);
  call(1, { read: 20_000, write: 10_000 });
  call(90, { read: 0, write: 30_100 });
  const { parts: found, weight, total } = getTalkSavings(db, 'a')!;
  expect(found.map((p) => [p.cause, p.weight])).toEqual([['cache', 30_000 * 1.15], ['output', 5_000 * 1.25]]);
  expect(weight).toBeLessThanOrEqual(total);
});
