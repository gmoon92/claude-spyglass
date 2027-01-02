/** GET /api/talks/turn — 내 말에서 내려가면 그 일의 답이 나온다. 사이에 알림이나 이어 보낸 말이 끼어도 같고, 멈춘 일에 남의 답을 붙이지 않는다. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEvent, createProxyRequest, createRequest, createSession, getTalk, runMigrations, splitConversation, storeProxyPayloadChunks } from '@spyglass/storage';
import type { TalkShape, TalkTurn } from '@spyglass/types';
import { apiRouter } from '../api';

const T = Date.UTC(2031, 0, 5, 3);
const SECOND = 1_000;
const MARK = '[Request interrupted by user]';
let db: Database;
let dir: string;
let n = 0;
let s = '';

beforeAll(() => { db = new Database(':memory:'); runMigrations(db); dir = mkdtempSync(join(tmpdir(), 'answer-link-')); });
afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => { s = `s${n++}`; createSession(db, { id: s, project_name: '가나', started_at: T }); event(-1, 'SessionStart', { source: 'startup' }); });

const row = (turn: string, sec: number, p: object): unknown => createRequest(db, {
  id: `r${n++}`, session_id: s, turn_id: `${s}-${turn}`, timestamp: T + sec * SECOND, type: 'prompt', model: 'fake-model', ...p,
} as unknown as Parameters<typeof createRequest>[1]);
const mine = (turn: string, sec: number, preview: string): unknown => row(turn, sec, { prompt_origin: 'human', preview });
const notice = (turn: string, sec: number, done = '표 만들기'): unknown => row(turn, sec, { prompt_origin: 'auto', preview: `<task-notification>\n<task-id>a1</task-id>\n<summary>${done} 끝남</summary>\n</task-notification>` });
const tool = (turn: string, sec: number, took = 1, p: object = {}): unknown => row(turn, sec, { type: 'tool_call', event_type: 'tool', tool_name: 'Read', tool_detail: `/p/${sec}.csv`, duration_ms: took * SECOND, ...p });
const said = (turn: string, sec: number, preview: string): unknown => row(turn, sec, { type: 'response', event_type: 'assistant_response', preview, api_request_id: `m${n}`, tokens_input: 1_000, tokens_total: 1_000 });
function event(sec: number, event_type: string, p: { payload?: object; [k: string]: unknown } = {}): void {
  createEvent(db, { event_id: `e${n++}`, event_type, session_id: s, timestamp: T + sec * SECOND, ...p, payload: JSON.stringify(p.payload ?? {}) } as Parameters<typeof createEvent>[1]);
}
/** 대화 기록 파일. 줄마다 [초, 글]. */
const transcript = (...lines: Array<[number, string]>): void => {
  const path = join(dir, `${s}.jsonl`);
  writeFileSync(path, lines.map(([sec, text]) => `${JSON.stringify({ type: 'user', timestamp: new Date(T + sec * SECOND).toISOString(), message: { role: 'user', content: [{ type: 'text', text }] } })}\n`).join(''));
  event(0, 'PreToolUse', { transcript_path: path });
};
/** Claude 에게 보낸 호출. content 는 마지막 메시지다. */
const sent = (sec: number, content: object[], took = 1): void => {
  const id = `p${n++}`;
  createProxyRequest(db, { id, session_id: s, timestamp: T + sec * SECOND, method: 'POST', path: '/v1/messages', status_code: 200, response_time_ms: took * SECOND, tools_count: 9, messages_count: 3 });
  const body = { model: 'fake-model', messages: [{ role: 'user', content: `${MARK} 은 앞 이야기` }, { role: 'assistant', content: [{ type: 'text', text: '네' }] }, { role: 'user', content }] };
  storeProxyPayloadChunks(db, id, splitConversation(JSON.stringify(body))!.chunks, T);
};
const text = (value: string): object => ({ type: 'text', text: value });
const RESULT = { type: 'tool_result', tool_use_id: 'x', content: '표' };
const WORKING = text('<system-reminder>\nThe user sent a new message while you were working:\n하나 더\n</system-reminder>');

