/**
 * GET /api/sessions/:id/misses — 세션 하나의 턴별 규칙 놓침(5.2, 시안 S20) 계약.
 *
 * 운영 조건대로 만든다: 허브 CLAUDE.md 규칙(커밋·푸시 = 두 단어 서명, 웹훅 = 한 단어 `curl` 넓은 규칙), 훅이 남긴 프롬프트·도구 호출,
 * 유지보수가 찍은 턴 요약(snapshotTurnHits — 운영과 같은 판정 경로).
 *  - 요약을 찍기 전(오늘 세션)에도 실시간 판정으로 놓침이 보인다. 문서 건강 사례의 rate.rule_miss 와 같은 수(D8).
 *  - 찍은 뒤: 턴 시각 ≤ snapshot_to 는 요약에서, 그 뒤는 실시간 판정에서 — 경계 턴이 두 번 세지지도 빠지지도 않는다.
 *  - 넓은 규칙·불린 턴·지침 적용 중(guided)·다른 세션은 빠진다. 찍은 뒤 수동 전용이 된 문서도 빠진다(사례와 같다).
 *  - 실시간 판정이 실패하면 요약만, judged_to = snapshot_to(그 뒤는 판정 전). 판정한 적이 없으면 null·빈 배열(가짜 0 금지).
 *  - 계산은 문서 건강 Worker 에만 맡긴다: 값이 없으면 202, 지난 값은 stale, 실패·Worker 없음은 500(메인 스레드에서 대신 하지 않는다).
 *  - 모르는 세션 404, `/api/sessions/:id` catch-all 보다 먼저 매칭된다.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { snapshotTurnHits } from '../docs-health/turn-snapshot';
import { WORKER_MEMO_MS } from '../docs-health/worker-memo';
import { buildSessionMisses, clearSessionMissesMemo, getSessionMissesState, type SessionMissesData } from '../hit-rate/session-misses';
import { clearDocsHealthCache, computeDocsHealth, computeTurnHits, setDocsHealthRunner, type DocsHealthRunner } from '../hit-rate/service';

const DAY = 86_400_000;
const NOW = Date.now();
/** 유지보수가 턴 요약을 찍은 시각 — 이 시각의 턴(T5)까지 요약이 덮고, T6 은 그 뒤. */
const SNAP = NOW - 10 * 60_000;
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
/** 명령은 프롬프트와 같은 시각에 남긴다 — 묶음 시각(turn_at)이 프롬프트 시각이 되게. */
const bash = (session: string, turn: string, at: number, command: string) => req(session, turn, at, {
  type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
  payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }),
});
const skill = (session: string, turn: string, at: number, name: string) => req(session, turn, at, {
  type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name,
  payload: JSON.stringify({ cwd: ROOT, tool_name: 'Skill', tool_input: { skill: name } }),
});
const addDoc = (name: string): void => {
  ids[name] = (db.instance
    .query(`INSERT INTO meta_documents (type, name, source, source_root, description, first_seen_at) VALUES ('skill', ?, 'projectSettings', ?, ?, 0) RETURNING id`)
    .get(name, ROOT, `${name} 스킬`) as { id: number }).id;
};

type Turn = { turn_id: string; turn_at: number; misses: Array<{ doc: string; doc_id: number | null; kind: string; excerpt: string | null }> };

/** 운영의 Worker 와 같은 계산을 같은 프로세스에서 하는 실행기(진짜 Worker 는 docs-health-worker.test.ts). */
const inProcess: DocsHealthRunner = {
  compute: async (range, now) => computeDocsHealth(db.instance, range, now),
  computeTurnHits: async (range, now) => computeTurnHits(db.instance, range, now),
  sessionMisses: async (id, now) => buildSessionMisses(db.instance, id, { now }),
};

