/**
 * POST /api/update — git 판에서만 git pull 로 업데이트한다(B6).
 *
 * 배경: 핸들러가 채널을 보지 않고 process.cwd() 에서 git pull·bun install·bun run dev 를 돌렸다. brew 서비스의 cwd 는
 *   HOMEBREW_PREFIX 이고 Apple Silicon 의 /opt/homebrew 는 Homebrew 자체 git 저장소라, 이 API 가 불리면 Homebrew 를 pull 할 수 있었다.
 *   brew 는 `brew upgrade`, 데스크톱 앱은 앱이 스스로 업데이트한다 — 서버는 거절만 한다.
 *
 * 안전: 혹시 가드가 없어도 아무것도 바꾸지 않도록 git 저장소가 아닌 임시 폴더를 cwd 로 두고 부른다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '@spyglass/storage';
import { activeSessionsGate, versionRouter } from '../routes/version';

const savedChannel = process.env.SPYGLASS_UPDATE_CHANNEL;
const savedCwd = process.cwd();
let tmp = '';

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'spyglass-update-route-'));
  process.chdir(tmp);
});
afterEach(() => {
  process.chdir(savedCwd);
  rmSync(tmp, { recursive: true, force: true });
  if (savedChannel === undefined) delete process.env.SPYGLASS_UPDATE_CHANNEL;
  else process.env.SPYGLASS_UPDATE_CHANNEL = savedChannel;
});

function postUpdate(db: Database = null as unknown as Database, query = ''): Response {
  const url = new URL(`http://localhost/api/update${query}`);
  const res = versionRouter(new Request(url, { method: 'POST' }), db, url, '/api/update', 'POST');
  if (!(res instanceof Response)) throw new Error('versionRouter 가 /api/update 를 처리하지 않았다');
  return res;
}

describe('POST /api/update — git 판이 아니면 거절', () => {
  for (const channel of ['brew', 'packaged'] as const) {
    it(`${channel} → 409 not_git_channel`, async () => {
      process.env.SPYGLASS_UPDATE_CHANNEL = channel;
      const res = postUpdate();
      expect(res.status).toBe(409);
      const body = (await res.json()) as { success: boolean; error: string; data?: { updateChannel?: string } };
      expect(body).toMatchObject({ success: false, error: 'not_git_channel', data: { updateChannel: channel } });
    });
  }
});

/** 지금 프록시를 쓰는 활성 세션 n개가 있는 DB(메모리). */
function dbWithActiveSessions(n: number): Database {
  const db = new Database(':memory:');
  runMigrations(db);
  for (let i = 0; i < n; i++) {
    db.query('INSERT INTO proxy_requests (id, timestamp, method, path, session_id) VALUES (?, ?, ?, ?, ?)')
      .run(`p-${i}`, Date.now() - 5_000, 'POST', '/v1/messages', `s-${i}`);
  }
  return db;
}

describe('POST /api/update — 프록시를 쓰는 활성 세션이 있으면 먼저 확인(B4)', () => {
  it('확인 없이 부르면 409 active_proxy_sessions + 세션 수 — git 을 건드리기 전에 멈춘다', async () => {
    process.env.SPYGLASS_UPDATE_CHANNEL = 'git';
    const db = dbWithActiveSessions(2);
    const res = postUpdate(db);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ success: false, error: 'active_proxy_sessions', data: { count: 2 } });
    db.close();
  });

  it('confirm-active-sessions=1 이면 통과, 활성 세션이 없으면 묻지 않는다', () => {
    const db = dbWithActiveSessions(1);
    expect(activeSessionsGate(db, new URL('http://localhost/api/update?confirm-active-sessions=1'))).toBeNull();
    expect(activeSessionsGate(db, new URL('http://localhost/api/update'))?.status).toBe(409);
    db.close();
    const empty = dbWithActiveSessions(0);
    expect(activeSessionsGate(empty, new URL('http://localhost/api/update'))).toBeNull();
    empty.close();
  });
});