const call = async <D>(path: string): Promise<D> => (await (await apiRouter(new Request(`http://x/api/${path}`), db))!.json() as { data: D }).data;
const open = (turn: string): Promise<TalkTurn> => call<TalkTurn>(`talks/turn?id=${s}&turn=${s}-${turn}`);
const brief = ({ end, answer, asks }: TalkTurn): unknown[] => [end, answer, asks.length];

describe('자동 알림이 낌', () => {
  it('일하는 중에 알림이 오면 그 끝의 답이 내 말의 답이다. 어느 차례를 열어도 같다', async () => {
    mine('1', 0, '표를 채워 줘'); tool('1', 2); notice('2', 5); tool('2', 6); notice('3', 9, '검산'); said('3', 12, '채웠습니다'); event(12, 'Stop');
    mine('4', 60, '고마워'); said('4', 61, '네'); event(61, 'Stop');
    const first = await open('1');
    expect(brief(first)).toEqual(['done', '채웠습니다', 1]);
    expect(first).toMatchObject({ origin: 'human', index: 1, to: 1, turns: 4, prev: null, next: `${s}-4`, ms: 12 * SECOND, midway: null });
    expect(first.steps.map((x) => x.at - T)).toEqual([2_000, 6_000]);
    expect(first.notices).toEqual([{ at: T + 5_000, text: '표 만들기 끝남' }, { at: T + 9_000, text: '검산 끝남' }]);
    for (const turn of ['2', '3']) expect({ ...await open(turn), turnId: first.turnId, place: 1 }).toEqual(first);
    expect((await open('4')).prev).toBe(`${s}-3`);
  });

  it('끝난 뒤에 온 알림은 앞 요청의 답을 바꾸지 않는다. 하위 에이전트의 끝과 압축은 끝이 아니다', async () => {
    mine('1', 0, '표를 채워 줘'); said('1', 3, '채웠습니다'); event(3, 'Stop'); notice('2', 9); said('2', 10, '확인했습니다'); event(10, 'Stop');
    mine('3', 60, '검산해 줘'); event(61, 'Stop', { agent_id: 'ag' }); event(62, 'SessionStart', { source: 'compact' }); notice('4', 63); said('4', 65, '맞습니다'); event(65, 'Stop');
    expect(brief(await open('1'))).toEqual(['done', '채웠습니다', 1]);
    expect(await open('2')).toMatchObject({ origin: 'auto', asks: [], notices: [], answer: '확인했습니다' });
    expect(brief(await open('3'))).toEqual(['done', '맞습니다', 1]);
  });

  it('그 앞에서 내가 멈춘 것이 대화 기록 파일에 있으면 잇지 않는다', async () => {
    transcript([0, '표를 채워 줘'], [4, MARK], [30, '알림']);
    mine('1', 0, '표를 채워 줘'); tool('1', 2); notice('2', 30); said('2', 31, '다른 일의 답'); event(31, 'Stop');
    expect(brief(await open('1'))).toEqual(['stopped', null, 1]);
  });

  it('창을 새로 켰으면 그 뒤의 알림은 다른 일이다', async () => {
    mine('1', 0, '표를 채워 줘'); tool('1', 2); event(20, 'SessionStart', { source: 'resume' }); notice('2', 30); said('2', 31, '다른 일의 답'); event(31, 'Stop');
    expect(brief(await open('1'))).toEqual(['done', null, 1]);
  });
});

