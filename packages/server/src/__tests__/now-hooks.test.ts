/** /api/now 를 실제 훅 차례로 본다 — 기록은 모두 수집 입구(/collect, /events)를 거쳐 들어간다. */
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NowLeftResponse, NowResponse, TalkShape, TalksResponse, ToolCallsResponse } from '@spyglass/types';
import { drainRecountQueue, RECOUNT_KINDS, SpyglassDatabase } from '@spyglass/storage';
import { readAlertFacts } from '../alerts/facts';
import { apiRouter } from '../api';
import { eventsCollectHandler } from '../events';
import { handleHookHttpRequest } from '../hook';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = new Date(2027, 0, 1, 15, 0, 0).getTime();
const TOOL_HOOKS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit'];
let dir: string;
let db: SpyglassDatabase;
let clock: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'now-hooks-'));
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  clock = NOW - 20 * MIN;
});
afterEach(() => { setSystemTime(); db.close(); rmSync(dir, { recursive: true, force: true }); });

/** 앞의 훅에서 after 만큼 지난 때에 훅 하나. */
async function hook(name: string, over: Record<string, unknown> = {}, after = 1_000): Promise<void> {
  clock += after;
  setSystemTime(new Date(clock));
  const body = JSON.stringify({ hook_event_name: name, session_id: 's1', cwd: dir, ...over });
  const req = new Request('http://x/', { method: 'POST', body });
  const res = TOOL_HOOKS.includes(name) ? await handleHookHttpRequest(req, db) : await eventsCollectHandler(req, db.instance);
  expect(res.status).toBe(200);
}
const bash = (id: string, command: string, agent?: string): Record<string, unknown> =>
  ({ tool_name: 'Bash', tool_use_id: id, tool_input: { command }, ...(agent ? { agent_id: agent, agent_type: 'Explore' } : {}) });
const ask = async (id: string, command: string, agent?: string): Promise<void> => {
  await hook('PreToolUse', bash(id, command, agent));
  await hook('PermissionRequest', bash(id, command, agent), 50);
};
const run = async (id: string, command: string, agent?: string): Promise<void> => {
  await hook('PreToolUse', bash(id, command, agent));
  await done(id, command, agent);
};
const done = async (id: string, command: string, agent?: string): Promise<void> => {
  await hook('PostToolUse', { ...bash(id, command, agent), tool_response: { stdout: 'ok' } });
  await hook('PostToolBatch', agent ? { agent_id: agent, agent_type: 'Explore' } : {}, 10);
};
/** 알림에는 어느 에이전트가 물었는지 없다. */
const notified = (): Promise<void> => hook('Notification', { notification_type: 'permission_prompt' }, 6_000);

async function get<T>(path: string, at: number): Promise<T> {
  setSystemTime(new Date(at));
  return ((await (await apiRouter(new Request(`http://x${path}`), db.instance)).json()) as { data: T }).data;
}
const now = (at = clock + 1_000): Promise<NowResponse> => get('/api/now', at);
const asked = async (): Promise<Array<string | null>> => (await now()).waiting.map((w) => w.text);

describe('하위 에이전트의 물음', () => {
  beforeEach(async () => {
    await hook('UserPromptSubmit', { prompt: '세 폴더를 나눠서 정리해 줘' });
    for (const agent of ['a1', 'a2']) await hook('SubagentStart', { agent_id: agent, agent_type: 'Explore' });
    await ask('t1', 'rm -r out', 'a1');
    await notified();
  });

  it('다른 하위 에이전트가 일해도 남는다', async () => {
    await run('t2', 'ls', 'a2');
    expect((await now()).waiting).toMatchObject([{ kind: 'permission', text: 'rm -r out', at: NOW - 20 * MIN + 4_050 }]);
  });
  it('주 대화가 일하거나 답을 마쳐도 남는다', async () => {
    await run('t3', 'ls');
    expect(await asked()).toEqual(['rm -r out']);
    await hook('Stop');
    await hook('Notification', { notification_type: 'idle_prompt' }, MIN);
    expect(await asked()).toEqual(['rm -r out']);
  });
  it('허락한 뒤 그 에이전트가 일하면 사라진다', async () => {
    await done('t1', 'rm -r out', 'a1');
    expect(await now()).toMatchObject({ waiting: [], running: [{ sessionId: 's1' }] });
  });
  it('둘이 물으면 먼저 물은 것을 보이고, 그것이 풀리면 다음 것을 보인다', async () => {
    await ask('t4', 'rm -r tmp', 'a2');
    expect(await asked()).toEqual(['rm -r out']);
    await done('t1', 'rm -r out', 'a1');
    expect(await asked()).toEqual(['rm -r tmp']);
  });
  it('끝난 에이전트의 물음은 뺀다', async () => {
    await hook('SubagentStop', { agent_id: 'a1', agent_type: 'Explore' });
    expect(await asked()).toEqual([]);
  });
  it('내가 다음 말을 했으면 창은 이미 닫힌 것이다. 저절로 들어온 말은 닫지 않는다', async () => {
    await hook('UserPromptSubmit', { prompt: '<task-notification>\n<task-id>x</task-id>\n</task-notification>' });
    expect(await asked()).toEqual(['rm -r out']);
    await hook('UserPromptSubmit', { prompt: '그만하고 목록만 보여 줘' });
    expect(await asked()).toEqual([]);
  });
  it('주 대화만 일하다 조용해져도 하루를 기다리고, 그 뒤에는 하다 만 일에 물음으로 남는다', async () => {
    await run('t3', 'ls');
    expect((await now(clock + 31 * MIN)).waiting).toMatchObject([{ text: 'rm -r out' }]);
    const { rows } = await get<NowLeftResponse>('/api/now/left', clock + DAY + MIN);
    expect(rows).toMatchObject([{ kind: 'question', items: ['rm -r out'] }]);
  });
});

