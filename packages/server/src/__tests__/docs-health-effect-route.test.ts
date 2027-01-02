/**
 * GET /api/docs-health/docs/:docId/effect — 고친 뒤 효과 계약 (HR6 5.2, 기획 hitrate-plan 6절·K6)
 *
 * 운영 조건대로 만든다: 카탈로그 문서(프로젝트 스킬 — 같은 이름이 두 프로젝트에 따로 있다), 내용 이력(079),
 * 훅이 매긴 사람 턴 프롬프트(078 prompt_origin), 턴 단위 히트 요약(080 — doc 은 이름).
 *  - 고친 날 = 최신 버전의 first_seen_at. 버전이 하나뿐이면 고친 적 없음 → data { changed_at: null }(웹: ready + null).
 *  - 창 = 고친 날 전후 14일. 고친 지 14일이 안 지났으면 waiting(days_left).
 *  - 양쪽 다 같은 프로젝트 사람 턴 20 이상이면 ready(놓침 숫자), 아니면 short(n = 적은 쪽).
 *  - 같은 이름의 다른 프로젝트 문서(다른 파일) 턴은 섞이지 않는다.
 *  - 모르는 id 는 404.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, upsertTurnHitSummary, type TurnHitSummaryRow } from '@spyglass/storage';
import { apiRouter } from '../api';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-docs-effect-'));
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
/** 창이 다 지나고 원본 보존(30일) 안에 있는 고친 날. */
const CHANGED = NOW - 15 * DAY;
let db: SpyglassDatabase;
let seq = 0;
let hubDoc = 0;
let toyDoc = 0;
let onceDoc = 0;
let freshDoc = 0;
let thinDoc = 0;

const addDoc = (name: string, root: string): number =>
  (
    db.instance
      .query(
        `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at)
         VALUES ('skill', ?, 'projectSettings', ?, ?, '설명', 0) RETURNING id`,
      )
      .get(name, root, `${root}/.claude/skills/${name}/SKILL.md`) as { id: number }
  ).id;
