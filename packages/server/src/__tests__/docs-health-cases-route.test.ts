/**
 * GET /api/docs-health/docs/:docId/cases — 판정 대기·판정 기록·히트율 구성 계약 (HR3a 5.1)
 *
 * 운영 조건대로 만든다: 카탈로그 문서(사용자 설정 스킬), 훅이 남긴 프롬프트(미리보기 원문)·도구 호출, 판정 표(083).
 *  - pending: 안 불린 사람 턴 묶음 중 설명과 겹치는 것 — 겹친 말·발췌·점수·대신 한 일(도구 많은 순 3개).
 *  - 판정한 묶음은 pending 에서 빠지고 judged 로 간다. rate.judged_miss = 맞음 수. 판정은 캐시 없이 바로 반영.
 *  - 자동 호출 대상 아님(K2)은 pending 없이 auto_invocable=false. 모르는 id 는 404.
 *  - /api/docs-health 응답에는 후보 원문(miss)을 싣지 않는다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, upsertDocVerdict } from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearDocsHealthCache, computeDocsHealth, setDocsHealthRunner } from '../hit-rate/service';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-docs-cases-'));
let db: SpyglassDatabase;
const NOW = Date.now();
let seq = 0;
let commitId = 0;
let manualId = 0;

const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, timestamp: NOW - 600_000 + seq * 1000, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
const prompt = (turn: string, text: string): void =>
  req({ session_id: 's1', turn_id: turn, type: 'prompt', preview: text, prompt_origin: 'human' });
const tool = (turn: string, name: string, detail = 'x'): void =>
  req({ session_id: 's1', turn_id: turn, type: 'tool_call', tool_name: name, event_type: 'tool', tool_detail: detail });
const addDoc = (name: string, description: string, frontmatter: string | null = null): number =>
  (
    db.instance
      .query(
        `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, frontmatter_json, first_seen_at)
         VALUES ('skill', ?, 'userSettings', '/home/u/.claude', ?, ?, ?, 0) RETURNING id`,
      )
      .get(name, `/home/u/.claude/skills/${name}/SKILL.md`, description, frontmatter) as { id: number }
  ).id;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TEST_DIR, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  commitId = addDoc('commit', '변경사항을 분석해 커밋 메시지를 쓰고 커밋합니다. 커밋 나누기·커밋 메시지 작성 요청에 사용하세요.');
  manualId = addDoc('release', '릴리스 노트를 쓰고 변경사항 커밋 메시지를 모읍니다.', JSON.stringify({ 'disable-model-invocation': true }));
  // T1 놓침 후보(손으로 Bash 셋·Read 하나), T2 놓침 후보 → 판정 "맞음", T3 스킬로 불림, T4 무관
  prompt('T1', '변경사항 커밋 메시지 써서 커밋 나눠줘');
  tool('T1', 'Bash'); tool('T1', 'Bash'); tool('T1', 'Bash'); tool('T1', 'Read');
  prompt('T2', '오늘 변경사항 커밋 메시지 작성해서 커밋 나누기');
  tool('T2', 'Edit');
  prompt('T3', '커밋 메시지 작성해 커밋해줘');
  tool('T3', 'Skill', 'commit');
  prompt('T4', '로그인 화면 버튼 색 바꿔');
});
afterAll(() => {
  db.close();
  clearDocsHealthCache();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

async function get(path: string): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277${path}`), db.instance);
  return { status: res.status, body: await res.json() };
}

describe('GET /api/docs-health/docs/:docId/cases', () => {
  it('판정 대기 후보 — 겹친 말·발췌·점수·대신 한 일, 히트율 구성', async () => {
    clearDocsHealthCache();
    const { status, body } = await get(`/api/docs-health/docs/${commitId}/cases`);
    expect(status).toBe(200);
    expect(body.status).toBe('ready');
    const d = body.data;
    expect(d.doc_id).toBe(commitId);
    expect(d.auto_invocable).toBe(true);
    expect(d.description_empty).toBe(false);
    expect(d.human_turns).toBe(4);
    expect(d.human_turns_min).toBe(20);
    expect(d.pending.map((p: any) => p.turn_id).sort()).toEqual(['T1', 'T2']);
    const t1 = d.pending.find((p: any) => p.turn_id === 'T1');
    expect(t1).toMatchObject({ session_id: 's1', excerpt: '변경사항 커밋 메시지 써서 커밋 나눠줘', excerpt_source: 'raw', source: 'match', name_hit: false });
    expect(t1.overlap).toContain('변경사항');
    expect(t1.instead_tools).toEqual(['Bash', 'Read']);
    expect(t1.score).toBeGreaterThan(0);
    expect(d.judged).toEqual([]);
    expect(d.rate).toEqual({ called: 1, rule_miss: 0, recall_miss: 0, judged_miss: 0, misfire: 0, held: 0 });
    expect(d.suggest).toEqual({ add_words: [], counter_words: [], missed_excerpts: [], counter_excerpts: [] });
  });

  it('판정하면 바로 pending 에서 빠지고 judged·judged_miss 로 간다(판정은 캐시하지 않음)', async () => {
    upsertDocVerdict(db.instance, { turn_id: 'T2', kind: 'skill', name: 'commit', verdict: 'yes', judged_at: NOW });
    const { body } = await get(`/api/docs-health/docs/${commitId}/cases`);
    expect(body.data.pending.map((p: any) => p.turn_id)).toEqual(['T1']);
    expect(body.data.judged).toHaveLength(1);
    expect(body.data.judged[0]).toMatchObject({ turn_id: 'T2', verdict: 'yes', excerpt_source: 'raw', judged_at: NOW });
    expect(body.data.rate.judged_miss).toBe(1);
  });

  it('접힌 사본의 번호로 열고 판정해도 같은 문서다 — 저장된 판정을 잃지 않고 설명은 기준 벌의 것이다', async () => {
    const copyId = (db.instance.query(
      `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at)
       VALUES ('skill', 'commit', 'projectSettings', '/home/u/.claude/.tmp/x', '/home/u/.claude/.tmp/x/.claude/skills/commit/SKILL.md', '사본', 0) RETURNING id`,
    ).get() as { id: number }).id;
    const verdict = (method: string, qs: string, body?: unknown) =>
      apiRouter(new Request(`http://127.0.0.1:45277/api/docs-health/verdicts${qs}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), db.instance);
    try {
      clearDocsHealthCache();
      const byCopy = await get(`/api/docs-health/docs/${copyId}/cases`);
      const byMain = await get(`/api/docs-health/docs/${commitId}/cases`);
      expect(byCopy.body.data).toEqual(byMain.body.data);
      expect(byCopy.body.data.judged.map((j: any) => j.turn_id)).toEqual(['T2']);
      expect((await verdict('POST', '', { turn_id: 'T1', doc_id: copyId, verdict: 'no' })).status).toBe(200);
      expect((await get(`/api/docs-health/docs/${commitId}/cases`)).body.data.judged.map((j: any) => j.turn_id).sort()).toEqual(['T1', 'T2']);
      const { body } = await get('/api/docs-health');
      const row = body.data.docs.find((d: any) => d.name === 'commit');
      expect(row.locations.map((l: any) => l.id)).toContain(copyId);

      // 사본이 지워져도 그 번호는 같은 문서를 연다
      db.instance.query('UPDATE meta_documents SET deleted_at = 1 WHERE id = ?').run(copyId);
      clearDocsHealthCache();
      const main = await get(`/api/docs-health/docs/${commitId}/cases`);
      expect(await get(`/api/docs-health/docs/${copyId}/cases`)).toEqual(main);
      const effect = await get(`/api/docs-health/docs/${commitId}/effect`);
      expect(effect.status).toBe(200);
      expect(await get(`/api/docs-health/docs/${copyId}/effect`)).toEqual(effect);
      expect(await get(`/api/docs-health/docs/${copyId}/name`)).toEqual({ status: 200, body: { success: true, data: { kind: 'skill', name: 'commit' } } });
      expect((await get('/api/docs-health/docs/999999/name')).status).toBe(404);
    } finally {
      await verdict('DELETE', `?turn_id=T1&doc_id=${copyId}`);
      db.instance.query('DELETE FROM meta_documents WHERE id = ?').run(copyId);
      clearDocsHealthCache();
    }
  });

  it('판정된 사례로 넣을 말·복사용 발췌를 만든다(HR3b) — 설명에 이미 있는 말은 넣지 않는다', async () => {
    upsertDocVerdict(db.instance, { turn_id: 'T1', kind: 'skill', name: 'commit', verdict: 'yes', judged_at: NOW + 1 });
    upsertDocVerdict(db.instance, { turn_id: 'T3', kind: 'skill', name: 'commit', verdict: 'yes', judged_at: NOW + 2 });
    upsertDocVerdict(db.instance, { turn_id: 'T4', kind: 'skill', name: 'commit', verdict: 'no', judged_at: NOW + 3 });
    const { body } = await get(`/api/docs-health/docs/${commitId}/cases`);
    const s = body.data.suggest;
    // 맞음 3개(T1·T2·T3) 모두에 나오는 말은 커밋·메시지뿐이고 둘 다 설명에 있다.
    expect(s.add_words).toEqual([]);
    expect(s.missed_excerpts).toHaveLength(3);
    expect(s.missed_excerpts[0]).toBe('커밋 메시지 작성해 커밋해줘');
    expect(s.counter_words).toEqual([]); // 아님 1개 — 반례 문턱(2) 미만
    expect(s.counter_excerpts).toEqual(['로그인 화면 버튼 색 바꿔']);
  });

  it('자동 호출 대상 아님(K2)은 후보 없이 auto_invocable=false', async () => {
    const { body } = await get(`/api/docs-health/docs/${manualId}/cases`);
    expect(body.data.auto_invocable).toBe(false);
    expect(body.data.pending).toEqual([]);
    expect(body.data.rate.judged_miss).toBe(0);
    expect(body.data.suggest.missed_excerpts).toEqual([]);
  });

  it('읽지 못한 규칙이 있는 값이면 rules_unread 와 stale — 화면이 다시 읽을 수 있게', async () => {
    clearDocsHealthCache();
    const path = `/api/docs-health/docs/${commitId}/cases`;
    expect((await get(path)).body.data.rules_unread).toBe(false);
    clearDocsHealthCache();
    setDocsHealthRunner({
      compute: async (range, now) => ({ ...computeDocsHealth(db.instance, range, now), rules_unread: true }),
      computeTurnHits: () => Promise.reject(new Error('unused')),
    });
    try {
      expect((await get(path)).status).toBe(202);
      await new Promise((ok) => setTimeout(ok, 1));
      expect((await get(path)).body).toMatchObject({ status: 'stale', data: { rules_unread: true }, retry_after_ms: expect.any(Number) });
    } finally {
      setDocsHealthRunner(null);
      clearDocsHealthCache();
    }
  });

  it('모르는 문서는 404', async () => {
    const { status } = await get('/api/docs-health/docs/999999/cases');
    expect(status).toBe(404);
  });

  it('/api/docs-health 개요 응답에는 후보 원문(miss)이 없고 문서 행에 recall_miss 가 있다', async () => {
    const { body } = await get('/api/docs-health');
    expect('miss' in body.data).toBe(false);
    const row = body.data.docs.find((r: any) => r.name === 'commit');
    expect(row.recall_miss).toBe(0);
  });
});
