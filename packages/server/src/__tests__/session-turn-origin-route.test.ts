/**
 * GET /api/sessions/:id/turns — 턴마다 입력 출처 origin + meta.auto_count (5.2 S21)
 *
 * 재현한 문제:
 *  - turns 응답에 입력 출처가 없어 흐름 탭이 「자동」 꼬리표·[사람 입력만]·「34 턴 · 자동 12」 를 그릴 수 없었다.
 *
 * 검증 범위:
 *  - requests.prompt_origin 이 있으면 그대로, NULL 이면 classifyPromptOrigin(preview) — 첫 사람 입력(세션 제목)과 같은 규칙.
 *  - 프롬프트가 없는 턴은 unknown(사람이라고 꾸미지 않는다).
 *  - meta.auto_count 는 자르기(limit) 전 전체 턴의 auto 수.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createSession, createRequest } from '@spyglass/storage';
import { apiRouter } from '../api';

const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-turn-origin-${SUFFIX}.db`);
let db: SpyglassDatabase;
const BASE = Date.now() - 600_000;
const S = 'sess-origin';

function prompt(turn: string, ts: number, preview: string, origin: string | null): void {
  createRequest(db.instance, {
    id: `p-${turn}`, session_id: S, turn_id: turn, timestamp: ts, type: 'prompt', event_type: 'prompt',
    preview, prompt_origin: origin, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  });
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  createSession(db.instance, { id: S, project_name: 'alpha', started_at: BASE });
  prompt(`${S}-T1`, BASE + 1_000, '변경 사항 원격에 올려줘', 'human');
  prompt(`${S}-T2`, BASE + 2_000, '검사 실패 알림', 'auto'); // 저장된 auto 가 글보다 앞선다
  // 옛 행(NULL) — 같은 분류기로: 사람 글 / 백그라운드 작업 알림
  prompt(`${S}-T3`, BASE + 3_000, '로그 다시 봐줘', null);
  prompt(`${S}-T4`, BASE + 4_000, '<task-notification>작업 끝</task-notification>', null);
  // 프롬프트 없는 턴(도구 행만)
  createRequest(db.instance, {
    id: 't5', session_id: S, turn_id: `${S}-T5`, timestamp: BASE + 5_000, type: 'tool_call', event_type: 'tool', tool_name: 'Bash',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 5,
  });
});

afterAll(() => {
  try { db.close(); } catch {}
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch {} }
});

type Turns = { data: Array<{ turn_id: string; origin: string }>; meta: { total: number; auto_count: number } };

async function turns(query = ''): Promise<Turns> {
  const res = await apiRouter(new Request(`http://x/api/sessions/${S}/turns${query}`), db.instance);
  expect(res.status).toBe(200);
  return (await res.json()) as Turns;
}

describe('turns 의 입력 출처', () => {
  it('저장된 출처는 그대로, NULL 은 같은 분류기, 프롬프트 없으면 unknown', async () => {
    const body = await turns();
    const byTurn = Object.fromEntries(body.data.map((t) => [t.turn_id.replace(`${S}-`, ''), t.origin]));
    expect(byTurn).toEqual({ T1: 'human', T2: 'auto', T3: 'human', T4: 'auto', T5: 'unknown' });
  });

  it('meta.auto_count 는 자르기 전 전체 기준', async () => {
    const body = await turns('?limit=1');
    expect(body.data.length).toBe(1);
    expect(body.meta.total).toBe(5);
    expect(body.meta.auto_count).toBe(2);
  });
});