async function once(path: string): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277${path}`), db.instance);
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

/** 세션별 놓침 합 = 문서 건강 사례의 rule_miss — 문서마다. */
async function expectSameAsDocsHealth(): Promise<void> {
  clearDocsHealthCache();
  for (const doc of ['commit', 'push', 'notify']) {
    let n = 0;
    for (const s of ['s1', 's2', 'empty']) {
      const { body } = await get(`/api/sessions/${s}/misses`);
      for (const t of body.data.turns as Turn[]) n += t.misses.filter((m) => m.doc === doc).length;
    }
    const { status, body } = await get(`/api/docs-health/docs/${ids[doc]}/cases`);
    expect(status).toBe(200);
    expect({ doc, n }).toEqual({ doc, n: body.data.rate.rule_miss });
  }
}

beforeAll(() => {
  setDocsHealthRunner(inProcess);
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), [
    '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.',
    '- 푸시는 `Skill("push")` 로 합니다. `git push` 를 직접 실행하지 않습니다.',
    '- 웹훅은 `Skill("notify")` 로 보내고 `curl` 로 부르지 않습니다.',
    '',
  ].join('\n'));
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  for (const d of ['commit', 'push', 'notify']) addDoc(d);
  for (const s of ['s1', 's2', 'empty']) createSession(db.instance, { id: s, project_name: 'hub', started_at: NOW - 2 * DAY });
  const at = NOW - DAY;
  prompt('s1', 'T1', at, '이거 정리해 줘'); bash('s1', 'T1', at, 'git commit -m one');                     // 놓침(commit)
  prompt('s1', 'T2', at + 60_000, '저장해 줘'); skill('s1', 'T2', at + 60_000, 'commit');                 // 불림
  prompt('s1', 'T3', at + 120_000, '알림 보내'); bash('s1', 'T3', at + 120_000, 'curl https://hooks.example/x'); // 넓은 규칙 — 세지 않음
  prompt('s1', 'T4', at + 180_000, '끝내자'); bash('s1', 'T4', at + 180_000, 'git commit -m two');       // T2 뒤 압축 없음 → 지침 적용 중(놓침 아님)
  prompt('s1', 'T5', SNAP, '올려 줘'); bash('s1', 'T5', SNAP, 'git push origin main');                   // 놓침(push) — 경계: 턴 시각 = snapshot_to
  prompt('s1', 'T6', SNAP + 60_000, '다시 올려'); bash('s1', 'T6', SNAP + 60_000, 'git push -f');        // 놓침(push) — 요약 뒤(실시간)
  prompt('s2', 'U1', at + 240_000, '다른 세션'); bash('s2', 'U1', at + 240_000, 'git commit -m other');  // 다른 세션 놓침
});
// 라우트는 5초 메모를 거친다 — 테스트마다 DB 를 바꾸므로 비우고 시작한다(메모 자체는 맨 아래 테스트).
beforeEach(() => clearSessionMissesMemo());
afterAll(() => {
  setDocsHealthRunner(null);
  db.close();
  clearDocsHealthCache();
  rmSync(TMP, { recursive: true, force: true });
});

describe('요약을 찍기 전 — 오늘 세션', () => {
  it('실시간 판정으로 놓침 턴이 보인다(넓은 규칙·불린 턴·지침 적용 중·다른 세션 제외), judged_to = 판정 시각', async () => {
    const before = Date.now();
    const { status, body } = await get('/api/sessions/s1/misses');
    expect(status).toBe(200);
    expect(body.data.judged_to).toBeGreaterThanOrEqual(before);
    expect(body.data.turns).toEqual([
      { turn_id: 'T1', turn_at: NOW - DAY, misses: [{ doc: 'commit', doc_id: ids.commit, kind: 'skill', excerpt: 'git commit -m one' }] },
      { turn_id: 'T5', turn_at: SNAP, misses: [{ doc: 'push', doc_id: ids.push, kind: 'skill', excerpt: 'git push origin main' }] },
      { turn_id: 'T6', turn_at: SNAP + 60_000, misses: [{ doc: 'push', doc_id: ids.push, kind: 'skill', excerpt: 'git push -f' }] },
    ]);
    expect(body.meta.total).toBe(3);
  });

  it('같은 이름의 문서가 여러 곳이면 세션 프로젝트 것의 id, 프로젝트 것이 없으면 사용자 전역 것의 id', async () => {
    const userId = (db.instance
      .query(`INSERT INTO meta_documents (type, name, source, description, first_seen_at) VALUES ('skill', 'commit', 'userSettings', '전역 commit', 0) RETURNING id`)
      .get() as { id: number }).id;
    const idOfCommit = async (): Promise<number | null> => {
      clearSessionMissesMemo();
      const { body } = await get('/api/sessions/s1/misses');
      return (body.data.turns as Turn[])[0]!.misses[0]!.doc_id;
    };
    try {
      expect(await idOfCommit()).toBe(ids.commit!);
      db.instance.query(`UPDATE sessions SET project_name = 'elsewhere' WHERE id = 's1'`).run();
      expect(await idOfCommit()).toBe(userId);
      // 다른 프로젝트에만 있는 이름도 같은 문서라 연다
      db.instance.query(`UPDATE meta_documents SET source = 'projectSettings', source_root = '/work/other' WHERE id = ?`).run(userId);
      expect(await idOfCommit()).toBe(ids.commit!);
      // 작업 복사본에만 있는 이름은 문서 건강에 행이 없다
      db.instance.query(`DELETE FROM meta_documents WHERE id = ?`).run(userId);
      db.instance.query(`UPDATE meta_documents SET source_root = ? WHERE id = ?`).run(join(ROOT, '.worktrees', 'a'), ids.commit!);
      expect(await idOfCommit()).toBeNull();
    } finally {
      db.instance.query(`UPDATE meta_documents SET source_root = ? WHERE id = ?`).run(ROOT, ids.commit!);
      db.instance.query(`UPDATE sessions SET project_name = 'hub' WHERE id = 's1'`).run();
      db.instance.query(`DELETE FROM meta_documents WHERE id = ?`).run(userId);
    }
  });

  it('세션별 놓침 합 = 문서 건강 사례의 rule_miss (넓은 규칙은 둘 다 0)', async () => {
    await expectSameAsDocsHealth();
  });

  it('판정한 적이 없고 실시간 판정도 실패하면 judged_to null·빈 배열 — 가짜 0 을 만들지 않는다(D8)', () => {
    const d = buildSessionMisses(db.instance, 's1', { judge: () => { throw new Error('boom'); } });
    expect(d).toEqual({ session_id: 's1', judged_to: null, turns: [], rules_unread: false });
  });
});

describe('요약을 찍은 뒤 — 경계는 snapshot_to', () => {
  beforeAll(async () => {
    await snapshotTurnHits(db.instance, { now: SNAP, retentionCutoff: NOW - 30 * DAY });
    // 어느 원천에서 왔는지 보이게 요약 쪽 발췌만 바꾼다.
    db.instance.query(`UPDATE turn_hit_summary SET excerpt = 'from-summary' WHERE session_id = 's1'`).run();
  });

  it('snapshot_to 까지(경계 T5 포함)는 요약에서, 그 뒤(T6)는 실시간에서 — 한 턴은 한 번만', async () => {
    const { body } = await get('/api/sessions/s1/misses');
    expect((body.data.turns as Turn[]).map((t) => [t.turn_id, t.misses.map((m) => `${m.doc}:${m.excerpt}`)])).toEqual([
      ['T1', ['commit:from-summary']],
      ['T5', ['push:from-summary']],
      ['T6', ['push:git push -f']],
    ]);
  });

  it('세션별 놓침 합 = 문서 건강 사례의 rule_miss', async () => {
    await expectSameAsDocsHealth();
  });

  it('실시간 판정이 실패하면 요약만 — judged_to = snapshot_to, 그 뒤 턴(T6)은 판정 전이라 없다', () => {
    const d = buildSessionMisses(db.instance, 's1', { judge: () => { throw new Error('boom'); } });
    expect(d.judged_to).toBe(SNAP);
    expect(d.turns.map((t) => t.turn_id)).toEqual(['T1', 'T5']);
  });

  it('놓침 없는 세션은 turns 빈 배열 + judged_to — 「판정 전」 과 가른다', async () => {
    const before = Date.now();
    const { body } = await get('/api/sessions/empty/misses');
    expect(body.data.turns).toEqual([]);
    expect(body.data.judged_to).toBeGreaterThanOrEqual(before);
  });

  it('찍은 뒤 자동 호출 대상에서 빠진 문서(disable-model-invocation)는 놓침으로 세지 않는다 — 문서 건강과 같다', async () => {
    db.instance.query(`UPDATE meta_documents SET frontmatter_json = ? WHERE id = ?`).run(JSON.stringify({ 'disable-model-invocation': true }), ids.push);
    try {
      const { body } = await get('/api/sessions/s1/misses');
      expect((body.data.turns as Turn[]).map((t) => t.turn_id)).toEqual(['T1']);
      await expectSameAsDocsHealth();
    } finally {
      db.instance.query(`UPDATE meta_documents SET frontmatter_json = NULL WHERE id = ?`).run(ids.push);
      clearDocsHealthCache();
    }
  });

  it('모르는 세션은 404 — /api/sessions/:id catch-all 이 가로채지 않는다', async () => {
    const { status, body } = await get('/api/sessions/nope/misses');
    expect(status).toBe(404);
    expect(body).toEqual({ success: false, error: 'Session not found' });
  });
});

describe('저장소마다 내용이 다른 규칙', () => {
  it('한 저장소의 규칙만 넓으면 넓은 규칙이 아니다 — 세션 놓침과 문서 건강이 같다', async () => {
    const other = join(TMP, 'other');
    mkdirSync(join(other, '.git'), { recursive: true });
    writeFileSync(join(other, 'CLAUDE.md'), '- 웹훅은 `Skill("notify")` 로 보내고 `curl -X POST` 로 부르지 않습니다.\n');
    db.instance.query(`INSERT INTO meta_documents (type, name, source, source_root, first_seen_at) VALUES ('skill', 'other-doc', 'projectSettings', ?, 0)`).run(other);
    try {
      clearSessionMissesMemo();
      await snapshotTurnHits(db.instance, { now: NOW, retentionCutoff: 0 }); // 넓은 규칙일 때는 저장하지 않았다
      const { body } = await get('/api/sessions/s1/misses');
      expect((body.data.turns as Turn[]).flatMap((t) => t.misses).filter((m) => m.doc === 'notify')).toHaveLength(1);
      await expectSameAsDocsHealth();
    } finally {
      db.instance.query(`DELETE FROM meta_documents WHERE name = 'other-doc'`).run();
      clearDocsHealthCache();
    }
  });
});

describe('읽지 못한 규칙', () => {
  it('실시간 판정이나 넓은 규칙 판정에서 규칙을 못 읽었으면 rules_unread', () => {
    const build = (judge?: typeof computeTurnHits) => buildSessionMisses(db.instance, 's1', { judge });
    expect(build().rules_unread).toBe(false);
    expect(build((...a) => ({ ...computeTurnHits(...a), rules_unread: true })).rules_unread).toBe(true);
    // 판정은 다 읽었는데 넓은 규칙을 가릴 때 못 읽은 경우 — 새 뿌리의 규칙 파일이 막혀 있다.
    const locked = join(TMP, 'locked');
    mkdirSync(locked);
    writeFileSync(join(locked, 'CLAUDE.md'), '규칙');
    chmodSync(join(locked, 'CLAUDE.md'), 0);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    db.instance.query(`INSERT INTO meta_documents (type, name, source, source_root, first_seen_at) VALUES ('skill', 'locked', 'projectSettings', ?, 0)`).run(locked);
    try {
      expect(build((...a) => ({ ...computeTurnHits(...a), rules_unread: false })).rules_unread).toBe(true);
    } finally {
      db.instance.query(`DELETE FROM meta_documents WHERE name = 'locked'`).run();
      warn.mockRestore();
    }
  });
});

describe('계산 상태 — 계산은 문서 건강 Worker 에만 맡긴다', () => {
  /** 끝을 테스트가 정하는 실행기. */
  function deferred() {
    const jobs: Array<{ resolve: (v: SessionMissesData) => void; reject: (e: Error) => void }> = [];
    setDocsHealthRunner({ ...inProcess, sessionMisses: () => new Promise((resolve, reject) => { jobs.push({ resolve, reject }); }) });
    return jobs;
  }
  const value = (judged_to: number): SessionMissesData => ({ session_id: 's2', judged_to, turns: [], rules_unread: false });
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const state = (now = Date.now()) => getSessionMissesState(db.instance, 's2', now);
  afterEach(() => setDocsHealthRunner(inProcess));

  it('값이 없으면 202 computing(data 없음) — 다시 물어도 계산은 한 번만 맡긴다', async () => {
    const jobs = deferred();
    const first = await once('/api/sessions/s2/misses');
    expect(first).toEqual({ status: 202, body: { success: true, status: 'computing', retry_after_ms: expect.any(Number) } });
    expect((await once('/api/sessions/s2/misses')).status).toBe(202);
    expect(jobs).toHaveLength(1);
  });

  it('5초 안에는 다시 맡기지 않고, 지나면 지난 값을 stale 로 주며 한 번만 다시 맡긴다', async () => {
    const jobs = deferred();
    state();
    jobs[0].resolve(value(1));
    await flush();
    const done = Date.now();
    expect(state(done + WORKER_MEMO_MS - 1_000)).toEqual({ status: 'ready', data: value(1) });
    expect(jobs).toHaveLength(1);
    expect(state(done + WORKER_MEMO_MS)).toMatchObject({ status: 'stale', data: value(1) });
    const { status, body } = await once('/api/sessions/s2/misses');
    expect({ status, state: body.status, data: body.data }).toEqual({ status: 200, state: 'stale', data: value(1) });
    expect(body.retry_after_ms).toBeLessThan(WORKER_MEMO_MS); // 더 길면 끝난 값이 늘 지난 뒤에 도착한다
    expect(jobs).toHaveLength(2);
    jobs[1].resolve(value(2));
    await flush();
    expect(state()).toEqual({ status: 'ready', data: value(2) });
  });

  it('읽지 못한 규칙이 있는 값은 ready 로 주지 않는다 — 5초 뒤 다시 맡기고, 다 읽은 값이 오면 ready', async () => {
    const jobs = deferred();
    const unread = { ...value(1), rules_unread: true };
    state();
    jobs[0].resolve(unread);
    await flush();
    const done = Date.now();
    expect(state(done)).toEqual({ status: 'stale', data: unread, retryAfterMs: expect.any(Number) });
    expect(jobs).toHaveLength(1);
    state(done + 6_000);
    expect(jobs).toHaveLength(2);
    jobs[1].resolve(value(2));
    await flush();
    expect(state()).toEqual({ status: 'ready', data: value(2) });
  });

  it('계속 못 읽어도 30초가 지나면 다시 맡긴다 — 진행 중인 세션의 놓침이 몇 분씩 멈춰 있지 않는다', async () => {
    const jobs = deferred();
    state();
    for (let i = 0; i < 8; i++) {
      jobs[i].resolve({ ...value(i), rules_unread: true });
      await flush();
      expect(state(Date.now() + 31_000).status).toBe('stale');
      expect(jobs).toHaveLength(i + 2);
    }
  });

  it('메모 수명은 계산이 끝난 때부터 — 30일 계산 뒤에서 1분을 기다린 값도 ready 로 받는다', async () => {
    const jobs = deferred();
    state(Date.now() - 60_000);
    jobs[0].resolve(value(1));
    await flush();
    expect(state()).toEqual({ status: 'ready', data: value(1) });
  });

  it('실패하면 500 을 한 번 돌려주고 다음 요청이 다시 맡긴다. 오래된 실패는 알리지 않는다', async () => {
    const jobs = deferred();
    state();
    jobs[0].reject(new Error('worker died'));
    await flush();
    expect(await once('/api/sessions/s2/misses')).toEqual({ status: 500, body: { success: false, error: 'worker died' } });
    expect((await once('/api/sessions/s2/misses')).status).toBe(202);
    jobs[1].reject(new Error('worker died'));
    await flush();
    expect(state(Date.now() + 60_000).status).toBe('computing');
    expect(jobs).toHaveLength(3);
  });

  it('지난 값이 있는데 다시 계산이 실패하면 지난 값을 계속 준다', async () => {
    const jobs = deferred();
    state();
    jobs[0].resolve(value(1));
    await flush();
    state(Date.now() + WORKER_MEMO_MS);
    jobs[1].reject(new Error('worker died'));
    await flush();
    expect(state()).toMatchObject({ status: 'stale', data: value(1) });
  });

  it('Worker 를 쓸 수 없으면 메인 스레드에서 대신 계산하지 않고 500', async () => {
    let asked = 0;
    const down: DocsHealthRunner = { ...inProcess, isUsable: () => false, sessionMisses: () => { asked += 1; return Promise.resolve(value(1)); } };
    for (const r of [down, null]) {
      setDocsHealthRunner(r);
      expect(await once('/api/sessions/s1/misses')).toEqual({ status: 500, body: { success: false, error: 'docs-health worker is not running' } });
    }
    expect(asked).toBe(0);
  });

  it('턴 요약을 새로 찍으면(snapshot_to 가 바뀌면) 5초 안이어도 다시 맡긴다', async () => {
    const jobs = deferred();
    state();
    jobs[0].resolve(value(1));
    await flush();
    setDocsHealthRunner(inProcess);
    await snapshotTurnHits(db.instance, { now: Date.now() - 500, retentionCutoff: NOW - 30 * DAY });
    expect(state().status).toBe('computing');
  });

  it('메모는 상한까지만 두되 계산 중인 것은 버리지 않는다', async () => {
    const jobs = deferred();
    const ask = (id: string) => getSessionMissesState(db.instance, id).status;
    ask('waiting');
    ask('oldest');
    jobs[1].resolve(value(1));
    await flush();
    expect(ask('oldest')).toBe('ready');
    for (let i = 0; i < 70; i++) { ask(`x${i}`); jobs.at(-1)!.resolve(value(1)); await flush(); }
    const before = jobs.length;
    expect(ask('waiting')).toBe('computing');
    expect(jobs).toHaveLength(before); // 계산 중이던 것은 남아 있다
    expect(ask('oldest')).toBe('computing');
    expect(jobs).toHaveLength(before + 1); // 오래된 값은 버려졌다
  });
});
