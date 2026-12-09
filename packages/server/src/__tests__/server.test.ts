/**
 * Server Integration Tests
 *
 * @description HTTP 서버 및 API 통합 테스트
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import {
  SpyglassDatabase,
  closeDatabase,
  createSession,
  createRequest,
  getRequestById,
} from '@spyglass/storage';
import { startServer, stopServer, isServerRunning } from '../index';
import { collectHandler } from '../hook';
import { apiRouter } from '../api';
import { sseRouter } from '../sse';
import { getVersionCache } from '../version-checker';

const TEST_DB_PATH = `/tmp/spyglass-server-test-${Date.now()}.db`;
const TEST_PORT = 19999;

// startServer() 가 부팅 전제조건(Ladybug·web build) 보강을 수행하므로, 테스트에서는 비활성화
// (자식 spawnSync 부작용·지연 차단). boot-prereqs 게이트 자체는 boot-prereqs.test.ts 가 검증.
process.env.SPYGLASS_SKIP_BOOT_PREREQS = '1';

describe('Server', () => {
  let db: SpyglassDatabase;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  });

  afterEach(async () => {
    await stopServer();
    closeDatabase();
    try {
      require('fs').unlinkSync(TEST_DB_PATH);
    } catch {}
  });

  describe('Server Lifecycle', () => {
    it('should start and stop server', async () => {
      expect(isServerRunning()).toBe(false);

      const server = startServer({ port: TEST_PORT });
      expect(server).toBeDefined();
      expect(isServerRunning()).toBe(true);

      await stopServer();
      expect(isServerRunning()).toBe(false);
    });

    it('should return existing server if already running', () => {
      const server1 = startServer({ port: TEST_PORT });
      const server2 = startServer({ port: TEST_PORT });

      expect(server1).toBe(server2);
    });
  });

  describe('Health Endpoint', () => {
    it('should return health status', async () => {
      startServer({ port: TEST_PORT });

      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.status).toBe('ok');
      // 실행 중 버전(하드코딩 0.1.0 아님) — health-identity.test.ts 와 같은 계약.
      expect(body.version).toBe(getVersionCache().runningVersion);
      expect(body.version).not.toBe('0.1.0');
    });
  });

  describe('Root Endpoint', () => {
    it('should return API info with Accept: application/json', async () => {
      startServer({ port: TEST_PORT });

      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/`, {
        headers: { 'Accept': 'application/json' },
      });
      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.name).toBe('spyglass');
      expect(body.endpoints).toBeDefined();
      expect(Array.isArray(body.endpoints)).toBe(true);
    });
  });

  describe('CORS', () => {
    it('should handle OPTIONS request', async () => {
      startServer({ port: TEST_PORT });

      // CORS SSoT(보안): 와일드카드('*') 없음. 이 서버가 내준 화면(루프백 + 이 서버가 실제로 듣는 포트)만
      // preflight 가 그 origin 을 echo + Methods/Headers/Vary 를 내려준다. 포트는 startServer 가 등록한 값이다.
      const origin = `http://localhost:${TEST_PORT}`;
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
        method: 'OPTIONS',
        headers: { Origin: origin },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(origin);
      expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST, OPTIONS');
      expect(res.headers.get('Vary')).toBe('Origin');
    });

    it('should not emit CORS headers for disallowed origin (preflight)', async () => {
      startServer({ port: TEST_PORT });

      // 비허용 origin → CORS 헤더 미부여(요청 차단은 하지 않음, 204 유지).
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example.com' },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });

    it('같은 PC 의 다른 포트(다른 개발 서버) origin 에는 CORS 헤더를 주지 않는다', async () => {
      startServer({ port: TEST_PORT });

      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:3000' },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });
  });

  describe('Host 검사 (DNS rebinding)', () => {
    it('이 서버 주소가 아닌 Host 로 온 GET 은 403', async () => {
      startServer({ port: TEST_PORT });

      // fetch 는 Host 를 URL 로 정하므로, 공격 도메인을 127.0.0.1 로 돌린 상황을 Host 헤더로 흉내 낸다.
      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`, { headers: { Host: `evil.example:${TEST_PORT}` } });
      expect(res.status).toBe(403);
    });

    it('이 서버 주소의 Host 는 통과', async () => {
      startServer({ port: TEST_PORT });

      const res = await fetch(`http://127.0.0.1:${TEST_PORT}/health`);
      expect(res.status).toBe(200);
    });
  });
});

describe('API Endpoints', () => {
  let db: SpyglassDatabase;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });

    // 테스트 데이터
    createSession(db.instance, {
      id: 'api-test-session',
      project_name: 'api-test',
      started_at: Date.now(),
    });

    createRequest(db.instance, {
      id: 'api-test-request',
      session_id: 'api-test-session',
      timestamp: Date.now(),
      type: 'prompt',
      tokens_total: 100,
    });
  });

  afterEach(() => {
    closeDatabase();
    try {
      require('fs').unlinkSync(TEST_DB_PATH);
    } catch {}
  });

  describe('GET /api/sessions', () => {
    it('should return all sessions', async () => {
      const req = new Request('http://localhost/api/sessions');
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.data).toBeDefined();
      expect(body.data.length).toBeGreaterThan(0);
    });

    it('should respect limit parameter', async () => {
      const req = new Request('http://localhost/api/sessions?limit=1');
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data.length).toBeLessThanOrEqual(1);
    });
  });

  describe('GET /api/sessions/:id', () => {
    it('should return session by id', async () => {
      const req = new Request('http://localhost/api/sessions/api-test-session');
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.data.id).toBe('api-test-session');
    });

    it('should return 404 for non-existent session', async () => {
      const req = new Request('http://localhost/api/sessions/non-existent');
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.success).toBe(false);
    });
  });

  describe('GET /api/requests', () => {
    it('should return all requests', async () => {
      const req = new Request('http://localhost/api/requests');
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.data.length).toBeGreaterThan(0);
    });
  });

  describe('GET /api/dashboard', () => {
    it('should return dashboard data', async () => {
      const req = new Request('http://localhost/api/dashboard');
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.data.summary).toBeDefined();
      expect(body.data.sessions).toBeDefined();
      expect(body.data.requests).toBeDefined();
    });

    it('should reflect fromTs/toTs range on chartSection stats (avg/p95/error)', async () => {
      // 과거(범위 밖) — 1시간 전 ~ 50분 전: prompt + tool_call PostToolUse(에러 포함)
      const oldBase = Date.now() - 60 * 60_000;
      createRequest(db.instance, {
        id: 'old-prompt',
        session_id: 'api-test-session',
        timestamp: oldBase,
        type: 'prompt',
        model: 'claude-3-5-sonnet-20241022',
        tokens_input: 10_000,
        tokens_output: 5_000,
        tokens_total: 15_000,
        cache_creation_tokens: 5_000,
        cache_read_tokens: 20_000,
        tokens_confidence: 'high',
      });
      createRequest(db.instance, {
        id: 'old-tool',
        session_id: 'api-test-session',
        timestamp: oldBase + 1_000,
        type: 'tool_call',
        tool_name: 'Bash',
        tool_detail: 'error: bad command',
        event_type: 'tool',
        duration_ms: 50_000,
      });

      // 최근(범위 안) — 5분 전 ~ 지금: tool_call PostToolUse 1건(빠름, 정상)
      const recentBase = Date.now() - 5 * 60_000;
      createRequest(db.instance, {
        id: 'recent-tool',
        session_id: 'api-test-session',
        timestamp: recentBase,
        type: 'tool_call',
        tool_name: 'Read',
        tool_detail: 'ok',
        event_type: 'tool',
        duration_ms: 100,
      });

      // 범위: 10분 전 ~ 지금  (recent-tool만 포함되어야 함)
      const fromTs = Date.now() - 10 * 60_000;
      const toTs = Date.now();
      const req = new Request(`http://localhost/api/dashboard?from=${fromTs}&to=${toTs}`);
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);

      const s = body.data.summary;
      // recent-tool(100ms)만 평균/P95에 반영되어야 함 — 50_000ms 이상값 미포함
      expect(s.avgDurationMs).toBe(100);
      expect(s.p95DurationMs).toBe(100);
      // recent-tool은 'ok'라 오류 0건
      expect(s.errorRate).toBe(0);
      // proxy 통계(요청수/비용)는 dashboard summary 책임이 아니라 /api/stats/proxy 가
      //   별도 제공한다. proxyTotalCostUsd 는 ADR-015(costUsd 제거)로 summary 에서 제외됐다.
    });

    it('should aggregate over full history when fromTs/toTs are not provided', async () => {
      const oldBase = Date.now() - 60 * 60_000;
      createRequest(db.instance, {
        id: 'full-tool',
        session_id: 'api-test-session',
        timestamp: oldBase,
        type: 'tool_call',
        tool_name: 'Bash',
        tool_detail: 'ok',
        event_type: 'tool',
        duration_ms: 200,
      });

      const req = new Request('http://localhost/api/dashboard');
      const res = await apiRouter(req, db.instance);

      const body = await res.json();
      expect(body.success).toBe(true);
      // 전체 기간 집계 시 full-tool이 평균 계산에 반영되어야 함
      expect(body.data.summary.avgDurationMs).toBe(200);
      expect(body.data.summary.p95DurationMs).toBe(200);
    });
  });

  describe('404 Handling', () => {
    it('should return 404 for unknown API endpoint', async () => {
      const req = new Request('http://localhost/api/unknown');
      const res = await apiRouter(req, db.instance);

      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.success).toBe(false);
    });
  });
});
