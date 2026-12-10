/**
 * Stop 응답 중복(D-24) — 같은 시각 response 행이 2건 생기고 둘째 행이 직전 도구 행 usage 를 복제하던 문제.
 *
 * 운영 실측(2026-12 사본): 훅 경로(claude-code-hook) response 16행 중 14행이 같은 메시지의 transcript 백필 행과
 *   70~210ms 차이로 짝을 이뤘다. 모두 세션 첫 턴 — Stop 이 올 때 transcript 에 마지막 텍스트가 아직 없고(앞선
 *   텍스트 응답도 없어 "이미 백필됨" 조기 종료가 안 걸림) 훅이 대체 행을 넣은 뒤, 다음 백필이 진짜 행을 또 넣었다.
 *
 * 재현: ① transcript 에 도구 호출만 있는 상태에서 Stop → 대체 행 ② 마지막 텍스트가 기록된 뒤 다음 Stop(백필)
 * 기대: 그 메시지의 response 행은 백필 행 1건만 남는다(대체 행은 백필이 대신한다).
 *
 * 격리: 고유 임시 DB·임시 transcript + afterEach 삭제.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { appendFileSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { SpyglassDatabase } from '@spyglass/storage';
import { eventsCollectHandler } from '../events';

const TEST_DB_PATH = `/tmp/spyglass-events-stop-dup-${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`;

describe('Stop 응답 — 대체 행과 백필 행 중복(D-24)', () => {
  let db: SpyglassDatabase;
  let dir: string;
  let transcript: string;

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    dir = mkdtempSync(join(tmpdir(), 'spyglass-dup-'));
    transcript = join(dir, 'session.jsonl');
  });

  afterEach(() => {
    db.close();
    for (const suffix of ['', '-wal', '-shm']) {
      try { unlinkSync(TEST_DB_PATH + suffix); } catch { /* noop */ }
    }
    rmSync(dir, { recursive: true, force: true });
  });

  function line(obj: unknown): string {
    return JSON.stringify(obj) + '\n';
  }

  function stop(sessionId: string, message: string): Promise<Response> {
    return eventsCollectHandler(new Request('http://localhost/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hook_event_name: 'Stop',
        session_id: sessionId,
        cwd: '/Users/someone/projects/my-app',
        transcript_path: transcript,
        last_assistant_message: message,
      }),
    }), db.instance);
  }

  function responses(sessionId: string): Array<{ source: string; api_request_id: string | null; tokens_output: number }> {
    return db.instance
      .query("SELECT source, api_request_id, tokens_output FROM requests WHERE session_id = ? AND type = 'response' ORDER BY timestamp")
      .all(sessionId) as never;
  }

  it('첫 턴 Stop 이 transcript 기록보다 먼저 와도 다음 백필 뒤 응답 행은 1건', async () => {
    const sessionId = `dup-${crypto.randomUUID()}`;
    const t0 = Date.now();
    // 첫 턴: 사용자 입력 + 도구 호출 1건(텍스트 없음). 마지막 텍스트는 아직 기록 전.
    writeFileSync(transcript,
      line({ type: 'user', timestamp: new Date(t0 - 3000).toISOString(), message: { role: 'user', content: '확인해 줘' } })
      + line({ type: 'assistant', timestamp: new Date(t0 - 2000).toISOString(), message: {
        id: 'msg_tool', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: {} }],
        usage: { input_tokens: 2, output_tokens: 91, cache_read_input_tokens: 58420 } } }));

    expect((await stop(sessionId, '확인했습니다.')).status).toBe(200);
    expect(responses(sessionId)).toHaveLength(1); // 훅 대체 행(마지막 텍스트가 아직 transcript 에 없음)

    // 마지막 텍스트가 transcript 에 기록된다(메시지 시각은 Stop 직전).
    appendFileSync(transcript, line({ type: 'assistant', timestamp: new Date(t0 - 50).toISOString(), message: {
      id: 'msg_final', model: 'claude-opus-5-5', content: [{ type: 'text', text: '확인했습니다.' }],
      usage: { input_tokens: 2, output_tokens: 142, cache_read_input_tokens: 59797 } } }));

    // 다음 턴 Stop — 백필이 msg_final 을 넣는다.
    expect((await stop(sessionId, '확인했습니다.')).status).toBe(200);

    const rows = responses(sessionId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({ source: 'transcript-assistant-text', api_request_id: 'msg_final', tokens_output: 142 });
  });

  it('다른 내용의 대체 행은 지우지 않는다(백필이 없는 응답은 대체 행이 유일한 기록)', async () => {
    const sessionId = `keep-${crypto.randomUUID()}`;
    writeFileSync(transcript, '');
    expect((await stop(sessionId, '첫 응답')).status).toBe(200);
    appendFileSync(transcript, line({ type: 'assistant', timestamp: new Date(Date.now() + 60_000).toISOString(), message: {
      id: 'msg_other', model: 'claude-opus-5-5', content: [{ type: 'text', text: '나중 응답' }],
      usage: { input_tokens: 1, output_tokens: 5 } } }));
    expect((await stop(sessionId, '나중 응답')).status).toBe(200);
    expect(responses(sessionId).map((r) => r.source).sort()).toEqual(['claude-code-hook', 'transcript-assistant-text']);
  });
});
