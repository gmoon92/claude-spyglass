/**
 * 직접 호출 확정 — UserPromptExpansion(5.2 scope 2번). 있으면 쓰고 없으면 정규식(slash-command.ts).
 *
 * Claude Code 공식 hooks 문서(code.claude.com/docs/en/hooks#userpromptexpansion):
 *   사용자가 `/이름` 을 직접 쳐 프롬프트로 펼쳐질 때 발생(PreToolUse 를 거치지 않는 길). UserPromptSubmit 다음.
 *   페이로드: expansion_type(slash_command|mcp_prompt)·command_name(앞 `/` 없음)·command_args·command_source·prompt.
 * 훅은 둘 다 async 라 서버 도착 순서는 바뀔 수 있다 — 두 순서 모두 같은 결과여야 한다.
 *
 *  - 문서 순서(프롬프트 → 확장): 같은 세션의 가장 최근 프롬프트(10초 안, `/` 로 시작, 같은 명령 줄)에 이름을 단다.
 *  - 역순(확장 → 프롬프트): 프롬프트를 저장할 때 최근 확장 이름을 정규식보다 먼저 쓴다.
 *  - 정규식이 못 읽는 이름(플러그인 짧은 이름 → command_name 은 `plugin:이름`)도 확장으로 잡힌다.
 *  - 오탐 0: 카탈로그에 없는 이름·MCP 프롬프트·명령 줄이 아닌 턴·다른 명령 줄·창 밖 프롬프트에는 달지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, upsertMetaDocument } from '@spyglass/storage';
import { eventsCollectHandler } from '../../events';
import { handleHookHttpRequest } from '../http-entry';

const TEST_DB_PATH = join(tmpdir(), `spyglass-expansion-${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`);
let db: SpyglassDatabase;
let sid = '';

/** 공식 문서 예시 페이로드 그대로(세션·cwd 만 테스트 값). */
const expansion = (over: Record<string, unknown> = {}) => ({
  session_id: sid,
  transcript_path: '/tmp/t.jsonl',
  cwd: '/repo',
  permission_mode: 'default',
  hook_event_name: 'UserPromptExpansion',
  expansion_type: 'slash_command',
  command_name: 'my-plugin:example-skill',
  command_args: 'arg1 arg2',
  command_source: 'plugin',
  prompt: '/my-plugin:example-skill arg1 arg2',
  ...over,
});

function post(path: string, body: Record<string, unknown>): Request {
  return new Request(`http://localhost${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}
const sendExpansion = async (over: Record<string, unknown> = {}) => {
  const res = await eventsCollectHandler(post('/events', expansion(over)), db.instance);
  expect(res.status).toBe(200);
};
const sendPrompt = async (prompt: string) => {
  const res = await handleHookHttpRequest(post('/collect', { hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: '/repo', prompt }), db);
  expect(res.status).toBe(200);
};
/** 프롬프트 행을 시각을 정해 직접 넣는다(창 경계 확인용) — 훅이 남긴 행과 같은 칸. */
const seedPrompt = (id: string, at: number, preview: string, slash: string | null = null) =>
  createRequest(db.instance, { id, session_id: sid, timestamp: at, type: 'prompt', event_type: 'prompt', turn_id: `turn-${id}`, preview, slash_command: slash } as never);
const prompts = () =>
  db.instance.query("SELECT id, slash_command, tool_use_id, turn_id FROM requests WHERE session_id = ? AND type = 'prompt' ORDER BY timestamp, id")
    .all(sid) as Array<{ id: string; slash_command: string | null; tool_use_id: string | null; turn_id: string | null }>;

beforeEach(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  sid = `ex-${crypto.randomUUID()}`;
  createSession(db.instance, { id: sid, project_name: 'p', started_at: Date.now() - 60_000 });
  for (const [type, name] of [['skill', 'my-plugin:example-skill'], ['skill', 'commit']] as const) {
    upsertMetaDocument(db.instance, {
      type, name, source: 'projectSettings', source_root: '/repo',
      file_path: `/repo/.claude/skills/${name}/SKILL.md`, description: null, user_invocable: true, frontmatter_json: null, seen_at: Date.now(),
    });
  }
});
afterEach(() => {
  db.close();
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch { /* noop */ } }
});

describe('문서 순서 — 프롬프트 뒤에 확장이 온다', () => {
  it('정규식이 못 읽은 짧은 이름 입력도 확장 이름으로 직접 부름이 된다(가상 tool_use_id 까지)', async () => {
    await sendPrompt('/example-skill arg1 arg2');
    expect(prompts()[0]!.slash_command).toBeNull(); // 정규식: example-skill 은 카탈로그에 없다
    await sendExpansion();
    const [p] = prompts();
    expect(p!.slash_command).toBe('my-plugin:example-skill');
    expect(p!.tool_use_id).toBe(`slash:${p!.turn_id}`);
  });

  it('정규식이 이미 같은 이름을 달았으면 그대로(두 번 세지 않는다)', async () => {
    await sendPrompt('/commit 메시지');
    await sendExpansion({ command_name: 'commit', command_args: '메시지', command_source: 'projectSettings', prompt: '/commit 메시지' });
    expect(prompts().map((p) => p.slash_command)).toEqual(['commit']);
  });

  it('MCP 프롬프트·카탈로그에 없는 이름은 달지 않는다', async () => {
    await sendPrompt('/mcp__srv__hello x');
    await sendExpansion({ expansion_type: 'mcp_prompt', command_name: 'mcp__srv__hello', command_args: 'x', prompt: '/mcp__srv__hello x' });
    await sendPrompt('/unknown y');
    await sendExpansion({ command_name: 'unknown', command_args: 'y', prompt: '/unknown y' });
    expect(prompts().map((p) => p.slash_command)).toEqual([null, null]);
  });

  it('가장 최근 프롬프트가 명령 줄이 아니거나 다른 명령 줄이면 달지 않는다(앞 턴에 잘못 붙지 않게)', async () => {
    const now = Date.now();
    seedPrompt('a', now - 3_000, '/example-skill arg1 arg2');
    seedPrompt('b', now - 2_000, '그냥 질문');
    await sendExpansion();
    seedPrompt('c', Date.now() - 1, '/example-skill other');
    await sendExpansion();
    expect(prompts().map((p) => [p.id, p.slash_command])).toEqual([['a', null], ['b', null], ['c', null]]);
  });

  it('10초보다 오래된 프롬프트에는 달지 않는다', async () => {
    seedPrompt('old', Date.now() - 11_000, '/example-skill arg1 arg2');
    await sendExpansion();
    expect(prompts()[0]!.slash_command).toBeNull();
  });
});

describe('역순 — 확장이 먼저 도착한다', () => {
  it('프롬프트를 저장할 때 최근 확장 이름을 쓴다', async () => {
    await sendExpansion();
    await sendPrompt('/example-skill arg1 arg2');
    const [p] = prompts();
    expect(p!.slash_command).toBe('my-plugin:example-skill');
    expect(p!.tool_use_id).toBe(`slash:${p!.turn_id}`);
  });

  it('명령 줄이 다르면 쓰지 않고 정규식으로 돌아간다', async () => {
    await sendExpansion();
    await sendPrompt('/commit 다른 일');
    expect(prompts().map((p) => p.slash_command)).toEqual(['commit']);
  });
});

describe('확장이 없으면 정규식 — 대체 수단', () => {
  it('/commit 은 정규식으로 그대로 직접 부름', async () => {
    await sendPrompt('/commit 메시지');
    expect(prompts().map((p) => p.slash_command)).toEqual(['commit']);
  });
});
