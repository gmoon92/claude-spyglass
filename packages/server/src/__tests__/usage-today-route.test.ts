/**
 * GET /api/usage/today — 라우트 계약 테스트(4.17 F05, ADR-002 결정 3).
 *
 * 쓰임: 메뉴 막대 ③ "오늘 평소의 1.3배"(데스크톱 tray-data.readToday 는 ratio 만 읽는다)와 홈 "오늘" 카드.
 * 응답 모양: { success, data: { weight, tokens, typical_weight, ratio, days_of_history, as_of, day_start, days, top_sessions } }
 *   - days: 최근 14일 일별(오늘 포함) · top_sessions: 오늘 사용량 큰 세션 3개
 *   - weight: 오늘 사용량(비용 무게) · tokens: 원 토큰
 *   - typical_weight·ratio: 쓴 날이 7일 미만이면 null(화면은 오늘 값만)
 * 계산 규칙 자체는 storage usage-today.test.ts 가 고정한다. 여기서는 HTTP 경계와 모양만 본다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createProxyRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-usage-today-${SUFFIX}.db`);
let db: SpyglassDatabase;

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
});
afterAll(() => {
  db.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

function call(method = 'GET'): Promise<Response> {
  return apiRouter(new Request('http://127.0.0.1:45277/api/usage/today', { method }), db.instance);
}

describe('GET /api/usage/today', () => {
  it('기록이 없으면 0 과 비교 없음(null)', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(Object.keys(body.data).sort()).toEqual(
      ['as_of', 'day_start', 'days', 'days_of_history', 'ratio', 'tokens', 'top_sessions', 'typical_weight', 'weight'],
    );
    expect(body.data).toMatchObject({ weight: 0, tokens: 0, typical_weight: null, ratio: null, days_of_history: 0 });
    expect(body.data.day_start).toBeLessThanOrEqual(body.data.as_of);
    expect(body.data.days).toHaveLength(14);
    expect(body.data.top_sessions).toEqual([]);
  });

  it('오늘 쓴 양을 사용량(무게)으로 준다 — 출력 20토큰 = 100', async () => {
    createProxyRequest(db.instance, {
      id: 'p-today', timestamp: Date.now() - 1000, method: 'POST', path: '/v1/messages', status_code: 200,
      model: 'claude-opus-5-5', tokens_input: 0, tokens_output: 20, cache_read_tokens: 0, cache_creation_tokens: 0,
      session_id: null, api_request_id: 'msg_today',
    });
    const body = await (await call()).json();
    expect(body.data.weight).toBe(100);
    expect(body.data.tokens).toBe(20);
  });

  it('?project= 면 그 프로젝트 세션의 호출만 센다(세션 모르는 호출은 빠진다)', async () => {
    const body = await (await apiRouter(new Request('http://127.0.0.1:45277/api/usage/today?project=hub'), db.instance)).json();
    expect(body.data.weight).toBe(0); // 위에서 넣은 호출은 session_id 가 없다
  });

  it('GET 만 받는다', async () => {
    const res = await call('POST');
    expect(res.status).not.toBe(200);
  });
});
