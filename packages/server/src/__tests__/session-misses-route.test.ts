/**
 * GET /api/sessions/:id/misses — 세션 하나의 턴별 규칙 놓침(5.2, 시안 S20) 계약.
 *
 * 운영 조건대로 만든다: 허브 CLAUDE.md 규칙(커밋 = 두 단어 서명, 웹훅 = 한 단어 `curl` 넓은 규칙), 훅이 남긴 프롬프트·도구 호출,
 * 유지보수가 찍은 턴 요약(snapshotTurnHits — 운영과 같은 판정 경로).
 *  - 놓침이 있는 턴만, 턴 시각 순. 다른 세션 턴은 섞이지 않는다.
 *  - 문서 건강 사례(GET /api/docs-health/docs/:id/cases)의 rate.rule_miss 와 세션별 놓침 합이 같다(넓은 규칙은 둘 다 0).
 *  - 판정을 찍기 전에는 judged_to null·turns 빈 배열(가짜 0 금지 — 기획 D8). 모르는 세션 404.
 *  - `/api/sessions/:id` catch-all 보다 먼저 매칭된다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { snapshotTurnHits } from '../docs-health/turn-snapshot';
import { clearDocsHealthCache } from '../hit-rate/service';

const DAY = 86_400_000;
const NOW = Date.now();
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-session-misses-')));
const ROOT = join(TMP, 'hub');
let db: SpyglassDatabase;
let seq = 0;
const ids: Record<string, number> = {};

const req = (session: string, turn: string, at: number, p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, session_id: session, turn_id: turn, timestamp: at, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
const prompt = (session: string, turn: string, at: number, text: string) =>
  req(session, turn, at, { type: 'prompt', prompt_origin: 'human', payload: JSON.stringify({ prompt: text, cwd: ROOT }) });
const bash = (session: string, turn: string, at: number, command: string) => req(session, turn, at + 10, {
  type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
  payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }),
});
const skill = (session: string, turn: string, at: number, name: string) => req(session, turn, at + 10, {
  type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name,
  payload: JSON.stringify({ cwd: ROOT, tool_name: 'Skill', tool_input: { skill: name } }),
});
const addDoc = (name: string): void => {
  ids[name] = (db.instance
    .query(`INSERT INTO meta_documents (type, name, source, source_root, description, first_seen_at) VALUES ('skill', ?, 'projectSettings', ?, ?, 0) RETURNING id`)
    .get(name, ROOT, `${name} 스킬`) as { id: number }).id;
};

async function get(path: string): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277${path}`), db.instance);
  return { status: res.status, body: await res.json() };
}

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), [
    '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.',
    '- 웹훅은 `Skill("notify")` 로 보내고 `curl` 로 부르지 않습니다.',
    '',
  ].join('\n'));
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  addDoc('commit');
  addDoc('notify');
  for (const s of ['s1', 's2', 'empty']) createSession(db.instance, { id: s, project_name: 'hub', started_at: NOW - 2 * DAY });
  const at = NOW - DAY;
  prompt('s1', 'T1', at, '이거 정리해 줘'); bash('s1', 'T1', at, 'git commit -m one');               // 놓침
  prompt('s1', 'T2', at + 60_000, '저장해 줘'); skill('s1', 'T2', at + 60_000, 'commit');           // 불림
  prompt('s1', 'T3', at + 120_000, '알림 보내'); bash('s1', 'T3', at + 120_000, 'curl https://hooks.example/x'); // 넓은 규칙 — 세지 않음
  prompt('s1', 'T4', at + 180_000, '끝내자'); bash('s1', 'T4', at + 180_000, 'git commit -m two'); // 놓침(T2 뒤 압축 없음 → 지침 적용 중이면 guided)
  prompt('s2', 'U1', at + 240_000, '다른 세션'); bash('s2', 'U1', at + 240_000, 'git commit -m other'); // 다른 세션 놓침
});
afterAll(() => {
  db.close();
  clearDocsHealthCache();
  rmSync(TMP, { recursive: true, force: true });
});

describe('GET /api/sessions/:id/misses', () => {
  it('판정을 찍기 전에는 judged_to null, turns 빈 배열 — 가짜 0 을 만들지 않는다(D8)', async () => {
    const { status, body } = await get('/api/sessions/s1/misses');
    expect(status).toBe(200);
    expect(body).toEqual({ success: true, data: { session_id: 's1', judged_to: null, turns: [] }, meta: { total: 0 } });
  });

  it('놓침이 있는 턴만 턴 시각 순으로 — 넓은 규칙·불린 턴·다른 세션은 빠진다', async () => {
    await snapshotTurnHits(db.instance, { now: NOW, retentionCutoff: NOW - 30 * DAY });
    const { status, body } = await get('/api/sessions/s1/misses');
    expect(status).toBe(200);
    expect(body.data.judged_to).toBe(NOW);
    const turns = body.data.turns as Array<{ turn_id: string; turn_at: number; misses: Array<{ doc: string; kind: string; excerpt: string }> }>;
    expect(turns.map((t) => t.turn_id)).not.toContain('T2');
    expect(turns.map((t) => t.turn_id)).not.toContain('T3');
    expect(turns[0]).toEqual({ turn_id: 'T1', turn_at: NOW - DAY, misses: [{ doc: 'commit', kind: 'skill', excerpt: 'git commit -m one' }] });
    expect(body.meta.total).toBe(turns.length);
  });

  it('세션별 놓침 합 = 문서 건강 사례의 rule_miss (같은 판정, 넓은 규칙은 둘 다 0)', async () => {
    clearDocsHealthCache();
    const count = async (doc: string) => {
      let n = 0;
      for (const s of ['s1', 's2', 'empty']) {
        const { body } = await get(`/api/sessions/${s}/misses`);
        for (const t of body.data.turns) n += t.misses.filter((m: { doc: string }) => m.doc === doc).length;
      }
      return n;
    };
    for (const doc of ['commit', 'notify']) {
      const { status, body } = await get(`/api/docs-health/docs/${ids[doc]}/cases`);
      expect(status).toBe(200);
      expect(await count(doc)).toBe(body.data.rate.rule_miss);
    }
    expect(await count('commit')).toBeGreaterThan(0);
  });

  it('놓침 없는 세션은 turns 빈 배열 — judged_to 로 「판정 전」 과 가른다', async () => {
    const { body } = await get('/api/sessions/empty/misses');
    expect(body.data).toEqual({ session_id: 'empty', judged_to: NOW, turns: [] });
  });

  it('찍은 뒤 자동 호출 대상에서 빠진 문서(disable-model-invocation)는 놓침으로 세지 않는다 — 문서 건강과 같다', async () => {
    db.instance.query(`UPDATE meta_documents SET frontmatter_json = ? WHERE id = ?`).run(JSON.stringify({ 'disable-model-invocation': true }), ids.commit);
    try {
      clearDocsHealthCache();
      const { body } = await get('/api/sessions/s1/misses');
      expect(body.data.turns).toEqual([]);
      const cases = await get(`/api/docs-health/docs/${ids.commit}/cases`);
      expect(cases.body.data.rate.rule_miss).toBe(0);
    } finally {
      db.instance.query(`UPDATE meta_documents SET frontmatter_json = NULL WHERE id = ?`).run(ids.commit);
      clearDocsHealthCache();
    }
  });

  it('모르는 세션은 404 — /api/sessions/:id catch-all 이 가로채지 않는다', async () => {
    const { status, body } = await get('/api/sessions/nope/misses');
    expect(status).toBe(404);
    expect(body).toEqual({ success: false, error: 'Session not found' });
  });
});
