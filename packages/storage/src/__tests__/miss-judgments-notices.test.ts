/**
 * 판정 근거 발췌에 도구 알림을 남기지 않는다 (5.1 기획 1절 1번 조건 1 — 알림 걷고 남은 글, 개발 대장 후속)
 *
 * 사람 글 뒤에 Orca 알림("You have N orchestration message… Run `orca orchestration check …`")이 붙어 들어온 턴을 판정하면
 * 판정 행 발췌(80자, 원문 정리 뒤 365일 남는 근거)에 알림 문구가 들어갔다. 사람이 친 부분만 남아야 한다.
 * 알림 걷기 규칙은 @spyglass/types tool-notices 한 곳(server 출처 분류·매칭과 같다).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createSession } from '../queries/session/write';
import { createRequest } from '../queries/request/write';
import { listDocVerdicts, upsertDocVerdict, verdictExcerpt } from '../queries/hit-rate/miss-judgments';

const NUDGE = 'You have 1 orchestration message. Run `orca orchestration check --terminal term_x`.';
let db: Database;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's1', project_name: 'hub', started_at: Date.now() - 60_000 });
});
afterEach(() => db.close());

describe('판정 근거 발췌 — 도구 알림 걷기', () => {
  test('verdictExcerpt 는 사람 글 앞뒤의 알림 문장을 걷어 낸다 — 알림뿐이면 발췌 없음', () => {
    expect(verdictExcerpt(`다 되면 바로 개발 착수해 ${NUDGE}`)).toBe('다 되면 바로 개발 착수해');
    expect(verdictExcerpt(`${NUDGE} 그리고 기획자들 최종 문서는?`)).toBe('그리고 기획자들 최종 문서는?');
    expect(verdictExcerpt(NUDGE)).toBeNull();
  });

  test('알림이 붙은 턴을 판정하면 저장된 발췌에 알림 문구가 없다', () => {
    createRequest(db, {
      id: 'r1', session_id: 's1', turn_id: 'T1', timestamp: Date.now() - 1000, type: 'prompt',
      preview: `커밋 메시지 써서 커밋해줘 ${NUDGE}`, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
    } as never);
    upsertDocVerdict(db, { turn_id: 'T1', kind: 'skill', name: 'commit', verdict: 'yes', judged_at: Date.now() });
    const [row] = listDocVerdicts(db, { kind: 'skill', name: 'commit' });
    expect(row!.excerpt).toBe('커밋 메시지 써서 커밋해줘');
  });
});