describe('내가 또 보냄', () => {
  const again = (): void => { mine('2', 10, '합계도'); tool('2', 12); said('2', 15, '둘 다 했습니다'); event(15, 'Stop'); };

  it('그 말을 가로질러 돈 도구가 있으면 한 묶음이다. 내 말은 모두 제 시각에 서고 답은 하나다', async () => {
    mine('1', 0, '표를 채워 줘'); tool('1', 8, 5); again();
    const t = await open('1');
    expect(brief(t)).toEqual(['done', '둘 다 했습니다', 2]);
    expect(t.asks).toEqual([{ turnId: `${s}-1`, at: T, text: '표를 채워 줘' }, { turnId: `${s}-2`, at: T + 10_000, text: '합계도' }]);
    expect(t).toMatchObject({ index: 1, to: 2, ms: 15_000, next: null });
  });

  it('첫 호출에 도구 결과와 일하는 중이라는 안내가 함께 실렸으면 한 묶음이다', async () => {
    mine('1', 0, '표를 채워 줘'); tool('1', 8); again(); sent(11, [RESULT, WORKING]);
    expect(brief(await open('1'))).toEqual(['done', '둘 다 했습니다', 2]);
  });

  const UNSURE: Array<[string, () => void]> = [
    ['프록시를 켜지 않아 보낸 글이 없다', () => {}],
    ['도구 결과만 실렸다', () => sent(11, [RESULT, text('합계도')])],
    ['안내의 꼴이 모르는 꼴이다', () => sent(11, [RESULT, text('New user input arrived during the run:\n합계도')])],
    ['안내를 옮겨 적은 도구 결과다', () => sent(11, [{ ...RESULT, content: 'The user sent a new message while you were working:' }, text('합계도')])],
    ['가로지른 것이 호출뿐이다', () => { sent(8, [text('표를 채워 줘')], 5); sent(11, [RESULT, text('합계도')]); }],
    ['가로지른 도구가 끝나지 않았다', () => tool('1', 9, 5, { event_type: 'pre_tool' })],
    ['대화 기록 파일에도 멈춤이 없다', () => transcript([0, '표를 채워 줘'], [10, '합계도'])],
  ];
  it.each(UNSURE)('이어서 일했는지 모르면 잇지 않는다: %s', async (_name, more) => {
    mine('1', 0, '표를 채워 줘'); tool('1', 8); again(); more();
    expect(brief(await open('1'))).toEqual(['next', null, 1]);
    expect(brief(await open('2'))).toEqual(['done', '둘 다 했습니다', 1]);
  });

  it('잇달아 보내 그 사이에 호출이 없으면 뒤의 자리를 따라 잇지 않는다', async () => {
    mine('1', 0, '표를 채워'); mine('2', 2, '표를 채워 줘'); tool('2', 3, 5); mine('3', 6, '합계도'); said('3', 9, '했습니다'); event(9, 'Stop');
    expect(brief(await open('1'))).toEqual(['next', null, 1]);
    expect(brief(await open('2'))).toEqual(['done', '했습니다', 2]);
  });

  const STOPPED: Array<[string, () => void]> = [
    ['도구를 멈춘 것이 훅에 남았다', () => event(9, 'PostToolUseFailure', { payload: { tool_name: 'Bash', is_interrupt: true } })],
    ['멈춘 도구로 적혔다', () => tool('1', 9, 5, { tool_name: 'Agent', tool_interrupted: 1 })],
    ['글을 쓰다 멈춘 것이 보낸 글에 남았다', () => sent(11, [text(MARK), text('합계도')])],
    ['보낸 글이 없고 대화 기록 파일에만 남았다', () => transcript([0, '표를 채워 줘'], [9, MARK], [10, '합계도'])],
  ];
  it.each(STOPPED)('멈추고 보냈으면 앞의 말은 멈춘 요청이다: %s', async (_name, more) => {
    mine('1', 0, '표를 채워 줘'); tool('1', 6); said('1', 8, '먼저 표를 보겠'); again(); more();
    const t = await open('1');
    expect(brief(t)).toEqual(['stopped', null, 1]);
    expect(t.midway?.text).toBe('먼저 표를 보겠');
    expect(brief(await open('2'))).toEqual(['done', '둘 다 했습니다', 1]);
  });
});

