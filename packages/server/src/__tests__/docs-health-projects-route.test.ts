/**
 * GET /api/docs-health/docs/:docId/projects — 프로젝트 비교 계약 (HR5 5.2, 기획 hitrate-plan 4절)
 *
 * 운영 조건대로 만든다: hub 의 스킬 파일을 toy 가 링크로 같이 쓰고(같은 실제 파일), lab 에는 같은 이름의 다른 파일이 있다.
 * 규칙 문서(CLAUDE.md)는 hub 에만 있다.
 *  - 행 = 같은 파일을 쓰는 프로젝트(hub·toy). 이름만 같은 lab 문서의 호출·놓침은 섞이지 않는다.
 *  - 불림 = 기간 안 그 프로젝트에서 이 문서를 부른 턴, 규칙 놓침 = 문서 건강이 센 것을 프로젝트로 나눈 것, 판정된 놓침 = 판정 "맞음".
 *  - has_rule = 그 프로젝트에 걸리는 규칙(저장소 규칙 또는 사용자 전역 규칙)이 있나. 놓침이 있으면 규칙으로 센 것이라 있다.
 *    찾지 못했는데 그 프로젝트의 규칙 파일을 읽지 못했으면 null(모름) — 그동안 상태는 stale 이고, 읽히면 스스로 새 값이 된다.
 *  - 계산은 문서 건강 Worker 에만 맡긴다: 값이 없으면 202, 지난 값은 stale, Worker 가 없으면 500(메인 스레드에서 대신 하지 않는다).
 *    판정을 저장·삭제하면 메모를 버린다. 상태 전이 자체는 session-misses-route.test.ts 가 본다(같은 worker-memo).
 *  - 프로젝트 필터를 주면 그 프로젝트 행만. 모르는 id 는 404.
 */

import { describe, it, expect, beforeAll, beforeEach, afterAll, setSystemTime, spyOn } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, upsertDocVerdict } from '@spyglass/storage';
import { apiRouter } from '../api';
import { buildDocProjects, clearDocProjectsMemo } from '../docs-health/doc-projects';
import { resolveDoc } from '../docs-health/doc-copies';
import { WORKER_MEMO_MS } from '../docs-health/worker-memo';
import { clearDocsHealthCache, setDocsHealthRunner, type DocsHealthResult, type DocsHealthRunner } from '../hit-rate/service';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-docs-projects-'));
const NOW = Date.now();
let db: SpyglassDatabase;
let seq = 0;
let hubDoc = 0;
let labDoc = 0;

const addDoc = (root: string): number =>
  (
    db.instance
      .query(
        `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at)
         VALUES ('skill', 'commit', 'projectSettings', ?, ?, '커밋합니다', 0) RETURNING id`,
      )
      .get(root, join(root, '.claude/skills/commit/SKILL.md')) as { id: number }
  ).id;
const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, timestamp: NOW - 86_400_000 + seq * 1000, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
/** 사람 턴 하나 — 프롬프트, 부르면 Skill 호출까지. */
const turn = (session: string, id: string, call: boolean): void => {
  req({ session_id: session, turn_id: id, type: 'prompt', preview: '커밋해줘', prompt_origin: 'human' });
  if (call) req({ session_id: session, turn_id: id, type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: 'commit', tool_use_id: `u${seq}` });
};
const missed: Array<{ session_id: string; turn_id: string; at: number }> = [];
const manual = (session: string, ids: string[]): void => {
  missed.push(...ids.map((turn_id) => ({ session_id: session, turn_id, at: NOW - 3_600_000 })));
};

/** 운영의 Worker 와 같은 계산을 같은 프로세스에서 하는 실행기(진짜 Worker 는 docs-health-worker.test.ts). 맡긴 수를 센다. */
let asked = 0;
const inProcess: DocsHealthRunner = {
  compute: async () => ({ missed: { commit: missed } }) as unknown as DocsHealthResult,
  computeTurnHits: () => Promise.reject(new Error('unused')),
  docProjects: async (id, range, misses) => { asked += 1; return buildDocProjects(db.instance, resolveDoc(db.instance, id)!, range, misses); },
};
beforeEach(() => { asked = 0; clearDocsHealthCache(); clearDocProjectsMemo(); setDocsHealthRunner(inProcess); });

