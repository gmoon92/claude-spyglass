/** GET /api/this-computer — 도는 대화의 이름표와 주소. 모두 지어낸 기록이다. */
import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getClaudeHomes, SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';

const dir = mkdtempSync(join(tmpdir(), 'this-computer-'));
let db: SpyglassDatabase;
const now = Date.now();
const get = async (path: string): Promise<{ status: number; data: any }> => {
  const res = await apiRouter(new Request(`http://x${path}`), db.instance);
  return { status: res.status, data: ((await res.json()) as { data?: unknown }).data };
};

// 시험을 돌리는 사람의 도는 대화를 읽지 않는다.
const configDir = process.env.CLAUDE_CONFIG_DIR;
beforeAll(() => {
  process.env.CLAUDE_CONFIG_DIR = join(dir, 'none');
  db = new SpyglassDatabase({ dbPath: join(dir, 'a.db'), autoInit: true });
  const session = db.instance.query('INSERT INTO sessions (id, project_name, started_at, alias_no) VALUES (?, ?, ?, ?)');
  const event = db.instance.query("INSERT INTO claude_events (event_id, event_type, session_id, transcript_path, timestamp, payload) VALUES (?, ?, ?, ?, ?, '{}')");
  const ask = db.instance.query("INSERT INTO requests (id, session_id, timestamp, type, tool_name, tool_detail, preview, prompt_origin) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  session.run('s1', 'garden', now - 60_000, 7);
  session.run('s2', 'garden', now - 3 * 86_400_000, 8);
  event.run('e1', 'UserPromptSubmit', 's1', '/made/up/home/projects/-garden/s1.jsonl', now - 50_000);
  event.run('e2', 'Stop', 's2', '/made/up/other/projects/-garden/s2.jsonl', now - 2 * 86_400_000);
  ask.run('r1', 's1', now - 50_000, 'prompt', null, null, '꽃 이름을 정리해 줘', 'human');
  ask.run('r2', 's1', now - 40_000, 'tool_call', 'Edit', 'flowers.md', null, null);
  ask.run('r3', 's2', now - 2 * 86_400_000 - 1_000, 'prompt', null, null, '물 주는 날을 적어 줘', 'human');
});
afterAll(() => {
  if (configDir === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = configDir;
  db.close(); rmSync(dir, { recursive: true, force: true });
});

it('물은 대화의 이름, 하는 일, 상태가 시작된 때를 주고, 기록에 없는 대화는 빈칸으로 준다', async () => {
  const { data } = await get('/api/this-computer/talks?ids=s1,s2,s3');
  expect(data[0]).toMatchObject({ sessionId: 's1', name: '꽃 이름을 정리해 줘', project: 'garden', aliasNo: 7, state: 'working', askedAt: now - 50_000, doing: 'flowers.md' });
  expect(data[1]).toMatchObject({ sessionId: 's2', state: 'idle', restedAt: now - 2 * 86_400_000 });
  expect(data[2]).toMatchObject({ sessionId: 's3', name: null, project: null, state: null });
});

it('ids 가 없으면 아직 열린 대화만 준다', async () => {
  expect((await get('/api/this-computer/talks')).data.map((t: { sessionId: string }) => t.sessionId)).toEqual(['s1']);
});

it('대화 글의 자리에서 설정 폴더를 안다', () => {
  expect(getClaudeHomes(db.instance).sort()).toEqual(['/made/up/home', '/made/up/other']);
});

it('도는 대화의 기록이 없는 컴퓨터에서는 알 수 없다고 답한다', async () => {
  const { status, data } = await get('/api/this-computer');
  expect(status).toBe(200);
  expect(data.claude).toBeNull();
  expect(data.talks.map((t: { cpu: number | null }) => t.cpu)).toEqual([null]);
});

it('프로세스 번호는 id 가 있어야 하고, 모르면 null', async () => {
  expect((await get('/api/this-computer/pid')).status).toBe(400);
  expect((await get('/api/this-computer/pid?id=s1')).data).toEqual({ pid: null });
});