it('일을 멈추면서 보낸 말은 차례를 먼저 연다. 그 안에 적힌 멈춤은 앞의 말이 멈춘 것이고, 가로지른 도구가 있어도 잇지 않는다', async () => {
  transcript([0, '표를 채워 줘'], [13, MARK], [13.1, '합계부터']);
  mine('1', 0, '표를 채워 줘'); tool('1', 8, 5); mine('2', 10, '합계부터'); tool('2', 11); said('2', 20, '합계입니다'); event(20, 'Stop');
  expect(brief(await open('1'))).toEqual(['stopped', null, 1]);
  expect(brief(await open('2'))).toEqual(['done', '합계입니다', 1]);
});

it('마지막 글이 응답 기록에 없어도 끝날 때 훅이 준 글이 답이다', async () => {
  mine('1', 0, '표를 채워 줘'); said('1', 2, '보겠습니다'); tool('1', 3); event(9, 'Stop', { payload: { last_assistant_message: '채웠습니다' } });
  expect(await open('1')).toMatchObject({ end: 'done', answer: '채웠습니다', midway: null });
  expect(getTalk(db, T + 20 * SECOND, s)!.answer).toBe('채웠습니다');
});

it('앞 차례의 끝남 표시가 새 글보다 조금 늦게 적혀도 앞 차례의 것이다', async () => {
  mine('1', 0, '표를 채워 줘'); said('1', 9.9, '채웠습니다'); mine('2', 10, '합계도'); event(10.2, 'Stop'); tool('2', 12); notice('3', 14); said('3', 16, '했습니다'); event(16, 'Stop');
  expect(brief(await open('1'))).toEqual(['done', '채웠습니다', 1]);
  expect(brief(await open('2'))).toEqual(['done', '했습니다', 1]);
});

it('마지막 요청이 답을 훅에만 남겼으면 대화의 마지막 답도 앞 요청의 것이 아니라 그 글이다', async () => {
  const last = (): string | null => getTalk(db, T + 50 * SECOND, s)!.answer;
  mine('1', 0, '표를 채워 줘'); said('1', 3, '채웠습니다'); event(3, 'Stop');
  mine('2', 10, '합계는?');
  expect(last()).toBe('채웠습니다'); // 아직 끝나지 않았다
  event(14, 'Stop', { payload: { last_assistant_message: '서른입니다' } });
  expect([last(), (await open('2')).answer]).toEqual(['서른입니다', '서른입니다']);
  mine('3', 20, '평균은?'); event(22, 'StopFailure', { payload: { error: 'overloaded' } });
  expect([last(), (await open('3')).answer]).toEqual([null, null]);
});

describe('알림이 글 없이 끝났을 때 대화의 마지막 답', () => {
  const last = (): string | null => getTalk(db, T + 50 * SECOND, s)!.answer;
  const asked = (): void => { mine('1', 0, '표를 채워 줘'); said('1', 3, '채웠습니다'); event(3, 'Stop'); };

  it('답이 온 뒤의 알림이면 앞의 답이다. 알림이 일을 했거나, 오류로 끝났거나, 잇달아 와도 같다', () => {
    asked();
    notice('2', 9); event(10, 'Stop');
    expect(last()).toBe('채웠습니다');
    notice('3', 12); tool('3', 13); event(15, 'Stop');
    expect(last()).toBe('채웠습니다');
    notice('4', 20); event(21, 'StopFailure', { payload: { error: 'overloaded' } });
    expect(last()).toBe('채웠습니다');
  });

  it('앞의 답이 훅에만 남았으면 그 글이고, 앞의 알림이 답했으면 그 답이다', () => {
    asked();
    mine('2', 10, '합계는?'); event(14, 'Stop', { payload: { last_assistant_message: '서른입니다' } });
    notice('3', 20); event(21, 'Stop');
    expect(last()).toBe('서른입니다');
    notice('4', 25); said('4', 26, '확인했습니다'); event(26, 'Stop');
    notice('5', 30); event(31, 'Stop');
    expect(last()).toBe('확인했습니다');
  });

  it('알림으로 일하는 중이면 전과 같다', () => {
    asked();
    notice('2', 9);
    expect(last()).toBe('채웠습니다');
    tool('2', 10);
    expect(last()).toBeNull();
  });

  it('내가 또 보낸 요청이 답 없이 끝났으면 그 뒤에 알림이 와도 앞 요청의 답을 보이지 않는다', () => {
    asked();
    mine('2', 10, '합계는?'); event(14, 'Stop');
    expect(last()).toBeNull();
    notice('3', 20); event(21, 'Stop');
    expect(last()).toBeNull();
  });

  it('내 요청을 하는 중에 온 알림이 답 없이 끝났으면 도중의 말도 앞 요청의 답도 아니다', () => {
    asked();
    mine('2', 10, '합계는?'); said('2', 11, '이제 합계를 보겠습니다'); notice('3', 13); event(15, 'Stop');
    expect(last()).toBeNull();
  });
});