const version = (docId: number, at: number, hash: string): void => {
  db.instance
    .query('INSERT INTO meta_document_versions (meta_document_id, content_hash, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?)')
    .run(docId, hash, at, at);
};
/** 사람 턴 n 개 — 세션 하나에 turn 하나씩, 시각은 from 부터 1시간 간격. */
const humanTurns = (session: string, from: number, n: number): string[] => {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    seq += 1;
    const turn = `t${seq}`;
    createRequest(db.instance, {
      id: `r${seq}`, session_id: session, turn_id: turn, type: 'prompt', preview: '부탁', prompt_origin: 'human',
      timestamp: from + i * 3_600_000, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
    } as never);
    ids.push(turn);
  }
  return ids;
};
const verdicts = (session: string, turns: string[], doc: string, verdict: TurnHitSummaryRow['verdict'], from: number): void => {
  upsertTurnHitSummary(
    db.instance,
    turns.map((turn_id, i) => ({ session_id: session, turn_id, turn_at: from + i * 3_600_000, origin: 'human', doc, kind: 'skill', verdict, excerpt: null })),
    NOW,
  );
};

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TEST_DIR, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 'hub', project_name: 'hub', started_at: NOW - 40 * DAY });
  createSession(db.instance, { id: 'toy', project_name: 'toy', started_at: NOW - 40 * DAY });

  // commit — hub·toy 에 같은 이름의 다른 파일. hub 것만 15일 전에 고쳤다.
  hubDoc = addDoc('commit', '/work/hub');
  toyDoc = addDoc('commit', '/work/toy');
  version(hubDoc, NOW - 25 * DAY, 'a');
  version(hubDoc, CHANGED, 'b');
  version(toyDoc, NOW - 25 * DAY, 'a');

  // hub: 전 22턴(놓침 6) · 후 21턴(놓침 1)
  const before = humanTurns('hub', CHANGED - 13 * DAY, 22);
  verdicts('hub', before.slice(0, 6), 'commit', 'manual', CHANGED - 13 * DAY);
  verdicts('hub', before.slice(6, 10), 'commit', 'called', CHANGED - 13 * DAY + 6 * 3_600_000);
  const after = humanTurns('hub', CHANGED + DAY, 21);
  verdicts('hub', after.slice(0, 1), 'commit', 'manual', CHANGED + DAY);
  verdicts('hub', after.slice(1, 2), 'commit', 'held', CHANGED + DAY + 3_600_000);
  verdicts('hub', after.slice(2, 3), 'commit', 'held', CHANGED + DAY + 7_200_000);
  db.instance.query("UPDATE turn_hit_summary SET held_why = 'broad' WHERE turn_id = ?").run(after[2]!);
  // toy: 같은 이름 commit 의 놓침이 잔뜩 — hub 문서 효과에 섞이면 안 된다.
  const toyAfter = humanTurns('toy', CHANGED + 2 * DAY, 30);
  verdicts('toy', toyAfter, 'commit', 'manual', CHANGED + 2 * DAY);

  // 버전 하나뿐(처음 본 날만) — 고친 적 없음
  onceDoc = addDoc('once', '/work/hub');
  version(onceDoc, NOW - 25 * DAY, 'x');
  // 3일 전에 고침 — 창이 아직 안 지남
  freshDoc = addDoc('fresh', '/work/hub');
  version(freshDoc, NOW - 25 * DAY, 'x');
  version(freshDoc, NOW - 3 * DAY, 'y');
  // 15일 전에 고친 다른 프로젝트 문서 — toy 사람 턴은 전 창에 없다(표본 부족)
  thinDoc = addDoc('thin', '/work/toy');
  version(thinDoc, NOW - 25 * DAY, 'x');
  version(thinDoc, CHANGED, 'y');
});
afterAll(() => {
  db.close();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

async function get(path: string): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277${path}`), db.instance);
  return { status: res.status, body: await res.json() };
}

describe('GET /api/docs-health/docs/:docId/effect', () => {
  it('양쪽 사람 턴 20 이상 — ready, 전후 놓침, 같은 프로젝트만', async () => {
    const { status, body } = await get(`/api/docs-health/docs/${hubDoc}/effect`);
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    const d = body.data;
    expect(d.status).toBe('ready');
    expect(d.changed_at).toBe(CHANGED);
    expect(d.window_days).toBe(14);
    expect(d.min_turns).toBe(20);
    expect(d.project).toBe('hub');
    expect(d.before.human_turns).toBe(22);
    expect(d.after.human_turns).toBe(21);
    expect(d.before.miss).toBe(6);
    // toy 의 같은 이름 문서 놓침 30 이 섞이지 않는다
    expect(d.after.miss).toBe(1);
    expect(d.held).toBe(1); // 명령 이름 하나뿐인 규칙의 것은 들어가지 않는다
    expect(d.days_left).toBeNull();
    expect(d.n).toBeNull();
  });

  it('같은 이름이면 어느 벌의 번호로 열어도 같은 효과다', async () => {
    const a = await get(`/api/docs-health/docs/${hubDoc}/effect`);
    const b = await get(`/api/docs-health/docs/${toyDoc}/effect`);
    expect(b.body.data).toEqual(a.body.data);
  });

  it('프로젝트로 좁히면 그 프로젝트 벌의 고친 이력을 본다 — toy 의 commit 은 고친 적이 없다', async () => {
    const { body } = await get(`/api/docs-health/docs/${hubDoc}/effect?project=toy`);
    expect(body.data).toEqual({ changed_at: null });
  });

  it('그 프로젝트에 이 문서가 없으면 이 문서의 프로젝트로 센다', async () => {
    const { body } = await get(`/api/docs-health/docs/${hubDoc}/effect?project=elsewhere`);
    expect(body.data.project).toBe('hub');
    expect(body.data.after.miss).toBe(1);
  });

  it('같은 기간에 고친 다른 문서 — 같은 프로젝트 것만 경고에 든다', async () => {
    const { body } = await get(`/api/docs-health/docs/${hubDoc}/effect`);
    // fresh(hub, 3일 전)는 창(고친 날 +14일) 안, thin(toy)은 다른 프로젝트라 빠진다.
    expect(body.data.other_changed).toEqual([{ kind: 'skill', name: 'fresh' }]);
    expect(body.data.other_changed_docs).toBe(1);
    expect(body.data.same_doc_changes).toBe(0);
  });

  it('버전이 하나뿐이면 고친 적 없음 — data.changed_at null', async () => {
    const { status, body } = await get(`/api/docs-health/docs/${onceDoc}/effect`);
    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data).toEqual({ changed_at: null });
  });

  it('고친 지 14일이 안 지났으면 waiting — 남은 날', async () => {
    const { body } = await get(`/api/docs-health/docs/${freshDoc}/effect`);
    expect(body.data.status).toBe('waiting');
    expect(body.data.days_left).toBe(11);
    expect(body.data.before.miss).toBeNull();
  });

  it('한쪽 사람 턴이 20 미만이면 short — n 은 적은 쪽', async () => {
    const { body } = await get(`/api/docs-health/docs/${thinDoc}/effect`);
    expect(body.data.status).toBe('short');
    expect(body.data.project).toBe('toy');
    expect(body.data.before.human_turns).toBe(0);
    expect(body.data.after.human_turns).toBe(30);
    expect(body.data.n).toBe(0);
    expect(body.data.before.miss).toBeNull();
  });

  it('모르는 문서는 404', async () => {
    const { status } = await get('/api/docs-health/docs/999999/effect');
    expect(status).toBe(404);
  });
});
