/**
 * POST /api/update — 채널별로 맞는 방법으로 업데이트한다(B6, 업데이트 흐름 2단계). GET /api/version 의 update 묶음.
 *
 * 배경: 핸들러가 채널을 보지 않고 process.cwd() 에서 git pull·bun install·bun run dev 를 돌렸다. brew 서비스의 cwd 는
 *   HOMEBREW_PREFIX 이고 Apple Silicon 의 /opt/homebrew 는 Homebrew 자체 git 저장소라, 이 API 가 불리면 Homebrew 를 pull 할 수 있었다.
 *   이제 brew 는 별도 실행기(update/brew-self-update.ts, 테스트는 그쪽)가 brew upgrade 를 하고, 데스크톱 앱은 앱이 한다(409).
 *   여기서는 brew 실행기를 띄우지 않는 경로만 부른다 — 실제 brew 가 깔린 머신에서 brew 를 부르지 않게.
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
import { getVersionCache } from '../version-checker';
import { readUpdateRun, updateRunPath, writeUpdateRun } from '../update/run-state';

const savedChannel = process.env.SPYGLASS_UPDATE_CHANNEL;
const savedCwd = process.cwd();
let tmp = '';

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'spyglass-update-route-'));
  process.chdir(tmp);
});
afterEach(() => {
  rmSync(updateRunPath(), { force: true });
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

describe('POST /api/update — 앱 판은 앱이 한다', () => {
  it('packaged → 409 app_channel', async () => {
    process.env.SPYGLASS_UPDATE_CHANNEL = 'packaged';
    const res = postUpdate();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ success: false, error: 'app_channel', data: { updateChannel: 'packaged' } });
  });
});

describe('POST /api/update — 진행 중에 다시 부르면 새로 시작하지 않는다', () => {
  for (const channel of ['git', 'brew'] as const) {
    it(`${channel}: 202 + update.state installing (오류 아님), 기록은 그대로`, async () => {
      process.env.SPYGLASS_UPDATE_CHANNEL = channel;
      const running = getVersionCache().runningVersion;
      const now = Date.now();
      const rec = { target: '999.0.0', from: running, channel, phase: 'install' as const, startedAt: now - 3_000, updatedAt: now - 1_000 };
      writeUpdateRun(rec);
      const db = dbWithActiveSessions(0);
      const res = postUpdate(db);
      expect(res.status).toBe(202);
      expect(await res.json()).toMatchObject({ success: true, data: { update: { state: 'installing', version: 'v999.0.0', phase: 'install' } } });
      expect(readUpdateRun()).toEqual(rec);
      db.close();
    });
  }
});

describe('GET /api/version — update 묶음', () => {
  it('기존 필드와 함께 update 묶음을 준다(진행 중이면 installing)', async () => {
    process.env.SPYGLASS_UPDATE_CHANNEL = 'git';
    const db = dbWithActiveSessions(1);
    const url = new URL('http://localhost/api/version');
    const res = versionRouter(new Request(url), db, url, '/api/version', 'GET') as Response;
    const body = (await res.json()) as { data: Record<string, unknown> & { update: Record<string, unknown> } };
    expect(body.data).toHaveProperty('restartRequired');
    expect(body.data.updateChannel).toBe('git');
    expect(body.data.update).toMatchObject({ activeSessions: 1, phase: null, failure: null });
    expect(Object.keys(body.data.update).sort()).toEqual([
      'action', 'activeSessions', 'blocked', 'command', 'current', 'done', 'downloadUrl', 'failure', 'pending', 'phase', 'releaseUrl', 'state', 'version',
    ]);
    db.close();
  });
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

