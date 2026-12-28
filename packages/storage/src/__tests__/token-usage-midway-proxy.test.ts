/**
 * 프록시를 도중에 켜거나 끈 세션의 합계 — 화면마다 같은 답이 나오는지 손으로 센 값과 견준다.
 *
 * 재현한 버그: 프록시 기록이 하나라도 있는 세션은 훅 기록을 모두 버려, 프록시를 켜기 전과 끈 뒤의 호출이 합계에서 빠졌다
 * (2026-12-28 백업, 30일에 26억 토큰). 토큰 값은 자릿수마다 다른 응답이라, 틀리면 무엇이 빠지거나 겹쳤는지 숫자에 보인다.
 */

import { afterEach, beforeEach, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createRequest } from '../queries/request/write';
import { createSession } from '../queries/session/write';
import { getAllSessions } from '../queries/session/read';
import { createProxyRequest } from '../queries/proxy';
import { getSessionDailyStats } from '../queries/stats/session-daily';
import { getSessionUsageWeights, getTokenUsageByModel, getTokenUsageHourly, getTokenUsageTotals, getTopUsageSessions } from '../queries/request/token-usage';

const MODEL = 'claude-opus-5-5';
const T0 = new Date(2026, 11, 20, 12).getTime(); // 로컬 낮 12시 — 모두 같은 날
const END = T0 + 60 * 60_000;
let db: Database;
let seq = 0;

/** 훅 행. msg 가 null 이면 응답 번호를 남기지 않던 옛 행이다. */
function hook(session: string, min: number, msg: string | null, input: number, output = 0, prompt = false): void {
  createRequest(db, {
    id: `r-${++seq}`, session_id: session, timestamp: T0 + min * 60_000, type: prompt ? 'prompt' : 'tool_call',
    event_type: prompt ? 'prompt' : 'tool', tool_name: prompt ? undefined : 'Bash', api_request_id: msg, model: MODEL,
    tokens_input: input, tokens_output: output, tokens_total: input + output,
    cache_read_tokens: 0, cache_creation_tokens: 0, duration_ms: 0, tokens_confidence: 'high',
  });
}
function proxy(session: string, min: number, msg: string, input: number, output = 0): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: T0 + min * 60_000, method: 'POST', path: '/v1/messages', status_code: 200, model: MODEL,
    tokens_input: input, tokens_output: output, cache_read_tokens: 0, cache_creation_tokens: 0, session_id: session, api_request_id: msg,
  });
}

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  for (const id of ['midway', 'hookonly', 'proxied']) createSession(db, { id, project_name: 'hub', started_at: T0 });
  // 프록시를 켜기 전: 한 응답이 병렬 도구 두 행에 적혔고, 번호 없는 옛 행에도 한 번 더 있다 → 1
  hook('midway', 1, 'msg_before', 1);
  hook('midway', 1, 'msg_before', 1);
  hook('midway', 1, null, 1);
  // 프록시를 거친 응답: 훅에도 같은 번호로, 또 번호 없이 있다 → 10
  proxy('midway', 10, 'msg_both', 10);
  hook('midway', 11, 'msg_both', 10);
  hook('midway', 11, null, 10);
  // 훅에는 출력이 중간 값으로 적혔다. 네 값은 달라도 번호가 같으니 한 응답이고 프록시 값을 쓴다 → 입력 100, 출력 500
  proxy('midway', 12, 'msg_partial', 100, 500);
  hook('midway', 14, 'msg_partial', 100, 30);
  // 프록시를 끈 뒤: 번호 없는 옛 병렬 행 둘 → 1000. 네 값이 msg_both 와 같아도 번호가 다르면 다른 응답이다 → 10
  hook('midway', 20, null, 1_000);
  hook('midway', 20, null, 1_000);
  hook('midway', 21, 'msg_after', 10);
  // 토큰이 모두 0 인 안내 글과, 직전 응답의 값을 되풀이하는 프롬프트 행은 응답이 아니다
  hook('midway', 22, 'msg_zero', 0);
  hook('midway', 23, null, 7_000_000, 0, true);
  hook('hookonly', 30, 'msg_h', 10_000);
  proxy('proxied', 31, 'msg_p', 100_000);
  hook('proxied', 32, 'msg_p', 100_000);
});
afterEach(() => db.close());

const MIDWAY = 1 + 10 + 100 + 500 + 1_000 + 10;
const ALL = MIDWAY + 10_000 + 100_000;

for (const [name, range] of [['기간 지정', [T0, END]], ['전체', []]] as const) {
  it(`${name}: 응답마다 한 번씩, 빠짐없이 센다`, () => {
    const t = getTokenUsageTotals(db, ...range);
    expect({ tokens: t.tokens_total, requests: t.requests, estimated: t.estimated_tokens }).toEqual({ tokens: ALL, requests: 7, estimated: 1 + 1_000 + 10 + 10_000 });
  });

  it(`${name}: 모델별·시간별·비싼 세션의 합이 전체 합과 같다`, () => {
    expect(getTokenUsageByModel(db, ...range).map((m) => [m.model, m.requests, m.tokens_total])).toEqual([[MODEL, 7, ALL]]);
    expect(getTokenUsageHourly(db, ...range).reduce((s, h) => s + h.tokens, 0)).toBe(ALL);
    expect(getTopUsageSessions(db, { fromTs: range[0], toTs: range[1] })).toEqual([
      { session_id: 'proxied', weight: 100_000, tokens: 100_000 },
      { session_id: 'hookonly', weight: 10_000, tokens: 10_000 },
      { session_id: 'midway', weight: MIDWAY + 4 * 500, tokens: MIDWAY },
    ]);
  });
}

it('세션 목록의 무게와 토큰도 같은 값이다', () => {
  expect(Object.fromEntries(getSessionUsageWeights(db, ['midway', 'hookonly', 'proxied']))).toEqual({ midway: MIDWAY + 4 * 500, hookonly: 10_000, proxied: 100_000 });
  const tokens = Object.fromEntries(getAllSessions(db, 10, undefined, undefined, END).map((s) => [s.id, s.total_tokens]));
  expect(tokens).toEqual({ midway: MIDWAY, hookonly: 10_000, proxied: 100_000 });
});

it('세션 일별 통계도 같은 값이다', () => {
  const rows = getSessionDailyStats(db, { from: T0, to: END });
  expect(Object.fromEntries(rows.map((r) => [r.session_id, r.tokens_total]))).toEqual({ midway: MIDWAY, hookonly: 10_000, proxied: 100_000 });
});

it('기간을 어디서 둘로 나눠도 두 합을 더하면 전체와 같다', () => {
  for (let min = 1; min < 33; min++) {
    const cut = T0 + min * 60_000;
    const parts = getTokenUsageTotals(db, T0, cut - 1).tokens_total + getTokenUsageTotals(db, cut, END).tokens_total;
    expect(`${min}분: ${parts}`).toBe(`${min}분: ${ALL}`);
  }
});
