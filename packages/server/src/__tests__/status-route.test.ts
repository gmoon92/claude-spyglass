/**
 * GET /api/status — 라우트 계약 테스트(HTTP 경계). 판정 규칙은 status/__tests__/evaluate.test.ts 가 고정한다.
 * 확정 계약: claude-hub .claude/.tmp/extensions/spyglass-ux/status-api-contract.md
 *
 * 단정:
 *  - { success, data: { overall, checkedAt, items[6] } }, items 순서 version·hooks·proxy·disk·config·graph(4.17 P2 에 맨 뒤로 더함).
 *  - 그래프 항목은 늘 있다. 그래프 클라이언트·회로는 모듈 전역 상태라 같은 프로세스의 다른 테스트가 실패 상태로 남길 수 있다 —
 *    beforeAll 에서 닫고 초기화해 이 테스트가 그래프 상태에 기대지 않게 한다(열기 전 idle = 정상).
 *  - 각 항목에 level·reason·fix·detail.
 *  - 실제 수집 신호가 반영된다(마지막 훅 이벤트 시각).
 *  - today.sessions: 로컬 자정 이후 활동한 세션 수 — 대시보드 "오늘" 세션 수와 같은 함수(getSessionStats).
 *  - gap: 서버가 꺼져 있던 최근 구간 { from, to } 또는 null(B3). overall 에는 영향이 없다.
 *  - GET 만. 다른 메서드는 이 라우트가 받지 않는다.
 *
 * HOME 은 preload(scripts/test-isolate-home.ts)가 임시 폴더로 바꿔, 운영 ~/.claude·~/.spyglass 를 읽지 않는다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase } from '@spyglass/storage';
import { apiRouter } from '../api';
import { invalidateStatusCache } from '../routes/status';
import { markAlive, recordBootGap } from '../runtime/collection-gap';
import { closeLadybugClient, resetCircuitBreaker } from '@spyglass/storage-graph';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-status-${SUFFIX}.db`);
let db: SpyglassDatabase;
const NOW = Date.now();
const MIDNIGHT = new Date(NOW).setHours(0, 0, 0, 0);

beforeAll(() => {
  closeLadybugClient();
  resetCircuitBreaker();
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  db.instance
    .query('INSERT INTO claude_events (event_id, event_type, session_id, timestamp) VALUES (?, ?, ?, ?)')
    .run('e1', 'UserPromptSubmit', 's1', NOW - 60_000);
  const d = db.instance;
  const session = d.query('INSERT INTO sessions (id, project_name, started_at) VALUES (?, ?, ?)');
  const request = d.query('INSERT INTO requests (id, session_id, timestamp, type) VALUES (?, ?, ?, ?)');
  session.run('today-a', 'hub', MIDNIGHT - 3_600_000); // 어제 시작했지만 오늘도 활동 → 오늘 세션
  request.run('r1', 'today-a', MIDNIGHT - 3_600_000, 'prompt');
  request.run('r2', 'today-a', MIDNIGHT + 1, 'prompt');
  session.run('today-b', 'hub', MIDNIGHT + 1);
  request.run('r3', 'today-b', MIDNIGHT + 2, 'prompt');
  session.run('yesterday', 'hub', MIDNIGHT - 7_200_000); // 어제만 활동
  request.run('r4', 'yesterday', MIDNIGHT - 60_000, 'prompt');
  invalidateStatusCache();
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

function call(method = 'GET'): Promise<Response> {
  return apiRouter(new Request('http://127.0.0.1:45277/api/status', { method }), db.instance);
}

describe('GET /api/status', () => {
  it('overall·checkedAt·항목 6개를 준다(그래프 포함, 열기 전 그래프는 정상)', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(['ok', 'warn', 'error']).toContain(body.data.overall);
    expect(typeof body.data.checkedAt).toBe('number');
    // 순서 계약은 evaluate.test.ts 한 곳 — 여기서는 앞 다섯과 graph·limits(4.17 에 뒤로 더함)가 있는지만 본다.
    const ids = body.data.items.map((i: { id: string }) => i.id);
    expect(ids.slice(0, 5)).toEqual(['version', 'hooks', 'proxy', 'disk', 'config']);
    expect(ids).toContain('graph');
    expect(ids).toContain('limits');
    expect(body.data.items.find((i: { id: string }) => i.id === 'graph')).toMatchObject({ level: 'ok', reason: 'ready', fix: null });
    for (const it of body.data.items) {
      expect(['ok', 'warn', 'error']).toContain(it.level);
      expect(typeof it.reason).toBe('string');
      expect(it.fix === null || typeof it.fix === 'string').toBe(true);
      expect(typeof it.detail).toBe('object');
    }
  });

  it('마지막 훅 이벤트 시각이 detail 에 들어간다', async () => {
    invalidateStatusCache();
    const body = await (await call()).json();
    const hooks = body.data.items.find((i: { id: string }) => i.id === 'hooks');
    // 마지막 수신 = claude_events 와 requests 중 늦은 쪽(F07) — 자정 직후에 돌면 requests(MIDNIGHT+2)가 더 늦다.
    expect(hooks.detail.lastEventAt).toBe(Math.max(NOW - 60_000, MIDNIGHT + 2));
  });

  it('격리된 HOME 에는 settings.json 이 없으므로 훅은 미등록(문제)', async () => {
    invalidateStatusCache();
    const body = await (await call()).json();
    const hooks = body.data.items.find((i: { id: string }) => i.id === 'hooks');
    expect(hooks).toMatchObject({ level: 'error', reason: 'not-registered', fix: 'settings#hooks' });
    expect(body.data.overall).toBe('error');
  });

  it('today.sessions — 로컬 자정 이후 활동한 세션 수(대시보드 "오늘" 과 같은 기준)', async () => {
    invalidateStatusCache();
    const body = await (await call()).json();
    expect(body.data.today).toEqual({ sessions: 2 });
  });

  it('gap — 공백이 없으면 null', async () => {
    invalidateStatusCache();
    const body = await (await call()).json();
    expect(body.data.gap).toBeNull();
  });

  it('gap — 다시 켜진 지 24시간 안의 수집 공백을 { from, to } 로 주고, overall 은 바꾸지 않는다', async () => {
    invalidateStatusCache();
    const before = (await (await call()).json()).data.overall;
    const from = NOW - 3 * 3_600_000;
    const to = NOW - 3_600_000;
    markAlive(db.instance, from);
    recordBootGap(db.instance, to);
    invalidateStatusCache();
    const body = await (await call()).json();
    expect(body.data.gap).toEqual({ from, to });
    expect(body.data.overall).toBe(before);
  });

  it('GET 이 아니면 받지 않는다', async () => {
    const res = await call('DELETE');
    expect(res.status).toBe(404);
  });
});
