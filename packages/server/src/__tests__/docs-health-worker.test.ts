/**
 * 문서 건강 Worker 실행기 — 실제 Bun Worker 가 파일 DB 를 읽기 전용으로 열어 계산하고 결과를 넘기는지.
 * (가짜 실행기 상태 전이는 docs-health-runner.test.ts. 이 파일은 Worker 배선 자체를 본다.)
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearDocsHealthCache, setDocsHealthRunner } from '../hit-rate/service';
import { createWorkerRunner, type WorkerRunner } from '../docs-health/worker-runner';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-dh-worker-')));
const ROOT = join(TMP, 'hub');
const DB_PATH = join(TMP, 'test.db');
const NOW = Date.now();
let db: SpyglassDatabase;
let runner: WorkerRunner | null;

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  db = new SpyglassDatabase({ dbPath: DB_PATH, autoInit: true });
  db.instance.query('INSERT INTO meta_documents (type, name, source, source_root) VALUES (?, ?, ?, ?)').run('skill', 'commit', 'projectSettings', ROOT);
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  createRequest(db.instance, { id: 'p1', session_id: 's1', turn_id: 'T1', timestamp: NOW - 60_000, type: 'prompt',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, payload: JSON.stringify({ prompt: '커밋', cwd: ROOT }) } as never);
  createRequest(db.instance, { id: 'b1', session_id: 's1', turn_id: 'T1', timestamp: NOW - 59_000, type: 'tool_call', tool_name: 'Bash',
    event_type: 'tool', tool_detail: 'git commit -m a', tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
    payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command: 'git commit -m a' } }) } as never);
  clearDocsHealthCache();
  runner = createWorkerRunner(DB_PATH);
  setDocsHealthRunner(runner);
});
afterAll(() => {
  setDocsHealthRunner(null);
  runner?.stop();
  clearDocsHealthCache();
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

const get = async () => {
  const res = await apiRouter(new Request('http://127.0.0.1:45277/api/docs-health'), db.instance);
  return { status: res!.status, body: await res!.json() as any };
};

describe('Worker 실행기', () => {
  it('Worker 를 만든다', () => {
    expect(runner).not.toBeNull();
  });

  it('첫 요청은 202, Worker 계산이 끝나면 200 ready 와 규칙 결과', async () => {
    const first = await get();
    expect(first.status).toBe(202);
    let r = first;
    for (let i = 0; i < 100 && r.status === 202; i++) {
      await new Promise((ok) => setTimeout(ok, 50));
      r = await get();
    }
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ready');
    const commit = r.body.data.rule_hits.find((h: any) => h.doc === 'commit');
    expect(commit.manual_turns).toBe(1);
  });

  it('턴 단위 히트 요약 행(5.1 E4)도 Worker 에서 판정한다', async () => {
    const rows = await runner!.computeTurnHits!({ from: NOW - 86_400_000, to: NOW }, NOW);
    expect(rows).toEqual([expect.objectContaining({ session_id: 's1', turn_id: 'T1', doc: 'commit', verdict: 'manual', excerpt: 'git commit -m a' })]);
  });
});