it('주 대화가 묻는 동안 뒤에서 하위 에이전트가 일해도 물음이 남는다', async () => {
  await hook('UserPromptSubmit', { prompt: '정리해 줘' });
  await ask('t1', 'git push');
  await run('t2', 'ls', 'a1');
  expect(await asked()).toEqual(['git push']);
});

describe('도구를 나란히 부를 때', () => {
  beforeEach(async () => {
    await hook('UserPromptSubmit', { prompt: '두 파일을 지워 줘' });
    await ask('t1', 'rm a.md');
    await hook('PreToolUse', bash('t2', 'rm b.md'), 300);
  });

  it('바로 뒤에 시작하거나 끝난 다른 호출은 물음을 풀지 않는다. 물은 호출이 끝나야 풀린다', async () => {
    await hook('PostToolUse', { ...bash('t2', 'rm b.md'), tool_response: { stdout: '' } }, 9_000);
    expect(await asked()).toEqual(['rm a.md']);
    await hook('PostToolUse', { ...bash('t1', 'rm a.md'), tool_response: { stdout: '' } }, 9_000);
    expect(await asked()).toEqual([]);
  });
  it('다른 호출의 실패도 풀지 않는다', async () => {
    await hook('PostToolUseFailure', { ...bash('t2', 'rm b.md'), error: 'Exit code 1' }, 9_000);
    expect(await asked()).toEqual(['rm a.md']);
    await hook('PostToolUseFailure', { ...bash('t1', 'rm a.md'), error: 'Exit code 1' }, 9_000);
    expect(await asked()).toEqual([]);
  });
  it('거절하면 끝난 기록이 없다. 한참 뒤에 시작한 다음 호출이 오면 풀린 것이다', async () => {
    await hook('PreToolUse', bash('t3', 'ls'), 20_000);
    expect(await asked()).toEqual([]);
  });
});

describe('같은 대화를 두 창에서 열었을 때', () => {
  it('한 창을 닫은 뒤 남은 창이 물으면 보인다', async () => {
    await hook('UserPromptSubmit', { prompt: '정리해 줘' });
    await hook('SessionEnd', { reason: 'other' });
    expect(await asked()).toEqual([]);
    await ask('t1', 'git push');
    expect(await asked()).toEqual(['git push']);
  });
  it('마지막 창까지 닫으면 빠진다', async () => {
    await hook('UserPromptSubmit', { prompt: '정리해 줘' });
    await ask('t1', 'git push');
    await hook('SessionEnd', { reason: 'other' });
    expect(await now()).toMatchObject({ waiting: [], running: [], finished: { rows: [] } });
  });
});

