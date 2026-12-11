/**
 * 연계 흐름 근거 턴 발췌(5.1 HR4, listFlowTurnInfo) — 기획 조건(msg_6fdc5fe81df3): 발췌는 도구 알림을 걷은 글로.
 * 사람 글 앞뒤에 붙은 Orca 알림("You have N orchestration message… Run `orca orchestration check …`")은 보이지 않고,
 * 알림뿐인 턴은 발췌가 없다(null — 화면은 "원문이 정리되어 볼 수 없습니다" 대신 빈칸 안내).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createSession } from '../queries/session/write';
import { createRequest } from '../queries/request/write';
import { listFlowTurnInfo } from '../queries/hit-rate/flow-calls';

const NUDGE = 'You have 1 orchestration message. Run `orca orchestration check --terminal term_x`.';
let db: Database;
let seq = 0;
const prompt = (turn: string, text: string): void => {
  seq += 1;
  createRequest(db, {
    id: `r${seq}`, session_id: 's1', turn_id: turn, timestamp: seq, type: 'prompt', preview: text,
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0,
  } as never);
};
const info = (turn: string) => listFlowTurnInfo(db, [{ session_id: 's1', turn_id: turn }]).get(`s1\u0000${turn}`);

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  createSession(db, { id: 's1', project_name: 'hub', started_at: 0 });
});
afterEach(() => db.close());

describe('listFlowTurnInfo — 알림 걷기', () => {
  test('사람 글 앞뒤에 붙은 Orca 알림은 발췌에서 빠진다', () => {
    prompt('s1-T1', `${NUDGE}\n커밋하고 올려 줘 ${NUDGE}`);
    expect(info('s1-T1')).toEqual({ project: 'hub', excerpt: '커밋하고 올려 줘' });
  });

  test('알림뿐인 턴은 발췌가 없다', () => {
    prompt('s1-T2', NUDGE);
    expect(info('s1-T2')).toEqual({ project: 'hub', excerpt: null });
  });
});
