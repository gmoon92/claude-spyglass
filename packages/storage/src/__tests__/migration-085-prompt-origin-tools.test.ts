/**
 * migration 085 — 도구가 넣은 프롬프트 다시 분류 준비(5.1 기획 1절 1번)
 *
 * 사람으로 저장된 프롬프트 중 알림·명령이 있을 수 있는 행(평문에 'orchestration', 압축·암호화 미리보기)만 출처를
 * NULL 로 되돌려 배경 채우기가 새 규칙으로 다시 매기게 한다. 자동·모름·다른 사람 행은 그대로. E4 스냅숏 표지는 지운다.
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runMigrations } from '../migrator';

const SQL = readFileSync(join(import.meta.dir, '..', '..', 'migrations', '085-prompt-origin-tools.sql'), 'utf8');

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

const insert = (id: string, origin: string | null, preview: string | null, algo: string | null = null, type = 'prompt'): void => {
  db.run(
    `INSERT INTO requests (id, session_id, timestamp, type, preview, preview_algo, prompt_origin, tokens_input, tokens_output, tokens_total, duration_ms)
     VALUES (?, 's1', 1, ?, ?, ?, ?, 0, 0, 0, 0)`,
    [id, type, preview, algo, origin],
  );
};
const originOf = (id: string): string | null => (db.query('SELECT prompt_origin FROM requests WHERE id = ?').get(id) as { prompt_origin: string | null }).prompt_origin;

describe('migration 085 — 프롬프트 출처 다시 분류 준비', () => {
  it('user_version 이 85 이상', () => {
    expect((db.query('PRAGMA user_version').get() as { user_version: number }).user_version).toBeGreaterThanOrEqual(85);
  });

  it('알림·명령이 있을 수 있는 사람 행만 미분류로 되돌린다', () => {
    insert('cmd', 'human', '메일함에 새 메일(가나다)이 있다. orca orchestration check 로 읽고 수행한 뒤 답장해라.');
    insert('nudge', 'human', '다 되면 개발해 You have 1 orchestration message. Run `orca orchestration check`.');
    insert('zstd', 'human', 'KLUv/QBYAAA=', 'zstd-b64');
    insert('plain', 'human', '커밋하고 푸시해');
    insert('auto', 'auto', 'You have 1 orchestration message.');
    insert('unknown', 'unknown', 'orchestration');
    insert('tool', null, 'orchestration', null, 'tool_call');
    db.exec(SQL);
    expect(originOf('cmd')).toBeNull();
    expect(originOf('nudge')).toBeNull();
    expect(originOf('zstd')).toBeNull();
    expect(originOf('plain')).toBe('human');
    expect(originOf('auto')).toBe('auto');
    expect(originOf('unknown')).toBe('unknown');
    expect(originOf('tool')).toBeNull();
  });

  it('턴 요약 스냅숏 표지를 지워 다음 유지보수가 보존 기간 전체를 다시 판정하게 한다 — 다른 키는 그대로', () => {
    for (const key of ['turn_hit_summary.backfilled_at', 'turn_hit_summary.snapshot_to', 'other.key']) {
      db.run('INSERT OR REPLACE INTO metadata (key, value) VALUES (?, ?)', [key, '1']);
    }
    db.exec(SQL);
    const keys = (db.query('SELECT key FROM metadata ORDER BY key').all() as Array<{ key: string }>).map((r) => r.key);
    expect(keys).toContain('other.key');
    expect(keys).not.toContain('turn_hit_summary.backfilled_at');
    expect(keys).not.toContain('turn_hit_summary.snapshot_to');
  });
});