beforeAll(() => {
  const hub = join(TEST_DIR, 'hub');
  const toy = join(TEST_DIR, 'toy');
  const lab = join(TEST_DIR, 'lab');
  mkdirSync(join(hub, '.claude/skills/commit'), { recursive: true });
  writeFileSync(join(hub, '.claude/skills/commit/SKILL.md'), '---\nname: commit\n---\n');
  writeFileSync(join(hub, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  mkdirSync(join(toy, '.claude'), { recursive: true });
  symlinkSync(join(hub, '.claude/skills'), join(toy, '.claude/skills'));
  mkdirSync(join(lab, '.claude/skills/commit'), { recursive: true });
  writeFileSync(join(lab, '.claude/skills/commit/SKILL.md'), '---\nname: commit\n---\n다른 파일\n');

  db = new SpyglassDatabase({ dbPath: join(TEST_DIR, 'test.db'), autoInit: true });
  hubDoc = addDoc(hub);
  addDoc(toy);
  labDoc = addDoc(lab);
  createSession(db.instance, { id: 'hub', project_name: 'hub', started_at: NOW - 2 * 86_400_000 });
  createSession(db.instance, { id: 'toy', project_name: 'toy', started_at: NOW - 2 * 86_400_000 });
  createSession(db.instance, { id: 'lab', project_name: 'lab', started_at: NOW - 2 * 86_400_000 });

  // hub: 사람 턴 5 — 3번 부름, 2번 손으로(규칙 놓침), 그중 하나는 판정 "맞음"
  turn('hub', 'h1', true); turn('hub', 'h2', true); turn('hub', 'h3', true); turn('hub', 'h4', false); turn('hub', 'h5', false);
  manual('hub', ['h4', 'h5']);
  upsertDocVerdict(db.instance, { turn_id: 'h4', kind: 'skill', name: 'commit', verdict: 'yes', judged_at: NOW });
  // toy: 사람 턴 2 — 1번 부름
  turn('toy', 'y1', true); turn('toy', 'y2', false);
  // lab: 이름만 같은 다른 파일 — 4번 부르고 4번 놓침
  for (const id of ['l1', 'l2', 'l3', 'l4']) turn('lab', id, true);
  manual('lab', ['l1', 'l2', 'l3', 'l4']);
});
afterAll(() => {
  setDocsHealthRunner(null);
  db.close();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

async function once(path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277${path}`, init), db.instance);
  return { status: res.status, body: await res.json() };
}
/** 화면처럼 계산 중(202)이면 다시 읽는다. */
async function get(path: string): Promise<{ status: number; body: any }> {
  let r = await once(path);
  for (let i = 0; i < 50 && r.status === 202; i++) {
    await new Promise((ok) => setTimeout(ok, 1));
    r = await once(path);
  }
  return r;
}

describe('GET /api/docs-health/docs/:docId/projects', () => {
  it('이 이름이 등록된 프로젝트마다 불림·놓침·사람 턴·규칙 유무', async () => {
    const { status, body } = await get(`/api/docs-health/docs/${hubDoc}/projects`);
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.rows).toEqual([
      { project: 'hub', called: 3, rule_miss: 2, recall_miss: 0, judged_miss: 1, human_turns: 5, has_rule: true },
      { project: 'lab', called: 4, rule_miss: 4, recall_miss: 0, judged_miss: 0, human_turns: 4, has_rule: true },
      { project: 'toy', called: 1, rule_miss: 0, recall_miss: 0, judged_miss: 0, human_turns: 2, has_rule: false },
    ]);
  });

  it('내용이 다른 벌의 번호로 열어도 같은 표다', async () => {
    const a = await get(`/api/docs-health/docs/${hubDoc}/projects`);
    const b = await get(`/api/docs-health/docs/${labDoc}/projects`);
    expect(b.body.data.rows).toEqual(a.body.data.rows);
  });

  it('프로젝트 필터 — 그 프로젝트 행만', async () => {
    const { body } = await get(`/api/docs-health/docs/${hubDoc}/projects?project=toy`);
    expect(body.data.rows.map((r: { project: string }) => r.project)).toEqual(['toy']);
  });

  it('기간 밖이면 숫자 0', async () => {
    const { body } = await get(`/api/docs-health/docs/${hubDoc}/projects?from=${NOW - 30 * 86_400_000}&to=${NOW - 10 * 86_400_000}`);
    expect(body.data.rows.every((r: { called: number; human_turns: number }) => r.called === 0 && r.human_turns === 0)).toBe(true);
  });

  it('모르는 문서는 404 — 계산을 맡기지 않는다', async () => {
    const { status } = await get('/api/docs-health/docs/999999/projects');
    expect(status).toBe(404);
    expect(asked).toBe(0);
  });

  it('처음은 202(data 없음), 끝나면 ready. 문서·기간·프로젝트마다 따로 계산한다', async () => {
    const url = `/api/docs-health/docs/${hubDoc}/projects`;
    expect(await once(url)).toEqual({ status: 202, body: { success: true, status: 'computing', retry_after_ms: expect.any(Number) } });
    expect((await get(url)).body.status).toBe('ready');
    expect(asked).toBe(1);
    for (const other of [`/api/docs-health/docs/${labDoc}/projects`, `${url}?project=toy`, `${url}?from=${NOW - 1000}`, `${url}?to=${NOW - 1000}`]) {
      expect((await once(other)).status).toBe(202);
      expect((await get(other)).body.status).toBe('ready');
    }
    expect(asked).toBe(5);
  });

  it('메모가 지나면 지난 값을 stale 로 주며 다시 계산한다', async () => {
    const url = `/api/docs-health/docs/${hubDoc}/projects`;
    const { body } = await get(url);
    setSystemTime(new Date(Date.now() + WORKER_MEMO_MS));
    try {
      expect((await once(url)).body).toMatchObject({ success: true, status: 'stale', data: body.data, retry_after_ms: expect.any(Number) });
      expect(asked).toBe(2);
    } finally {
      setSystemTime();
    }
  });

  it('규칙 파일을 읽지 못한 프로젝트만 has_rule null — ready 로 주지 않고, 읽히면 새 값을 준다', async () => {
    const zoo = join(TEST_DIR, 'zoo');
    mkdirSync(join(zoo, '.claude'), { recursive: true });
    symlinkSync(join(TEST_DIR, 'hub/.claude/skills'), join(zoo, '.claude/skills'));
    writeFileSync(join(zoo, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로만 합니다. `git commit` 은 쓰지 않습니다.\n');
    chmodSync(join(zoo, 'CLAUDE.md'), 0);
    const zooDoc = addDoc(zoo);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const url = `/api/docs-health/docs/${hubDoc}/projects`;
    const at = Date.now();
    const has = (body: any) => Object.fromEntries(body.data.rows.map((r: { project: string; has_rule: boolean | null }) => [r.project, r.has_rule]));
    try {
      const first = await get(url);
      expect(has(first.body)).toEqual({ hub: true, lab: true, toy: false, zoo: null });
      expect(first.body.status).toBe('stale');
      expect(first.body.retry_after_ms).toBeGreaterThan(1_000);
      await once(url);
      expect(asked).toBe(1); // 간격이 지나기 전에는 다시 맡기지 않는다
      setSystemTime(new Date(at + 6_000));
      await once(url);
      await new Promise((ok) => setTimeout(ok, 1));
      expect(asked).toBe(2);
      setSystemTime(new Date(at + 12_000)); // 이어서 못 읽으면 간격이 두 배(10초)
      await once(url);
      expect(asked).toBe(2);
      chmodSync(join(zoo, 'CLAUDE.md'), 0o644);
      setSystemTime(new Date(at + 17_000));
      await once(url);
      await new Promise((ok) => setTimeout(ok, 1));
      const last = await once(url);
      expect(last.body.status).toBe('ready');
      expect(has(last.body)).toEqual({ hub: true, lab: true, toy: false, zoo: true });
      expect(asked).toBe(3);
    } finally {
      setSystemTime();
      warn.mockRestore();
      db.instance.query('DELETE FROM meta_documents WHERE id = ?').run(zooDoc);
      rmSync(zoo, { recursive: true, force: true });
    }
  });

  it('Worker 를 쓸 수 없으면 500 — 메인 스레드에서 대신 계산하지 않는다', async () => {
    for (const r of [null, { ...inProcess, isUsable: () => false }]) {
      setDocsHealthRunner(r);
      expect(await once(`/api/docs-health/docs/${hubDoc}/projects`)).toEqual({ status: 500, body: { success: false, error: 'docs-health worker is not running' } });
    }
    expect(asked).toBe(0);
  });

  it('판정을 저장·삭제하면 5초 안이어도 새 판정 수가 보인다', async () => {
    const url = `/api/docs-health/docs/${hubDoc}/projects?project=hub`;
    const judged = async () => (await get(url)).body.data.rows[0].judged_miss;
    expect(await judged()).toBe(1);
    const json = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ turn_id: 'h5', doc_id: hubDoc, verdict: 'yes' }) };
    expect((await once('/api/docs-health/verdicts', json)).status).toBe(200);
    expect(await judged()).toBe(2);
    expect((await once(`/api/docs-health/verdicts?turn_id=h5&doc_id=${hubDoc}`, { method: 'DELETE' })).status).toBe(200);
    expect(await judged()).toBe(1);
  });
});
