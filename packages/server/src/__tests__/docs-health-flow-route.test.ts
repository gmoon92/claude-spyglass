/**
 * docs-health-flow-route.test.ts — 연계 흐름 API 계약(5.1 HR4, 메타 조수·웹 중간 대장 합의 2026-12-11).
 *
 *  GET /api/docs-health/flow?from=&to=&project= → data { range, groups, nodes, edges, top } — 기간 전체를 한 번에(가운데는 웹이 거름).
 *      상태는 /api/docs-health 와 같다(ready·stale·202·500, 같은 계산·같은 캐시 키). evidence 는 응답에 싣지 않는다.
 *  GET /api/docs-health/flow/evidence?key=&limit= → data { key, total, turns[{ session_id, turn_id, at, project, kind, excerpt }] }
 *      최근순, limit 기본 20·최대 100. key 없음 400, 모르는 key 404. excerpt = 묶음 사람 프롬프트 앞 120자.
 *  /api/docs-health 개요 응답에는 flow 를 싣지 않는다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearDocsHealthCache } from '../hit-rate/service';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-flow-')));
const ROOT = join(TMP, 'hub');
const NOW = Date.now();
let db: SpyglassDatabase;
let seq = 0;

const at = () => NOW - 60_000 + (seq += 1) * 10;
const req = (p: Record<string, unknown>): void => {
  createRequest(db.instance, {
    id: `r${seq}`, session_id: 's1', timestamp: at(), tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
const prompt = (turn: string, text: string): void =>
  req({ turn_id: turn, type: 'prompt', prompt_origin: 'human', preview: text, payload: JSON.stringify({ prompt: text, cwd: ROOT }) });
const skill = (turn: string, name: string): void =>
  req({ turn_id: turn, type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name, tool_use_id: `tu-${seq + 1}` });
const bash = (turn: string, command: string): void =>
  req({
    turn_id: turn, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
    payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }),
  });
const compact = (): void => {
  createEvent(db.instance, { event_id: `ev-${seq}`, event_type: 'PreCompact', session_id: 's1', timestamp: at(), payload: JSON.stringify({ trigger: 'auto' }) });
};

async function get(path: string): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45491${path}`), db.instance);
  return { status: res.status, body: await res.json() };
}
const KEY = 'same:skill:commit>skill:push';

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 푸시는 `Skill("push")` 로 합니다. `git push` 를 직접 실행하지 않습니다.\n');
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  const ins = db.instance.query('INSERT INTO meta_documents (type, name, source, source_root, description) VALUES (?, ?, ?, ?, ?)');
  ins.run('skill', 'commit', 'projectSettings', ROOT, '커밋');
  ins.run('skill', 'push', 'projectSettings', ROOT, '푸시');
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  // T1: commit → push 둘 다 Skill. (압축) T2: commit Skill → 손으로 git push(놓침). T3: Explore 에이전트(이웃 턴).
  prompt('s1-T1', '커밋하고 올려 줘'); skill('s1-T1', 'commit'); skill('s1-T1', 'push');
  compact();
  prompt('s1-T2', '고쳐 두고 커밋해서 올려 둬'); skill('s1-T2', 'commit'); bash('s1-T2', 'git push');
  prompt('s1-T3', '문서 찾아서 요약해 줘');
  req({ turn_id: 's1-T3', type: 'tool_call', tool_name: 'Agent', event_type: 'tool', tool_detail: 'Explore', tool_use_id: 'tu-agent' });
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('GET /api/docs-health/flow', () => {
  it('기간 전체 nodes·edges·top 을 주고 근거(evidence)는 싣지 않는다', async () => {
    clearDocsHealthCache();
    const { status, body } = await get('/api/docs-health/flow');
    expect(status).toBe(200);
    expect(body.status).toBe('ready');
    expect(Object.keys(body.data).sort()).toEqual(['edges', 'groups', 'nodes', 'range', 'top']);
    expect(body.data.groups).toBe(3);
    const e = body.data.edges.find((x: any) => x.key === KEY);
    expect(e).toEqual({ key: KEY, from: { kind: 'skill', name: 'commit' }, to: { kind: 'skill', name: 'push' }, rel: 'same', turns: 1, guided: 0, manual: 1, ruled: true });
    expect(body.data.edges.find((x: any) => x.key === 'next:skill:commit>agent:Explore')).toMatchObject({ rel: 'next', turns: 1, ruled: false });
    expect(body.data.top[0]).toBe(KEY);
    expect(body.data.nodes.find((n: any) => n.name === 'commit')).toEqual({ kind: 'skill', name: 'commit', calls: 2, self: 0, ruled: false });
  });

  it('개요 응답(/api/docs-health)에는 flow 를 싣지 않는다', async () => {
    const { body } = await get('/api/docs-health');
    expect(body.data.flow).toBeUndefined();
  });

  it('기간 밖이면 빈 흐름', async () => {
    const { body } = await get(`/api/docs-health/flow?from=${NOW + 1}&to=${NOW + 2}`);
    expect(body.data).toMatchObject({ groups: 0, nodes: [], edges: [], top: [], range: { from: NOW + 1, to: NOW + 2 } });
  });
});

describe('GET /api/docs-health/flow/evidence', () => {
  it('선의 근거 묶음을 최근순으로, 발췌·프로젝트와 함께 준다', async () => {
    const { status, body } = await get(`/api/docs-health/flow/evidence?key=${encodeURIComponent(KEY)}`);
    expect(status).toBe(200);
    expect(body.data.key).toBe(KEY);
    expect(body.data.total).toBe(2);
    expect(body.data.turns.map((t: any) => [t.turn_id, t.kind, t.project, t.excerpt])).toEqual([
      ['s1-T2', 'manual', 'hub', '고쳐 두고 커밋해서 올려 둬'],
      ['s1-T1', 'skill', 'hub', '커밋하고 올려 줘'],
    ]);
    expect(body.data.turns[0]).toMatchObject({ session_id: 's1', at: expect.any(Number) });
  });

  it('limit 으로 줄이고 total 은 그대로', async () => {
    const { body } = await get(`/api/docs-health/flow/evidence?key=${encodeURIComponent(KEY)}&limit=1`);
    expect(body.data.total).toBe(2);
    expect(body.data.turns).toHaveLength(1);
  });

  it('key 가 없으면 400, 모르는 key 는 404', async () => {
    expect((await get('/api/docs-health/flow/evidence')).status).toBe(400);
    expect((await get('/api/docs-health/flow/evidence?key=same:skill:x>skill:y')).status).toBe(404);
  });
});
