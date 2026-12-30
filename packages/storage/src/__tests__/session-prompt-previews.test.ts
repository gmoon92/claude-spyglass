/**
 * getSessionPromptPreviews — 세션 제목 후보(사람 입력 또는 아직 분류 전) 프롬프트 미리보기 (4.17 F31).
 *
 * 고정하는 것:
 *  - 자동(auto)·판정 보류(unknown) 프롬프트는 후보가 아니다. 사람(human)과 분류 전(NULL)만, 시간 순.
 *  - 압축(zstd-b64)된 미리보기를 풀어서 준다. 풀 수 없는 값은 text=null(후보에서 빼지 않고 호출처가 건너뛴다).
 *  - 다른 세션·도구 행은 섞이지 않고, limit 만큼만 준다.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { getFirstPromptPreviews, getSessionPromptPreviews } from '../queries/session/prompt-previews';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run("INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'demo', 1000), ('s2', 'demo', 1000)");
});
afterEach(() => db.close());

function prompt(id: string, ts: number, preview: string | null, origin: string | null, o: { algo?: string | null; session?: string; type?: string } = {}) {
  db.run(
    `INSERT INTO requests (id, session_id, timestamp, type, preview, preview_algo, prompt_origin)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, o.session ?? 's1', ts, o.type ?? 'prompt', preview, o.algo ?? null, origin],
  );
}

describe('getSessionPromptPreviews', () => {
  test('사람·분류 전 프롬프트만 시간 순으로 준다', () => {
    prompt('a1', 100, 'You have 1 orchestration message.', 'auto');
    prompt('u1', 150, 'Your claude.ai usage limit has reset', 'unknown');
    prompt('h1', 300, '로그인 화면 고쳐 줘', 'human');
    prompt('n1', 200, '분류 전 입력', null);

    expect(getSessionPromptPreviews(db, 's1')).toEqual([
      { request_id: 'n1', timestamp: 200, text: '분류 전 입력', prompt_origin: null },
      { request_id: 'h1', timestamp: 300, text: '로그인 화면 고쳐 줘', prompt_origin: 'human' },
    ]);
  });

  test('압축된 미리보기를 풀고, 풀 수 없으면 text=null', () => {
    const packed = Buffer.from(Bun.zstdCompressSync(new TextEncoder().encode('압축된 첫 입력'))).toString('base64');
    prompt('z1', 100, packed, 'human', { algo: 'zstd-b64' });
    prompt('bad', 200, 'not-base64-zstd', 'human', { algo: 'zstd-b64' });

    const rows = getSessionPromptPreviews(db, 's1');
    expect(rows.map((r) => [r.request_id, r.text])).toEqual([['z1', '압축된 첫 입력'], ['bad', null]]);
  });

  test('다른 세션·도구 행은 섞이지 않고 limit 만큼만 준다', () => {
    prompt('h1', 100, '첫째', 'human');
    prompt('h2', 200, '둘째', 'human');
    prompt('h3', 300, '셋째', 'human');
    prompt('t1', 50, '도구 행', null, { type: 'tool_call' });
    prompt('o1', 10, '다른 세션', 'human', { session: 's2' });

    expect(getSessionPromptPreviews(db, 's1', 2).map((r) => r.request_id)).toEqual(['h1', 'h2']);
    expect(getSessionPromptPreviews(db, 'missing')).toEqual([]);
  });
});

describe('getFirstPromptPreviews', () => {
  test('답이 있으면 getSessionPromptPreviews 의 첫 후보와 같고, 가를 수 없는 세션은 답에 없다', () => {
    const sessions = ['human', 'pending', 'auto-first', 'same-time', 'no-prompt'];
    prompt('h2', 200, '둘째', 'human', { session: 'human' });
    prompt('h1', 100, '첫째', 'human', { session: 'human' });
    prompt('t1', 50, '도구 행', null, { session: 'human', type: 'tool_call' });
    prompt('n1', 100, '분류 전 입력', null, { session: 'pending' });
    prompt('a1', 100, '자동 입력', 'auto', { session: 'auto-first' });
    prompt('a2', 200, '사람 입력', 'human', { session: 'auto-first' });
    prompt('s2', 100, '나', 'human', { session: 'same-time' });
    prompt('s1', 100, '가', 'human', { session: 'same-time' });

    const firsts = getFirstPromptPreviews(db, sessions);
    expect([...firsts.keys()].sort()).toEqual(['human', 'pending']);
    for (const [id, first] of firsts) expect([first]).toEqual(getSessionPromptPreviews(db, id, 1));
  });
});
