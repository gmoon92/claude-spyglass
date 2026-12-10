/**
 * 업데이트 확인 창 API 응답 형태 — GET/POST /api/update/prompt(물어본 버전·완료 띠 본 버전), GET /api/update/notes(바뀐 점).
 * update-flow-plan 결정 1·2·5·9: 버전마다 한 번 묻고, 기록은 서버에 둬 웹 탭·앱이 같은 버전을 두 번 묻지 않는다.
 * 격리: 메모리 DB + 마이그레이션, GitHub 조회는 전역 fetch 를 테스트 동안만 바꾼다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { updatePromptRouter } from '../routes/update-prompt';
import { extractHighlights, resetReleaseNotesCache, fetchReleaseNotes } from '../update/release-notes';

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

const BODY = [
  '## 한국어', '', '### 무엇이 좋아졌나', '',
  '- **프로젝트를 고르면 대시보드 전체가 좁혀집니다.**', '  - 하위 설명은 빼야 함',
  '- **토큰 숫자가 서로 맞습니다.**', '- `brew` 로 [업데이트](https://x) 합니다', '- 넷째는 안 나옴', '',
  '## English', '', '- **Filter by project everywhere.**', '- Tokens match.',
].join('\n');

describe('extractHighlights', () => {
  it('언어 절의 첫 수준 목록 3개, 꾸밈 제거', () => {
    expect(extractHighlights(BODY, 'ko')).toEqual([
      '프로젝트를 고르면 대시보드 전체가 좁혀집니다.', '토큰 숫자가 서로 맞습니다.', 'brew 로 업데이트 합니다',
    ]);
    expect(extractHighlights(BODY, 'ja')).toEqual(['Filter by project everywhere.', 'Tokens match.']);
  });
  it('절이 없으면 본문 전체에서', () => {
    expect(extractHighlights('- a\n- b', 'ko')).toEqual(['a', 'b']);
  });
});

describe('GET /api/update/notes', () => {
  it('바뀐 점 + 릴리스 페이지, 같은 태그는 한 번만 묻는다', async () => {
    let calls = 0;
    globalThis.fetch = (async () => { calls++; return new Response(JSON.stringify({ body: BODY }), { status: 200 }); }) as never;
    const r = await call('/api/update/notes?tag=v4.16.2&lang=ko');
    expect(r.body.data).toEqual({
      tag: 'v4.16.2',
      url: 'https://github.com/gmoon92/claude-spyglass/releases/tag/v4.16.2',
      items: ['프로젝트를 고르면 대시보드 전체가 좁혀집니다.', '토큰 숫자가 서로 맞습니다.', 'brew 로 업데이트 합니다'],
    });
    await call('/api/update/notes?tag=4.16.2&lang=en');
    expect(calls).toBe(1);
  });

  it('가져오지 못하면 링크만(items 빈 배열), 10분 안에는 다시 묻지 않는다', async () => {
    let calls = 0;
    const failing = (async () => { calls++; return new Response('limit', { status: 403 }); }) as never;
    const t0 = 1_000_000;
    expect((await fetchReleaseNotes('v9.9.9', 'ko', failing, t0))?.items).toEqual([]);
    await fetchReleaseNotes('v9.9.9', 'ko', failing, t0 + 60_000);
    expect(calls).toBe(1);
    await fetchReleaseNotes('v9.9.9', 'ko', failing, t0 + 10 * 60_000);
    expect(calls).toBe(2);
  });

  it('태그 형식이 아니면 400', async () => {
    expect((await call('/api/update/notes?tag=latest')).status).toBe(400);
    expect((await call('/api/update/notes')).status).toBe(400);
  });
});
