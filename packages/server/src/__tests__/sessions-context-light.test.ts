/**
 * sessions-context-light.test.ts — 세션 목록 컨텍스트 일괄 조회가 세션 최고점을 읽지 않는다 (5.2 성능 3a-2)
 *
 * 배경: GET /api/sessions/context 는 세션마다 detectContextSaturation 을 불렀다. 그 안의 getMaxContextProxyForSession 은
 *   세션의 proxy 행을 모두 읽어 (입력+캐시) 순으로 정렬한다 — 큰 세션은 행마다 큰 열까지 읽는다. 운영 사본 53세션에서
 *   이 조회가 2초 넘게 서버를 붙잡아 같은 때 온 다른 요청까지 늦췄다. 응답은 최고점 값을 싣지 않는다(latest_* 만).
 *
 * 계약:
 *   - 일괄 조회는 getMaxContextProxyForSession 을 부르지 않는다.
 *   - 응답 값은 detectContextSaturation(세션 상세 배지·도넛과 같은 판정)의 latest_* · stage · awaiting_post_compact 와 같다.
 *     최근 행 조회의 마지막 대체 단계가 '아무 행' 이라, 최고점 행이 있는 세션 = 최근 행이 있는 세션이다.
 */
import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import * as storage from '@spyglass/storage';
import { SpyglassDatabase, createSession, createProxyRequest, createEvent, invalidateModelLimitsCache } from '@spyglass/storage';
import { currentBasis, detectContextSaturation } from '@spyglass/metrics';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-sessions-context-light-${SUFFIX}.db`);
let db: SpyglassDatabase;
const NOW = Date.now() - 60_000;
const MAIN = crypto.randomUUID();       // 본체 요청 + 그 뒤 부가 질의(도구 없음)
const TOOLLESS = crypto.randomUUID();   // 도구 없는 행만 — 마지막 대체 단계
const COMPACTED = crypto.randomUUID();  // 압축 뒤 요청 없음
const PEAKED = crypto.randomUUID();     // 최고점과 현재 값이 다르다(압축 뒤 줄었다)
const EMPTY = crypto.randomUUID();      // proxy 행 없음
const ALL = [MAIN, TOOLLESS, COMPACTED, PEAKED, EMPTY];

beforeAll(() => {
  invalidateModelLimitsCache();
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  for (const sid of ALL) createSession(db.instance, { id: sid, project_name: 'ctx-light', started_at: NOW - 30_000 });
  let n = 0;
  const proxy = (session: string, ts: number, ctx: number, tools: number, model = 'claude-opus-5-5') => createProxyRequest(db.instance, {
    id: `p${n++}-${SUFFIX}`, timestamp: ts, method: 'POST', path: '/v1/messages', model,
    session_id: session, tokens_input: ctx, tools_count: tools, messages_count: 50,
  });
  proxy(MAIN, NOW, 300_000, 20);
  proxy(MAIN, NOW + 500, 2_000, 0);
  proxy(TOOLLESS, NOW, 40_000, 0, 'claude-haiku-5-5');
  proxy(COMPACTED, NOW, 760_000, 20);
  createEvent(db.instance, { event_id: `ev-${SUFFIX}`, event_type: 'PreCompact', session_id: COMPACTED, timestamp: NOW + 1_000, payload: '{}' });
  proxy(PEAKED, NOW - 5_000, 880_000, 20);
  proxy(PEAKED, NOW, 120_000, 20);
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) { try { unlinkSync(f); } catch {} }
  invalidateModelLimitsCache();
});

async function getContext(): Promise<Record<string, Record<string, unknown>>> {
  const res = await apiRouter(new Request(`http://x/api/sessions/context?ids=${ALL.join(',')}`), db.instance);
  const body = (await res.json()) as { success: boolean; data: Record<string, Record<string, unknown>> };
  expect(body.success).toBe(true);
  return body.data;
}

describe('GET /api/sessions/context 가벼운 판정', () => {
  it('세션 최고점 조회(getMaxContextProxyForSession)를 하지 않는다', async () => {
    const spy = spyOn(storage, 'getMaxContextProxyForSession');
    try {
      await getContext();
      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('값은 세션 상세 판정(detectContextSaturation)의 현재 값과 같다', async () => {
    const data = await getContext();
    const expected: Record<string, Record<string, unknown>> = {};
    for (const id of ALL) {
      const s = detectContextSaturation(db.instance, id);
      if (!(s.latest_context_tokens > 0)) continue;
      expected[id] = {
        latest_pct: s.latest_pct, basis: currentBasis(s), latest_context_tokens: s.latest_context_tokens, latest_at: s.latest_at,
        stage: s.stage, awaiting_post_compact: s.awaiting_post_compact,
      };
    }
    expect(Object.keys(expected).sort()).toEqual([MAIN, TOOLLESS, COMPACTED, PEAKED].sort());
    expect(data).toEqual(expected);
  });
});
