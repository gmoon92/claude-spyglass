/**
 * Collect API Integration Tests
 *
 * @description 훅 → 서버 → DB E2E 테스트
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import {
  SpyglassDatabase,
  closeDatabase,
  getAllRequests,
  getSessionById,
} from '@spyglass/storage';
import { processHookEvent, collectHandler, handleHookHttpRequest, type NormalizedHookPayload } from '../hook';
import { servedPorts } from '@spyglass/types';

/** 이 서버가 내준 화면의 Origin — CORS 는 이 서버 포트(설정값)의 화면만 허용한다(types served-endpoints). */
const SERVED_ORIGIN = `http://localhost:${[...servedPorts()][0]}`;

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-collect-test-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');

describe('Collect API', () => {
  let db: SpyglassDatabase;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  });

  afterEach(() => {
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) {
      try { require('fs').unlinkSync(TEST_DB_PATH + s); } catch {}
    }
  });

  describe('processHookEvent', () => {
    it('should create new session on first request', () => {
      const payload: NormalizedHookPayload = {
        id: 'req-1',
        session_id: 'session-1',
        project_name: 'test-project',
        timestamp: Date.now(),
        event_type: 'prompt',
        request_type: 'prompt',
        model: 'claude-sonnet',
        tokens_input: 100,
        tokens_output: 50,
        tokens_total: 150,
        source: 'test',
      };

      const result = processHookEvent(db.instance, payload);

      expect(result.success).toBe(true);
      expect(result.saved).toBe(true);

      // 세션 생성 확인
      const session = getSessionById(db.instance, 'session-1');
      expect(session).toBeDefined();
      expect(session?.project_name).toBe('test-project');
    });

    it('should save request with correct data', () => {
      const payload: NormalizedHookPayload = {
        id: 'req-2',
        session_id: 'session-2',
        project_name: 'test-project',
        timestamp: 1234567890,
        event_type: 'tool',
        request_type: 'tool_call',
        tool_name: 'Read',
        tokens_input: 50,
        tokens_output: 25,
        tokens_total: 75,
        duration_ms: 500,
        source: 'test',
      };

      processHookEvent(db.instance, payload);

      // 요청 저장 확인
      const requests = getAllRequests(db.instance);
      expect(requests).toHaveLength(1);
      expect(requests[0].id).toBe('req-2');
      expect(requests[0].type).toBe('tool_call');
      expect(requests[0].tool_name).toBe('Read');
      expect(requests[0].tokens_total).toBe(75);
    });

    it('should accumulate session tokens', () => {
      // 세션 토큰 = 토큰 단일 출처 정의(이주 076 트리거): 도구·응답 행의 입력+출력+캐시, prompt 행은 직전 턴 값이라 제외.
      const sessionId = 'session-3';

      // 직전 턴 값을 가진 prompt 행 — 세지 않는다
      processHookEvent(db.instance, {
        id: 'req-3p',
        session_id: sessionId,
        project_name: 'test',
        timestamp: Date.now(),
        event_type: 'prompt',
        request_type: 'prompt',
        tokens_input: 1184,
        tokens_output: 25,
        tokens_total: 1209,
        source: 'test',
      });

      // 도구 행 두 개(서로 다른 응답)
      processHookEvent(db.instance, {
        id: 'req-3a',
        session_id: sessionId,
        project_name: 'test',
        timestamp: Date.now(),
        event_type: 'tool',
        request_type: 'tool_call',
        tool_name: 'Read',
        tokens_input: 100,
        tokens_output: 50,
        tokens_total: 150,
        cache_read_tokens: 1000,
        source: 'test',
      });
      processHookEvent(db.instance, {
        id: 'req-3b',
        session_id: sessionId,
        project_name: 'test',
        timestamp: Date.now(),
        event_type: 'tool',
        request_type: 'tool_call',
        tool_name: 'Read',
        tokens_input: 200,
        tokens_output: 100,
        tokens_total: 300,
        source: 'test',
      });

      const session = getSessionById(db.instance, sessionId);
      expect(session?.total_tokens).toBe(1450); // (100+50+1000) + (200+100), prompt 행 제외
    });

    it('should reject invalid payload', () => {
      const result = processHookEvent(db.instance, {
        id: '',
        session_id: '',
        project_name: 'test',
        timestamp: Date.now(),
        event_type: 'prompt',
        request_type: 'prompt',
        tokens_input: 0,
        tokens_output: 0,
        tokens_total: 0,
        source: 'test',
      });

      expect(result.success).toBe(false);
      expect(result.error).toContain('Missing required fields');
    });
  });

  describe('collectHandler HTTP', () => {
    it('should reject non-POST methods', async () => {
      const req = new Request('http://localhost:9999/collect', { method: 'GET' });
      const res = await collectHandler(req, db);

      expect(res.status).toBe(405);

      const body = await res.json();
      expect(body.error).toBe('Method not allowed');
    });

    it('should handle valid POST request', async () => {
      const payload: NormalizedHookPayload = {
        id: 'http-req-1',
        session_id: 'http-session',
        project_name: 'http-test',
        timestamp: Date.now(),
        event_type: 'prompt',
        request_type: 'prompt',
        model: 'claude-sonnet',
        tokens_input: 100,
        tokens_output: 50,
        tokens_total: 150,
        source: 'http-test',
      };

      const req = new Request('http://localhost:9999/collect', {
        method: 'POST',
        // CORS SSoT 전환(보안): 와일드카드('*') 제거 후 동작 검증을 위해 허용 origin 명시.
        headers: { 'Content-Type': 'application/json', Origin: SERVED_ORIGIN },
        body: JSON.stringify(payload),
      });

      const res = await collectHandler(req, db);

      expect(res.status).toBe(200);

      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.saved).toBe(true);

      // CORS 헤더 확인 — 와일드카드 대신 허용 origin echo + Vary: Origin.
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe(SERVED_ORIGIN);
      expect(res.headers.get('Vary')).toBe('Origin');
    });

    it('should handle invalid JSON', async () => {
      const req = new Request('http://localhost:9999/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not valid json',
      });

      const res = await collectHandler(req, db);

      expect(res.status).toBe(400);

      const body = await res.json();
      expect(body.error).toBe('Invalid JSON payload');
    });
  });

  describe('handleHookHttpRequest — raw hook payload', () => {
    it('hook_event_name 누락 시 400 반환, 크래시 없음 (regression: TypeError on undefined.toLowerCase)', async () => {
      const req = new Request('http://localhost:9999/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: undefined }),
      });

      const res = await handleHookHttpRequest(req, db);

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.error).toBe('Missing hook_event_name');
    });

    it('빈 객체 페이로드 — hook_event_name 없으므로 400', async () => {
      const req = new Request('http://localhost:9999/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      const res = await handleHookHttpRequest(req, db);

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
    });

    it('정상 PreToolUse 페이로드 — 200', async () => {
      const req = new Request('http://localhost:9999/collect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hook_event_name: 'PreToolUse',
          session_id: 'raw-session-1',
          cwd: '/tmp/test-project',
          tool_name: 'Read',
          tool_use_id: 'tool-1',
          tool_input: { file_path: '/tmp/foo.ts' },
        }),
      });

      const res = await handleHookHttpRequest(req, db);

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
    });
  });

  describe('Multiple requests flow', () => {
    it('should handle multiple requests to same session', () => {
      const sessionId = 'multi-session';
      const requests = [
        { id: 'm1', type: 'prompt', tokens: 100 },
        { id: 'm2', type: 'tool_call', tool: 'Read', tokens: 50 },
        { id: 'm3', type: 'prompt', tokens: 200 },
      ];

      for (const req of requests) {
        processHookEvent(db.instance, {
          id: req.id,
          session_id: sessionId,
          project_name: 'multi-test',
          timestamp: Date.now(),
          event_type: req.type === 'tool_call' ? 'tool' : req.type,
          request_type: req.type as 'prompt' | 'tool_call',
          tool_name: req.tool,
          tokens_input: req.tokens,
          tokens_output: Math.floor(req.tokens / 2),
          tokens_total: req.tokens,
          source: 'test',
        });
      }

      // 모든 요청 저장 확인
      const allRequests = getAllRequests(db.instance);
      expect(allRequests).toHaveLength(3);

      // 세션 토큰 합계 확인
      const session = getSessionById(db.instance, sessionId);
      // prompt 행은 직전 턴 값이라 세지 않는다(이주 076) — 도구 행 입력 50 + 출력 25.
      expect(session?.total_tokens).toBe(75);
    });
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
