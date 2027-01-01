/**
 * 훅이 오는 차례대로 저장할 때 찾기용 표의 트리거(Migration 098)가 저장을 막지 않는가. 표시를 비우기 전에 다음 기록이 오는 것이 보통이다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drainRecountQueue, RECOUNT_KINDS, SpyglassDatabase } from '@spyglass/storage';
import { eventsCollectHandler } from '../../events';
import { handleHookHttpRequest } from '../http-entry';

let dir: string;
let database: SpyglassDatabase;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-find-collect-'));
  database = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
});
afterEach(() => {
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

/** 훅 스크립트처럼 도구와 입력은 /collect 로, 나머지는 /events 로 보낸다. */
const collect = async (hook_event_name: string, body: object = {}): Promise<void> => {
  const req = new Request('http://x', { method: 'POST', body: JSON.stringify({ hook_event_name, session_id: 's', cwd: '/work/shop', ...body }) });
  const toCollect = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit'].includes(hook_event_name);
  const res = await (toCollect ? handleHookHttpRequest(req, database) : eventsCollectHandler(req, database.instance));
  expect(await res.json()).toMatchObject({ success: true });
};
const all = (sql: string): unknown[][] => database.instance.query(sql).values();
const found = (): unknown[][] => {
  drainRecountQueue(database.instance, RECOUNT_KINDS, 1_000, (_kind, err) => { if (err) throw err; });
  return all('SELECT kind, text FROM find_texts ORDER BY rowid');
};

const TOOLS: Array<[tool: string, input: object, response: object, texts: unknown[][]]> = [
  ['AskUserQuestion', { questions: [{ question: '색은?', options: [{ label: '검정' }] }] }, { answers: { '색은?': '검정' } }, [['decision', '색은? → 검정']]],
  ['Edit', { file_path: '/work/shop/a.ts', old_string: 'a', new_string: 'b' }, { filePath: '/work/shop/a.ts' }, [['file', '/work/shop/a.ts']]],
  ['Write', { file_path: '/work/shop/b.ts', content: 'b' }, { filePath: '/work/shop/b.ts' }, [['file', '/work/shop/b.ts']]],
  ['NotebookEdit', { notebook_path: '/work/shop/c.ipynb', new_source: 'c' }, {}, [['file', '/work/shop/c.ipynb']]],
  ['Bash', { command: 'ls' }, { stdout: 'a' }, []],
];

describe.each([['나', {}], ['하위 에이전트', { agent_id: 'a1', agent_type: 'Explore' }]])('%s', (_who, agent) => {
  it.each(TOOLS)('%s 의 시작, 허락, 끝이 저장된다. 같은 기록이 두 번 와도 같다', async (tool_name, tool_input, tool_response, texts) => {
    const call = { tool_name, tool_input, tool_use_id: 'u1', ...agent };
    for (const [event, body] of [['PreToolUse', call], ['PermissionRequest', call], ['PostToolUse', { ...call, tool_response }]] as const) {
      await collect(event, body);
      await collect(event, body);
    }
    expect(all("SELECT event_type FROM requests WHERE type = 'tool_call'")).toEqual([['tool']]);
    expect(found()).toEqual(texts);
  });
});

it('내 말과 답이 저장된다. 같은 기록이 두 번 와도 같다', async () => {
  const transcript_path = join(dir, 't.jsonl');
  writeFileSync(transcript_path, `${JSON.stringify({
    type: 'assistant', uuid: 'm1', timestamp: new Date().toISOString(), sessionId: 's',
    message: { id: 'msg_1', role: 'assistant', model: 'claude-x', content: [{ type: 'text', text: '넣었습니다.' }], usage: { input_tokens: 1, output_tokens: 1 } },
  })}\n`);
  for (const event of ['UserPromptSubmit', 'Stop']) {
    const body = { transcript_path, ...(event === 'Stop' ? { last_assistant_message: '넣었습니다.' } : { prompt: '표를 넣어 줘' }) };
    await collect(event, body);
    await collect(event, body);
  }
  expect(new Set(found().map((r) => r.join()))).toEqual(new Set(['mine,표를 넣어 줘', 'answer,넣었습니다.']));
});