it('알림이 깨운 일 사이에 내가 말했으면 걸린 시간은 내 말부터이고 쓴 양은 묶음의 것이다', async () => {
  notice('1', 0); said('1', 1, '보겠습니다'); tool('1', 3, 5); mine('2', 5, '합계도'); said('2', 20, '했습니다'); event(20, 'Stop');
  expect(await open('2')).toMatchObject({ answer: '했습니다', at: T, ms: 15 * SECOND, calls: 2 });
});

it('끝나기 전에는 답이 없고, 끝나면 같은 자리에 답이 선다', async () => {
  mine('1', 0, '표를 채워 줘'); tool('1', 8, 5); mine('2', 10, '합계도'); said('2', 14, '이제 합계를 보겠습니다');
  expect(await open('1')).toMatchObject({ end: null, answer: null, midway: { text: '이제 합계를 보겠습니다' }, next: null });
  tool('2', 15); said('2', 17, '했습니다'); event(17, 'Stop');
  expect(await open('1')).toMatchObject({ end: 'done', answer: '했습니다', midway: null });
});

it('오류로 끝났으면 답이 아니라 그 오류다', async () => {
  mine('1', 0, '표를 채워 줘'); tool('1', 2); said('1', 5, 'API Error: 529 Overloaded'); event(5, 'StopFailure', { payload: { error: 'overloaded', last_assistant_message: 'API Error: 529 Overloaded' } });
  expect(await open('1')).toMatchObject({ end: 'failed', error: 'API Error: 529 Overloaded', answer: null, midway: null });
});

it('끝남 표시를 모은 적이 없는 대화는 차례마다 보고, 마지막 말을 답으로 본다', async () => {
  db.run('DELETE FROM claude_events WHERE session_id = ?', [s]);
  mine('1', 0, '표를 채워 줘'); said('1', 3, '채웠습니다'); notice('2', 9); said('2', 10, '확인했습니다');
  expect(brief(await open('1'))).toEqual([null, '채웠습니다', 1]);
  expect(brief(await open('2'))).toEqual([null, '확인했습니다', 0]);
});

it('묶음의 쓴 양을 더하면 대화의 쓴 양이다', async () => {
  mine('1', 0, '표를 채워 줘'); said('1', 1, '보겠습니다'); tool('1', 8, 5); mine('2', 10, '합계도'); said('2', 15, '했습니다'); event(15, 'Stop');
  mine('3', 30, '고마워'); said('3', 31, '네'); event(31, 'Stop');
  const { cells } = await call<TalkShape>(`picture/talk?id=${s}`);
  const [joined, last] = [await open('1'), await open('3')];
  expect(joined.calls).toBe(2);
  expect(joined.weight + last.weight).toBeCloseTo(cells.reduce((sum, c) => sum + c.weight, 0));
});
