/**
 * 업데이트 확인 창 API 응답 형태 — GET/POST /api/update/prompt(물어본 버전·완료 띠 본 버전), GET /api/update/notes(처음 열 때 오래 걸리는 판인지).
 * update-flow-plan 결정 1·2·5·9: 버전마다 한 번 묻고, 기록은 서버에 둬 웹 탭·앱이 같은 버전을 두 번 묻지 않는다.
 * 격리: 메모리 DB + 마이그레이션, GitHub 조회는 전역 fetch 를 테스트 동안만 바꾼다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { updatePromptRouter } from '../routes/update-prompt';
import { resetReleaseNotesCache, fetchReleaseNotes } from '../update/release-notes';

let db: Database;
const realFetch = globalThis.fetch;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  resetReleaseNotesCache();
});
afterEach(() => {
  db.close();
  globalThis.fetch = realFetch;
});

async function call(path: string, init?: RequestInit): Promise<{ status: number; body: { success: boolean; data?: any; error?: string } }> {
  const res = await updatePromptRouter(new Request(`http://localhost${path}`, init), db);
  expect(res).not.toBeNull();
  return { status: res!.status, body: (await res!.json()) as never };
}
const post = (body: unknown) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

describe('/api/update/prompt', () => {
  it('처음엔 둘 다 null', async () => {
    const r = await call('/api/update/prompt');
    expect(r.body).toEqual({ success: true, data: { promptedVersion: null, doneSeenVersion: null } });
  });

  it('받은 것만 기록하고 v 를 붙여 돌려준다', async () => {
    expect((await call('/api/update/prompt', post({ promptedVersion: '4.16.2' }))).body.data)
      .toEqual({ promptedVersion: 'v4.16.2', doneSeenVersion: null });
    expect((await call('/api/update/prompt', post({ doneSeenVersion: 'v4.16.2' }))).body.data)
      .toEqual({ promptedVersion: 'v4.16.2', doneSeenVersion: 'v4.16.2' });
    expect((await call('/api/update/prompt')).body.data.promptedVersion).toBe('v4.16.2');
  });

  it('형식이 아니거나 비어 있으면 400, 기록은 그대로', async () => {
    for (const b of [{}, { promptedVersion: 'latest' }, { doneSeenVersion: 3 }, { promptedVersion: 'v1.2.3', doneSeenVersion: 'x' }]) {
      expect((await call('/api/update/prompt', post(b))).status).toBe(400);
    }
    const bad = await updatePromptRouter(new Request('http://localhost/api/update/prompt', { method: 'POST', body: '{' }), db);
    expect(bad!.status).toBe(400);
    expect((await call('/api/update/prompt')).body.data.promptedVersion).toBeNull();
  });

  it('다른 경로·메서드는 null(다음 라우터로)', async () => {
    expect(await updatePromptRouter(new Request('http://localhost/api/update', { method: 'POST' }), db)).toBeNull();
    expect(await updatePromptRouter(new Request('http://localhost/api/version'), db)).toBeNull();
  });
});

describe('GET /api/update/notes', () => {
  const answer = (body: string) => (async () => new Response(JSON.stringify({ body }), { status: 200 })) as never;

  it('배포 글에 숨긴 표시가 있을 때만 처음 열 때 오래 걸린다고 한다', async () => {
    globalThis.fetch = answer('## English\n\n- a\n\n<!-- slow-first-open -->');
    expect((await call('/api/update/notes?tag=v9.9.1&lang=ko')).body.data).toMatchObject({ tag: 'v9.9.1', slowFirstOpen: true });
    globalThis.fetch = answer('## English\n\n- a');
    expect((await call('/api/update/notes?tag=v9.9.2&lang=ko')).body.data).toMatchObject({ tag: 'v9.9.2', slowFirstOpen: false });
  });

  it('5.8.2 까지의 화면이 읽는 모양이 남아 있다 — 줄은 없고 링크만', async () => {
    globalThis.fetch = answer('- a');
    expect((await call('/api/update/notes?tag=v5.8.2&lang=ko')).body.data).toMatchObject({
      url: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v5.8.2', items: [],
    });
  });

  it('같은 태그는 한 번만 묻는다. 읽지 못하면 말하지 않고, 10분 안에는 다시 묻지 않는다', async () => {
    let calls = 0;
    const failing = (async () => { calls++; return new Response('limit', { status: 403 }); }) as never;
    const t0 = 1_000_000;
    expect((await fetchReleaseNotes('v9.9.9', 'ko', failing, t0))?.slowFirstOpen).toBe(false);
    await fetchReleaseNotes('v9.9.9', 'ko', failing, t0 + 60_000);
    expect(calls).toBe(1);
    await fetchReleaseNotes('v9.9.9', 'ko', failing, t0 + 10 * 60_000);
    expect(calls).toBe(2);

    const ok = (async () => { calls++; return new Response(JSON.stringify({ body: 'x' }), { status: 200 }); }) as never;
    await fetchReleaseNotes('v9.9.8', 'ko', ok, t0);
    await fetchReleaseNotes('9.9.8', 'en', ok, t0);
    expect(calls).toBe(3);
  });

  it('태그 형식이 아니면 400', async () => {
    expect((await call('/api/update/notes?tag=latest')).status).toBe(400);
    expect((await call('/api/update/notes')).status).toBe(400);
  });
});