describe('상태를 바꾸지 않는 기록', () => {
  const finish = async (): Promise<void> => {
    await hook('UserPromptSubmit', { prompt: '보고서를 써 줘' });
    await hook('Stop');
  };
  const answered = async (): Promise<void> => {
    expect(await now(clock + 6 * MIN)).toMatchObject({ running: [], finished: { rows: [{ sessionId: 's1' }] } });
  };

  it('닫았다가 이어 열기만 하면 답이 와 있는 채다', async () => {
    await finish();
    await hook('SessionEnd', { reason: 'other' });
    await hook('SessionStart', { source: 'resume' });
    await answered();
  });
  it('손으로 압축만 하면 답이 와 있는 채다', async () => {
    await finish();
    await hook('PreCompact', { trigger: 'manual' });
    await hook('SessionStart', { source: 'compact' });
    await hook('PostCompact', { trigger: 'manual' });
    await answered();
  });
  it('도는 중에 저절로 압축되면 그대로 도는 중이다', async () => {
    await hook('UserPromptSubmit', { prompt: '보고서를 써 줘' });
    await run('t1', 'ls');
    await hook('PreCompact', { trigger: 'auto' });
    await hook('SessionStart', { source: 'compact' });
    await hook('PostCompact', { trigger: 'auto' });
    expect(await now()).toMatchObject({ running: [{ sessionId: 's1' }], settling: [], finished: { rows: [] } });
  });
});

describe('치우기', () => {
  const away = (body: object): Promise<Response> => apiRouter(new Request('http://x/api/now/away', { method: 'POST', body: JSON.stringify(body) }), db.instance);

  it('화면이 본 물음만 치운다. 그사이 온 새 물음은 남는다', async () => {
    await hook('UserPromptSubmit', { prompt: '정리해 줘' });
    await ask('t1', 'git push');
    const [seen] = (await now()).waiting;
    await done('t1', 'git push');
    await ask('t2', 'git tag v1');
    expect((await away({ key: seen.key, kind: seen.kind, at: seen.at })).status).toBe(200);
    expect(await asked()).toEqual(['git tag v1']);
    const [next] = (await now()).waiting;
    await away({ key: next.key, kind: next.kind, at: next.at });
    expect(await asked()).toEqual([]);
    // 늦게 도착한 앞의 치우기가 뒤의 것을 되살리지 않는다.
    await away({ key: seen.key, kind: seen.kind, at: seen.at });
    expect(await asked()).toEqual([]);
  });

  it('한 에이전트의 물음을 치워도 다른 에이전트의 물음은 남는다. 하다 만 일에서도 같다', async () => {
    await hook('UserPromptSubmit', { prompt: '나눠서 정리해 줘' });
    await ask('t1', 'rm -r out', 'a1');
    await ask('t2', 'rm -r tmp', 'a2');
    const [seen] = (await now()).waiting;
    expect(seen.text).toBe('rm -r out');
    await away({ key: seen.key, kind: seen.kind, at: seen.at });
    expect(await asked()).toEqual(['rm -r tmp']);
    expect((await get<NowLeftResponse>('/api/now/left', clock + DAY + MIN)).rows).toMatchObject([{ items: ['rm -r tmp'] }]);
  });

  it('물음의 수는 메뉴 막대, 알림, 「대화」가 하루 내내 같고, 그 뒤에는 하다 만 일에만 있다', async () => {
    const start = async (id: string, answered = true): Promise<void> => {
      const from = { session_id: id };
      await hook('UserPromptSubmit', { ...from, prompt: '결과 폴더를 정리해 줘' });
      await hook('PreToolUse', { ...from, ...bash(`${id}-1`, 'ls') });
      await hook('PostToolUse', { ...from, ...bash(`${id}-1`, 'ls'), tool_response: { stdout: 'ok' } });
      if (answered) db.instance.query("INSERT INTO requests (id, session_id, timestamp, type, preview) VALUES (?, ?, ?, 'response', '폴더를 봤습니다.')").run(`answer-${id}`, id, clock);
      await hook('PreToolUse', { ...from, ...bash(`${id}-2`, 'rm -r out') });
      await hook('PermissionRequest', { ...from, ...bash(`${id}-2`, 'rm -r out') }, 50);
    };
    for (const id of ['kept', 'away', 'answered']) await start(id);
    await start('first', false); // 첫 부탁에서 바로 물어 아직 답이 없다
    await hook('PostToolUse', { session_id: 'answered', ...bash('answered-2', 'rm -r out'), tool_response: { stdout: 'ok' } });
    await hook('Stop', { session_id: 'answered' });
    const seen = (await now()).waiting.find((w) => w.sessionId === 'away')!;
    await away({ key: seen.key, kind: seen.kind, at: seen.at });

    while (drainRecountQueue(db.instance, RECOUNT_KINDS) > 0);

    const asked = clock;
    const both = ['first', 'kept'];
    const placesAt = async (at: number) => ({
      // desktop tray-state.js 가 세는 대로.
      tray: (await now(at)).waiting.filter((w) => w.kind !== 'stuck').map((w) => w.sessionId).sort(),
      alerts: readAlertFacts(db.instance, at).asks.map((a) => a.session_id).sort(),
      talks: (await get<TalksResponse>('/api/talks', at)).rows.filter((r) => r.waiting).map((r) => r.sessionId).sort(),
      left: (await get<NowLeftResponse>('/api/now/left', at)).rows.filter((r) => r.kind === 'question').map((r) => r.sessionId).sort(),
    });
    for (const after of [MIN, 31 * MIN, 23 * 60 * MIN]) {
      expect(await placesAt(asked + after)).toEqual({ tray: both, alerts: both, talks: both, left: [] });
    }
    expect(await placesAt(asked + DAY + MIN)).toEqual({ tray: [], alerts: [], talks: [], left: both });
  });
});

