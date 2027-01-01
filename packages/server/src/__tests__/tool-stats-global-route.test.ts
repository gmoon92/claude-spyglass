/**
 * tool-stats-global-route.test.ts — 도구 통계를 프로젝트 없이도 부른다 + 행마다 출처 묶음(P3, ADR-006).
 *
 * 버그(4.16 샌드박스 재현): 메타 문서 [도구] 탭이 프로젝트 '전체' 에서 요청 자체를 하지 않아 "데이터가 없습니다".
 *   서버에는 세션별·프로젝트별 API 만 있었다(`/api/projects/:name/tool-stats`).
 *
 * 단정:
 *   - GET /api/tool-stats → 모든 프로젝트 합산. ?project= 면 그 프로젝트만. from/to 범위.
 *   - 옛 /api/projects/:name/tool-stats 는 같은 응답(별칭).
 *   - 행마다 source { kind: builtin|mcp|plugin, name } — 이름 해석은 서버 한 곳(CON-023).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createEvent, createRequest, createSession, runMigrations } from '@spyglass/storage';
import { sessionsRouter } from '../routes/sessions';
import { apiRouter } from '../api';
import { toolSource } from '../mcp-tool-name';

let db: Database;
const now = Date.now();
let n = 0;
function call(session: string, tool: string, detail = 'x', ts = now - 60_000): void {
  createRequest(db, {
    id: `r${n++}`, session_id: session, timestamp: ts, type: 'tool_call',
    tool_name: tool, tool_detail: detail, event_type: 'tool', duration_ms: 100, tokens_total: 10,
  });
}

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 'a1', project_name: 'alpha', started_at: now - 3_600_000 });
  createSession(db, { id: 'b1', project_name: 'beta', started_at: now - 3_600_000 });
  call('a1', 'Bash'); call('a1', 'Bash'); call('b1', 'Bash');
  call('a1', 'mcp__redmine__getIssue');
  call('b1', 'mcp__plugin_context7_context7__query-docs');
  call('b1', 'Skill', 'commit-tools:commit');
  call('b1', 'Skill', 'commit');
  call('a1', 'Read', 'x', now - 10 * 86_400_000); // 범위 밖(10일 전)
});
afterEach(() => db.close());

async function get(path: string): Promise<Array<Record<string, unknown>>> {
  const url = new URL(`http://localhost${path}`);
  const res = sessionsRouter(new Request(url), db, url, url.pathname, 'GET');
  if (!(res instanceof Response)) throw new Error(`${path} 를 처리하지 않았다`);
  const body = (await res.json()) as { success: boolean; data: Array<Record<string, unknown>> };
  expect(body.success).toBe(true);
  return body.data;
}
const byName = (rows: Array<Record<string, unknown>>) => Object.fromEntries(rows.map((r) => [r.tool_name as string, r]));

describe('GET /api/tool-stats — 프로젝트 없이 전체', () => {
  it('프로젝트를 고르지 않아도 모든 프로젝트 합산(빈 표가 아니다, CON-022)', async () => {
    const rows = byName(await get('/api/tool-stats'));
    expect(rows.Bash.call_count).toBe(3);
    expect(rows['mcp__redmine__getIssue'].call_count).toBe(1);
  });

  it('?project= 면 그 프로젝트만, from 으로 기간', async () => {
    expect(byName(await get('/api/tool-stats?project=alpha')).Bash.call_count).toBe(2);
    const recent = byName(await get(`/api/tool-stats?from=${now - 86_400_000}`));
    expect(recent.Read).toBeUndefined();
    expect(byName(await get('/api/tool-stats')).Read.call_count).toBe(1);
  });

  it('API 진입점(apiRouter)에서도 다른 라우터에 가로채이지 않고 도달한다', async () => {
    const res = await apiRouter(new Request('http://localhost/api/tool-stats'), db);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ tool_name: string }> };
    expect(body.data.some((r) => r.tool_name === 'Bash')).toBe(true);
  });

  it('옛 프로젝트 경로는 같은 응답(별칭)', async () => {
    expect(await get('/api/projects/alpha/tool-stats')).toEqual(await get('/api/tool-stats?project=alpha'));
  });

  it('행마다 출처: 기본·MCP 서버·플러그인', async () => {
    const rows = byName(await get('/api/tool-stats'));
    expect(rows.Bash.source).toEqual({ kind: 'builtin', name: null });
    expect(rows['mcp__redmine__getIssue'].source).toEqual({ kind: 'mcp', name: 'redmine' });
    expect(rows['mcp__plugin_context7_context7__query-docs'].source).toEqual({ kind: 'plugin', name: 'context7_context7' });
    expect(rows['Skill(commit-tools:commit)'].source).toEqual({ kind: 'plugin', name: 'commit-tools' });
    expect(rows['Skill(commit)'].source).toEqual({ kind: 'builtin', name: null });
  });

  it.each(['Bearer ', 'Authorization: Basic ', 'password: ', 'ghp_'])('이름표의 괄호 앞에서 잘린 키도 가린다: %s', async (head) => {
    const key = 'mAdeUpKeyForTest'.repeat(6);
    for (const tool of ['Agent', 'Skill']) call('a1', tool, `배포 서버 점검 ${head}${key}`.slice(0, 80));
    const names = (await get('/api/tool-stats')).map((r) => r.tool_name as string).filter((name) => name.includes('배포 서버 점검'));
    expect(names.toSorted()).toEqual(['Agent', 'Skill'].map((tool) => `${tool}(배포 서버 점검 ${head === 'ghp_' ? '' : head}[가림])`));
  });
});

describe('GET /api/tool-stats/turns — 도구 하나를 쓴 요청', () => {
  const ask = (id: string, turn: string, at: number, text: string): void => {
    createRequest(db, { id, session_id: 'a1', turn_id: turn, timestamp: at, type: 'prompt', event_type: 'user_prompt', preview: text });
  };
  const used = (id: string, turn: string, tool: string, at: number, detail = 'x'): void => {
    createRequest(db, { id, session_id: 'a1', turn_id: turn, timestamp: at, type: 'tool_call', tool_name: tool, tool_detail: detail, event_type: 'tool', duration_ms: 1 });
  };
  const failed = (id: string, tool: string, at: number, more: object = {}): void => {
    createEvent(db, { event_id: id, event_type: 'PostToolUseFailure', session_id: 'a1', timestamp: at, payload: JSON.stringify({ tool_name: tool, tool_input: {}, ...more }) });
  };
  const turnsOf = async (query: string) => (await get(`/api/tool-stats/turns?${query}`)).map((r) => [r.turnId, r.text]);

  it('요청마다 한 줄, 새것부터. 스킬은 이름까지 같은 것만', async () => {
    ask('p1', 't1', now - 50_000, '장바구니 고쳐 줘');
    ask('p2', 't2', now - 30_000, '배포해 줘');
    used('u1', 't1', 'Grep', now - 49_000);
    used('u2', 't1', 'Grep', now - 48_000);
    used('u3', 't2', 'Grep', now - 29_000);
    used('u4', 't2', 'Skill', now - 28_000, '배포 절차');
    expect(await turnsOf('tool=Grep')).toEqual([['t2', '배포해 줘'], ['t1', '장바구니 고쳐 줘']]);
    expect(await turnsOf(`tool=${encodeURIComponent('Skill(배포 절차)')}`)).toEqual([['t2', '배포해 줘']]);
  });

  it('실패는 도구 통계의 실패와 같은 것만 세고, 바로 앞에 온 요청에 잇는다. 사람이 멈춘 것은 뺀다', async () => {
    ask('p1', 't1', now - 50_000, '장바구니 고쳐 줘');
    ask('p2', 't2', now - 30_000, '배포해 줘');
    failed('f1', 'Grep', now - 40_000);
    failed('f2', 'Grep', now - 20_000, { is_interrupt: true });
    failed('f3', 'Edit', now - 20_000);
    expect(await turnsOf('tool=Grep&failed=1')).toEqual([['t1', '장바구니 고쳐 줘']]);
  });

  it('도구를 안 주면 400', async () => {
    const url = new URL('http://localhost/api/tool-stats/turns');
    expect((sessionsRouter(new Request(url), db, url, url.pathname, 'GET') as Response).status).toBe(400);
  });
});

describe('toolSource — 이름 해석 한 곳', () => {
  it.each([
    ['Read', { kind: 'builtin', name: null }],
    ['Agent(general-purpose)', { kind: 'builtin', name: null }],
    ['Agent(pr-review-toolkit:code-reviewer)', { kind: 'plugin', name: 'pr-review-toolkit' }],
    ['mcp__claude-in-chrome__navigate', { kind: 'mcp', name: 'claude-in-chrome' }],
    ['mcp__plugin_easel_easel__chart', { kind: 'plugin', name: 'easel_easel' }],
    ['mcp__broken', { kind: 'builtin', name: null }],
  ])('%s', (label, want) => {
    expect(toolSource(label)).toEqual(want as never);
  });
});
