/**
 * copies.ts — 화면 밖으로 나가는 글에 무작위 값이 남는지 센다. run.ts 가 조각으로 나눠 부른다.
 * 코드 변경 이력, 해결 요청 글, 줄일 수 있는 사용량, 훅과 도구. 서버의 답과, 화면이 그 답으로 짓는 복사 글을 함께 본다.
 */
import { expect, it } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent, createRequest, createSession, splitConversation, SpyglassDatabase, storeProxyPayloadChunks } from '../../packages/storage/src/index';
import { apiRouter } from '../../packages/server/src/api';
import { countHookRuns } from '../../packages/server/src/hook-times/count';
import { handleHookHttpRequest } from '../../packages/server/src/hook/http-entry';
import { usageStep } from '../../packages/server/src/runtime/usage-sync';
import { COUNT, emptyResult, MINE, note } from './seen';

const MINUTE = 60_000, DAY = 86_400_000, PER_GROUP = 20;
/** 막힌 일은 하나를 여는 데 오래 걸려 종류마다 이만큼만 넣는다. */
const WALLS = 60;
const WEB = '../../packages/web/src';
const q = encodeURIComponent;
type Sql = SpyglassDatabase['instance'];
type Say = (...args: unknown[]) => string;

/** 웹의 코드는 뿌리의 타입 검사 밖이라 이름을 글로 이어 부른다. */
async function copyTexts(): Promise<Record<'again' | 'savings' | 'hooks' | 'diff', Say>> {
  const from = async (path: string, name: string): Promise<Say> => ((await import(`${WEB}/${path}`)) as Record<string, Say>)[name]!;
  return {
    again: await from('lib/again-ask', 'againAskText'), savings: await from('components/panels/savings/savings-words', 'savingsText'),
    hooks: await from('components/panels/hook-tools/hook-words', 'hookToolsText'), diff: await from('features/code-history/code-words', 'diffText'),
  };
}
/** 언어 파일 대신 이름과 넣는 말을 그대로 적는다. */
const words = (key: string, vars?: object): string => `${key} ${vars ? JSON.stringify(vars) : ''}`;

it('복사와 내보내기', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'hide-copies-')));
  const db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  const sql = db.instance;
  const copied = await copyTexts();
  const result = emptyResult();
  const get = async (path: string): Promise<any> => {
    const res = await apiRouter(new Request(`http://x${path}`), sql);
    const text = await res.text();
    if (res.status !== 200) throw new Error(`${path.slice(0, 60)}: ${res.status} ${text.slice(0, 200)}`);
    note(result, path.split('?')[0]!, text);
    return JSON.parse(text).data;
  };

  const now = Date.now();
  const files = await writeCode(db, join(dir, 'code'), now);
  sql.run('BEGIN');
  for (const { at, values } of MINE) for (const [i, text] of texts(values).entries()) {
    if (i < WALLS) addWall(sql, at, i, text, now);
    addLongOutput(sql, at, i, text, now);
  }
  addHooks(sql, join(dir, 'hooks.jsonl'), now);
  sql.run('COMMIT');
  for (let i = 0; i < 200 && !countHookRuns(sql, now); i++);
  for (let i = 0; i < 4_000 && usageStep(sql, (what, err) => { if (err) throw new Error(what, { cause: err }); }) < 400; i++);

  const again = (await get('/api/again')) as { rows: { id: string }[] };
  for (const { id } of again.rows) {
    const one = await get(`/api/again/one?id=${q(id)}`);
    if (one.ask) note(result, '복사: 해결 요청 글', copied.again(words, one.row, one.ask));
  }
  for (const { at } of MINE) for (let group = 0; group < COUNT / PER_GROUP; group++) {
    note(result, '복사: 줄일 수 있는 사용량', copied.savings(words, await get(`/api/talks/savings?id=save-${at}-${group}`)));
  }
  note(result, '복사: 훅과 도구', copied.hooks(words, await get('/api/hook-tools')));
  for (const { path, lines } of files) {
    await get(`/api/code/file?path=${q(path)}`);
    for (const [i, line] of lines.entries()) {
      const found = (await get(`/api/code/line?q=${q(line)}`)) as { edits?: { id: string }[] };
      if (i < PER_GROUP) await get(`/api/code/commit?path=${q(path)}&q=${q(line)}`);
      const id = i % 4 === 0 ? found.edits?.[0]?.id : undefined;
      if (id) note(result, '복사: 바뀐 줄', copied.diff(await get(`/api/code/change?id=${q(id)}&q=${q(line)}`)));
    }
  }

  writeFileSync(process.env.HIDE_CHECK_OUT!, JSON.stringify(result));
  db.close();
  rmSync(dir, { recursive: true, force: true });
  expect(again.rows.length).toBeGreaterThan(0);
}, 110_000);

