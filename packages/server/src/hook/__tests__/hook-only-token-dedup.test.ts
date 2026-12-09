/**
 * 프록시 없는 세션의 토큰 중복 귀속 재현 (ux-clarity A6·D-3, 점검 1절 '부분').
 *
 * 운영 조건 그대로: 프록시 기록(proxy_requests·proxy_tool_uses)이 없고 transcript 만 있다.
 *  - Claude Code transcript 는 한 API 응답(message.id 하나)의 블록마다 줄을 따로 쓰고, 줄마다 같은 usage 를 적는다.
 *  - 병렬 도구 2개 → PostToolUse 2번. 각 행은 transcript 마지막 assistant 줄의 usage 를 가져온다(같은 응답).
 *  - 같은 응답의 text 블록은 응답 행(resp-msg-<id>)으로도 저장된다.
 *
 * 예전 버그: 도구 행의 api_request_id 는 proxy_tool_uses 로만 채워져 프록시 없으면 NULL →
 *   token-usage.ts 중복 제거 열쇠가 없어 같은 응답 usage 를 도구 2행 + 응답 1행 = 3번 셌다.
 *   (dashboard-token-summary.test.ts 는 훅 행에 id 를 직접 넣어 이 경로를 보지 못했다.)
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { SpyglassDatabase, closeDatabase, getRequestById, getTokenUsageTotals } from '@spyglass/storage';
import { handleHookHttpRequest } from '../http-entry';
import type { HookProcessResult } from '../types';

const TEST_DB_PATH = `/tmp/spyglass-hook-dedup-${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`;

const USAGE = { input_tokens: 3, output_tokens: 120, cache_creation_input_tokens: 400, cache_read_input_tokens: 9000 };
const ONE_CALL = 3 + 120 + 400 + 9000;

function line(content: Record<string, unknown>, ts: string): string {
  return JSON.stringify({
    type: 'assistant', timestamp: ts,
    message: { id: 'msg_parallel', model: 'claude-opus-5-5', role: 'assistant', content: [content], usage: USAGE },
  });
}

function post(db: SpyglassDatabase, raw: Record<string, unknown>): Promise<HookProcessResult> {
  const req = new Request('http://localhost/collect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hook_event_name: 'PostToolUse', ...raw }),
  });
  return handleHookHttpRequest(req, db).then((r) => r.json() as Promise<HookProcessResult>);
}

describe('프록시 없는 세션 — 같은 응답의 병렬 도구·응답 행은 한 번만 센다', () => {
  let db: SpyglassDatabase;
  let dir: string;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    dir = mkdtempSync(join(tmpdir(), 'spyglass-dedup-'));
  });

  afterEach(() => {
    closeDatabase();
    for (const ext of ['', '-wal', '-shm']) {
      try { unlinkSync(`${TEST_DB_PATH}${ext}`); } catch { /* ignore */ }
    }
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  });

  it('도구 행에 transcript 응답 id 를 남기고, 합계는 API 호출 1건', async () => {
    const transcript = join(dir, 'session.jsonl');
    const now = new Date().toISOString();
    writeFileSync(transcript, [
      line({ type: 'text', text: '두 파일을 동시에 읽겠습니다.' }, now),
      line({ type: 'tool_use', id: 'tu_a', name: 'Read', input: { file_path: '/a' } }, now),
      line({ type: 'tool_use', id: 'tu_b', name: 'Read', input: { file_path: '/b' } }, now),
    ].join('\n') + '\n');

    const session = crypto.randomUUID();
    const base = { session_id: session, cwd: '/tmp/proj-dedup', tool_name: 'Read', tool_response: { ok: true }, transcript_path: transcript };
    const a = await post(db, { ...base, tool_use_id: 'tu_a', tool_input: { file_path: '/a' } });
    const b = await post(db, { ...base, tool_use_id: 'tu_b', tool_input: { file_path: '/b' } });
    expect(a.success && b.success).toBe(true);

    expect(getRequestById(db.instance, a.request_id)!.api_request_id).toBe('msg_parallel');
    expect(getRequestById(db.instance, b.request_id)!.api_request_id).toBe('msg_parallel');

    const t = getTokenUsageTotals(db.instance);
    expect(t.requests).toBe(1);
    expect(t.tokens_total).toBe(ONE_CALL);
    expect(t.estimated).toBe(true);
  });
});