it('계속 실패하는 대화의 상태는 「오늘」, 「대화」, 그림이 같다. 답을 마쳐야 멈춘 것이다', async () => {
  const fail = async (i: number): Promise<void> => {
    await hook('PreToolUse', bash(`f${i}`, 'cat sales.csv'));
    await hook('PostToolUseFailure', { ...bash(`f${i}`, 'cat sales.csv'), error: 'Exit code 1\ncat: sales.csv: No such file or directory' });
  };
  const seen = async () => {
    const [today, { rows: [talk] }, { live }] = [await now(), await get<TalksResponse>('/api/talks?id=s1', clock + 1_000), await get<TalkShape>('/api/picture/talk?id=s1', clock + 1_000)];
    return { today: today.waiting.map((w) => [w.kind, w.stopped ?? false]), running: today.running.length, talk: [talk.state, talk.live], live };
  };
  await hook('UserPromptSubmit', { prompt: '판매 표를 읽어 줘' });
  expect(await seen()).toEqual({ today: [], running: 1, talk: ['running', true], live: true });
  for (const i of [1, 2, 3]) await fail(i);
  expect(await seen()).toEqual({ today: [['stuck', false]], running: 0, talk: ['stuck', true], live: true });
  await hook('Stop');
  expect(await seen()).toEqual({ today: [['stuck', true]], running: 0, talk: ['stuck', false], live: false });
  await hook('SessionEnd');
  expect(await seen()).toEqual({ today: [], running: 0, talk: ['ended', false], live: false });
});

describe('요청 기록의 상태', () => {
  const calls = async (): Promise<string[]> =>
    (await get<ToolCallsResponse>(`/api/usage/tool-calls?from=${NOW - 60 * MIN}`, clock + 1_000)).rows.map((c) => `${c.detail} ${c.state}`);

  beforeEach(() => hook('UserPromptSubmit', { prompt: '정리해 줘' }));

  it('허락을 기다림은 물은 그 호출에만 붙는다', async () => {
    await ask('t1', 'rm -r out', 'a1');
    await hook('PreToolUse', bash('t2', 'bun test', 'a2'));
    expect(await calls()).toEqual(['bun test running', 'rm -r out asking']);
  });
  it('내가 끊은 호출과 거절한 호출은 하는 중이 아니다', async () => {
    await hook('PreToolUse', bash('t1', 'sleep 900'));
    await hook('PostToolUseFailure', { ...bash('t1', 'sleep 900'), error: 'interrupted', is_interrupt: true });
    await ask('t2', 'rm -r out');
    await run('t3', 'ls');
    await hook('PreToolUse', bash('t4', 'bun test'));
    expect(await calls()).toEqual(['bun test running', 'ls done']);
  });
});

it('하위 에이전트 둘이 같은 도구에서 막혀도 줄은 하나다', async () => {
  await hook('UserPromptSubmit', { prompt: '정리해 줘' });
  for (const agent of ['a1', 'a2']) {
    for (let i = 0; i < 3; i++) {
      await hook('PreToolUse', bash(`${agent}${i}`, 'cat none.md', agent));
      await hook('PostToolUseFailure', { ...bash(`${agent}${i}`, 'cat none.md', agent), error: 'Exit code 1\ncat: none.md: No such file or directory' });
    }
  }
  const keys = (await now()).waiting.map((w) => w.key);
  expect(keys).toEqual(['stuck:s1:Bash']);
});

it('프로젝트마다 가릴 때 쓸 번호를 준다', async () => {
  await hook('UserPromptSubmit', { prompt: '정리해 줘' });
  await ask('t1', 'git push');
  expect((await now()).waiting[0].projectAliasNo).toBe(1);
});