/** 값마다 글 하나. 셋에 하나는 값의 가운데에서 잘렸다. */
function texts(values: (typeof MINE)[number]['values']): string[] {
  return values.map(({ text, secret }, i) => (i % 3 === 2 ? text.slice(0, text.indexOf(secret) + 1 + ((i * 7) % secret.length)) : text));
}

/** 값이 한 줄씩 든 파일을 스무 줄씩 고치고, 앞의 스무 줄은 커밋도 한다. */
async function writeCode(db: SpyglassDatabase, cwd: string, now: number): Promise<{ path: string; lines: string[] }[]> {
  mkdirSync(cwd);
  let clock = now - 2 * 3_600_000;
  const hook = async (session_id: string, hook_event_name: string, over: object): Promise<void> => {
    clock += 15;
    const body = JSON.stringify({ hook_event_name, session_id, cwd, ...over });
    const res = await handleHookHttpRequest(new Request('http://x/', { method: 'POST', headers: { 'x-spyglass-event-time': String(clock) }, body }), db);
    if (!res.ok) throw new Error(await res.text());
  };
  // 커밋을 하나씩 하면 오래 걸려 한 번에 넣는다
  let commits = '';
  const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const files: { path: string; lines: string[] }[] = [];
  for (const { at, values } of MINE) {
    const name = `k${at}.env`, path = join(cwd, name), sid = `code-${at}`;
    const made = texts(values), lines = made.map((text, i) => `${text} # ${i}번째 줄`);
    for (let i = 0; i < COUNT; i += PER_GROUP) {
      const some = lines.slice(i, i + PER_GROUP);
      const call = { tool_name: 'Edit', tool_input: { file_path: path, old_string: '', new_string: some.join('\n') }, tool_use_id: `${sid}-${i}` };
      const patch = { oldStart: i, oldLines: 0, newStart: i + 1, newLines: PER_GROUP, lines: some.map((line) => `+${line}`) };
      await hook(sid, 'UserPromptSubmit', { prompt: lines[i] });
      await hook(sid, 'PreToolUse', call);
      await hook(sid, 'PostToolUse', { ...call, tool_response: { filePath: path, originalFile: '', structuredPatch: [patch] } });
    }
    for (let i = 0; i < PER_GROUP; i++) {
      commits += `commit refs/heads/main\ncommitter a <a@example.test> ${Math.floor(now / 1000) - 9_000 + i} +0000\n`
        + `${data(made[i]!)}M 100644 inline ${name}\n${data(lines.slice(0, i + 1).join('\n'))}\n`;
    }
    writeFileSync(path, lines.join('\n'));
    files.push({ path, lines });
  }
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd });
  execFileSync('git', ['fast-import', '--quiet'], { cwd, input: commits });
  return files;
}

