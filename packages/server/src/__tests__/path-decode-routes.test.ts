/** 주소의 한 칸에 적은 이름 — 한글·빈칸이 든 이름도 찾고, 풀 수 없는 % 글자에도 500 을 내지 않는가. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createEvent, createRequest, createSession, upsertProjectAlias } from '@spyglass/storage';
import { apiRouter } from '../api';

const DB_PATH = join(tmpdir(), `spyglass-path-decode-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`);
const AT = 1_000_000_000_000;
const NAMES = ['가게 웹', '100%', 'a/b'];
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: DB_PATH, autoInit: true });
  NAMES.forEach((name, i) => {
    createSession(db.instance, { id: `대화 ${i}`, project_name: name, started_at: AT });
    createRequest(db.instance, { id: `요청 ${i}`, session_id: `대화 ${i}`, timestamp: AT, type: 'prompt', turn_id: `턴 ${i}` });
    createEvent(db.instance, { event_id: `e${i}`, event_type: 'Stop', session_id: `대화 ${i}`, timestamp: AT, payload: '{}' });
  });
});
afterAll(() => {
  db.close();
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(DB_PATH + s); } catch { /* 없으면 그만 */ } }
});

const call = (path: string, method = 'GET'): Promise<Response> => apiRouter(new Request(`http://x${path}`, { method }), db.instance);
const rows = async (path: string): Promise<Array<Record<string, unknown>>> => (await (await call(path)).json() as { data: Array<Record<string, unknown>> }).data;

describe('이름에 한글·빈칸·% 가 있을 때', () => {
  it.each(NAMES.map((name, i) => [name, i] as const))('프로젝트 「%s」의 세션을 준다', async (name, i) => {
    expect((await rows(`/api/projects/${encodeURIComponent(name)}/sessions`)).map((s) => s.id)).toEqual([`대화 ${i}`]);
  });

  it.each(['requests', 'turns', 'events'])('세션의 %s 를 준다', async (part) => {
    expect(await rows(`/api/sessions/${encodeURIComponent('대화 0')}/${part}`)).toHaveLength(1);
  });

  it('세션 하나를 준다', async () => {
    expect((await call(`/api/sessions/${encodeURIComponent('대화 0')}`)).status).toBe(200);
  });
});

describe('풀 수 없는 % 글자', () => {
  const BAD = '%E0%A4%A';
  it.each([
    `/api/projects/${BAD}/sessions`, `/api/projects/${BAD}/tool-stats`, `/api/sessions/${BAD}`, `/api/sessions/${BAD}/requests`,
    `/api/sessions/${BAD}/turns`, `/api/sessions/${BAD}/events`, `/api/sessions/${BAD}/stats`, `/api/sessions/${BAD}/tool-stats`, `/api/sessions/${BAD}/subagent-usage`,
    `/api/sessions/${BAD}/summary`, `/api/sessions/${BAD}/misses`, `/api/sessions/${BAD}/compactions`, `/api/sessions/s/turns/${BAD}/payloads`,
    `/api/requests/${BAD}/payload`, `/api/requests/by-type/${BAD}`, `/api/events/by-type/${BAD}`, `/api/proxy-requests/${BAD}/messages`,
  ])('%s 는 0건이나 404 로 답한다', async (path) => {
    expect([200, 404]).toContain((await call(path)).status);
  });

  it('별칭을 지우는 주소도 같다', async () => {
    expect((await call(`/api/projects/aliases/${BAD}`, 'DELETE')).status).toBe(404);
    upsertProjectAlias(db.instance, { alias: '옛 이름', project_name: '가게 웹' });
    expect((await call(`/api/projects/aliases/${encodeURIComponent('옛 이름')}`, 'DELETE')).status).toBe(200);
  });
});
