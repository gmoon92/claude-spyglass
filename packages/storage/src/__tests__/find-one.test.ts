/**
 * 찾은 줄 하나(GET /api/find/one 의 조회) — 그 말의 답과 그다음 부탁, 고른 것과 고르지 않은 것을 바르게 잇는가.
 */
import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { findTexts } from '../queries/find';
import { getFoundOne } from '../queries/find-one';
import { FIND_RECOUNT } from '../queries/find-texts';
import { createRequest, type CreateRequestParams } from '../queries/request/write';
import { drainRecountQueue } from '../queries/usage/recount-queue';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s', 'p', 1), ('other', 'p', 1)`);
});
afterEach(() => db.close());

const add = (id: string, timestamp: number, p: Partial<CreateRequestParams>): string => createRequest(db, { id, session_id: 's', turn_id: 't', timestamp, type: 'prompt', ...p });
const say = (id: string, at: number, preview: string, p: Partial<CreateRequestParams> = {}): string => add(id, at, { prompt_origin: 'human', preview, ...p });
const answer = (id: string, at: number, preview: string, p: Partial<CreateRequestParams> = {}): string => add(id, at, { type: 'response', preview, ...p });
const one = (id: string, now = 1_000) => {
  drainRecountQueue(db, [FIND_RECOUNT], 1_000, (_kind, err) => { if (err) throw err; });
  return getFoundOne(db, id, now);
};

it('내 말에는 다음에 말하기 전까지의 마지막 답을 잇는다', () => {
  say('a', 10, '합계가 틀려');
  answer('mid', 11, '찾아 보겠습니다.');
  answer('end', 12, '할인을 두 번 뺍니다. 마지막 것을 지웠습니다.');
  answer('helper', 13, '하위 에이전트의 말', { agent_id: 'x' });
  answer('elsewhere', 14, '다른 대화의 답', { session_id: 'other' });
  say('b', 20, '시험도 돌려 줘');
  answer('later', 21, '통과했습니다.');
  const text = '할인을 두 번 뺍니다. 마지막 것을 지웠습니다.';
  expect(one('a')).toEqual({
    ask: '합계가 틀려', answer: { first: '할인을 두 번 뺍니다.', rest: '마지막 것을 지웠습니다.', text, cut: false }, state: null, nextAsk: '시험도 돌려 줘', decision: null,
  });
  expect(one('mid')).toMatchObject({ ask: '합계가 틀려', answer: { text: '찾아 보겠습니다.' }, nextAsk: '시험도 돌려 줘' });
  expect(one('b')).toMatchObject({ answer: { first: '통과했습니다.', rest: null }, nextAsk: null });
});

it('답이 아직 없으면 null 이고, 앞부분만 남은 답은 그렇다고 알린다', () => {
  say('a', 10, '하나');
  say('b', 20, '둘');
  answer('long', 21, '가'.repeat(2_500));
  expect(one('a')!.answer).toBeNull();
  expect(one('b')!.answer!.cut).toBe(true);
});

it('답이 아직 없으면 그 대화의 지금 상태를 준다. 그 뒤로 말을 더 했거나 답이 있으면 주지 않는다', () => {
  say('a', 10, '하나');
  say('b', 20, '둘');
  expect([one('a')!.state, one('b')!.state]).toEqual([null, 'running']);
  expect(one('b', 24 * 60 * 60_000)!.state).toBe('stopped');
  answer('end', 21, '끝');
  expect(one('b')!.state).toBeNull();
});

it('정한 것은 물음마다 고른 답과 고르지 않은 보기를 나눈다', () => {
  const q = (question: string, ...labels: string[]): object => ({ question, options: labels.map((label) => ({ label })) });
  say('a', 10, '보고서 만들어 줘');
  add('q', 11, {
    type: 'tool_call', event_type: 'tool', tool_name: 'AskUserQuestion', payload: JSON.stringify({
      tool_input: { questions: [q('합계는?', '맨 위', '맨 아래', '표마다'), q('색은?', '검정', '회색, 옅게', '파랑'), q('이름은?', '가')] },
      tool_response: { answers: { '합계는?': '맨 위', '색은?': '검정, 회색, 옅게' } },
    }),
  });
  expect(one('q')).toMatchObject({ ask: '보고서 만들어 줘', answer: null, decision: { question: '합계는?', chosen: '맨 위', others: ['맨 아래', '표마다'] } });
  const ids = findTexts(db, { q: '은', kind: 'decision', limit: 5 }).rows.map((r) => r.id);
  expect(ids.map((id) => one(id)!.decision)).toEqual([
    { question: '색은?', chosen: '검정, 회색, 옅게', others: ['파랑'] },
    { question: '이름은?', chosen: null, others: ['가'] },
  ]);
});

it('파일과 없는 줄은 null 이다', () => {
  add('f', 10, { type: 'tool_call', event_type: 'tool', tool_name: 'Edit', tool_detail: '/a.ts' });
  expect([one('f'), one('none'), one('none.1')]).toEqual([null, null, null]);
});