/** 나흘 되풀이해 막힌 일. 값마다 도구가 달라 저마다 한 줄이 된다. */
function addWall(sql: Sql, at: number, i: number, text: string, now: number): void {
  const tool = `mcp__box${at}x${i}__send`.replace(/\d/g, (digit) => 'abcdefghij'[Number(digit)]!);
  const error = [`refused by the box service ${text}`, `Exit code 1\n${text}\nerror: the box was not accepted`, `${text}\nrefused by the gate`][i % 3];
  for (let day = 1; day <= 4; day++) {
    const sid = `wall-${at}-${i}-${day}`, timestamp = now - day * DAY;
    createSession(sql, { id: sid, project_name: 'shop', started_at: timestamp });
    createRequest(sql, { id: `p-${sid}`, session_id: sid, turn_id: `${sid}-t`, timestamp, type: 'prompt', prompt_origin: 'human', preview: '상자로 보내 줘' } as never);
    const payload = JSON.stringify({ tool_name: tool, error, tool_input: { command: `send ${text}`, text, body: { inner: [text] } } });
    createEvent(sql, { event_id: `f-${sid}`, event_type: 'PostToolUseFailure', session_id: sid, cwd: '/work/shop', timestamp: timestamp + 1_000, payload } as never);
  }
}

/** 긴 출력을 낸 명령. 「줄일 수 있는 사용량」이 그 명령을 적는다. */
function addLongOutput(sql: Sql, at: number, i: number, text: string, now: number): void {
  const sid = `save-${at}-${Math.floor(i / PER_GROUP)}`, minute = i % PER_GROUP, started = now - 3 * 3_600_000;
  if (minute === 0) createSession(sql, { id: sid, project_name: 'shop', started_at: started });
  const timestamp = started + minute * MINUTE, api = `m-${sid}-${minute}`;
  sql.query(`
    INSERT INTO proxy_requests (id, timestamp, method, path, status_code, session_id, api_request_id, model, tokens_input, tokens_output,
      cache_creation_tokens, cache_read_tokens, tools_count, tool_names, system_hash, messages_count, request_preview)
    VALUES (?, ?, 'POST', '/v1/messages', 200, ?, ?, 'model-a', 0, 0, ?, ?, 2, '', 'r1', ?, '')
  `).run(`c-${api}`, timestamp, sid, api, minute === 0 ? 20_000 : 10_000, minute === 0 ? 0 : 10_000 + minute * 10_000, minute + 1);
  storeProxyPayloadChunks(sql, `c-${api}`, splitConversation(JSON.stringify({ messages: [], tools: [{ name: 'Bash' }] }))!.chunks, timestamp);
  const payload = JSON.stringify({ tool_input: { command: `make report && ${text}` }, tool_response: { stdout: 'x'.repeat(40_000), stderr: '' } });
  createRequest(sql, {
    id: `t-${api}`, session_id: sid, turn_id: `turn-${sid}-${minute}`, timestamp: timestamp + 1_000, type: 'tool_call', event_type: 'tool',
    tool_name: 'Bash', api_request_id: api, payload,
  } as never);
}

/** 값이 든 명령으로 도는 훅. 시간을 넘긴 훅은 몇 번 안 돌았어도 줄로 나온다. */
function addHooks(sql: Sql, transcript: string, now: number): void {
  createSession(sql, { id: 'hooks', project_name: 'shop', started_at: now - DAY });
  createEvent(sql, { event_id: 'hooks-1', event_type: 'SessionStart', session_id: 'hooks', transcript_path: transcript, timestamp: now - DAY, payload: '{}' });
  const lines = MINE.flatMap(({ values }) => texts(values)).flatMap((text, n) => {
    const timestamp = new Date(now - 30 * MINUTE + n * 400).toISOString();
    const late = { type: 'hook_cancelled', timedOut: true, timeoutMs: 100, hookEvent: 'PreToolUse', hookName: 'PreToolUse:Edit', durationMs: 100 };
    return [
      { timestamp, message: { id: `m${n}`, content: [{ type: 'tool_use', id: `t${n}`, name: 'Edit' }] } },
      { timestamp, attachment: { ...late, toolUseID: `t${n}`, command: `check.sh ${text}` } },
    ];
  });
  writeFileSync(transcript, lines.map((line) => JSON.stringify(line)).join('\n'));
}
