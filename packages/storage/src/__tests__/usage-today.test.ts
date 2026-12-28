/**
 * 오늘 사용량(비용 무게)과 평소 대비 — getUsageToday (4.17 F05, ADR-002 결정 1·3).
 *
 * 결정:
 *  - 사용량 = 입력 1 + 출력 5 + 캐시 쓰기 1.25 + 캐시 읽기 0.1(공개 단가 비율, 5분 캐시 가정).
 *  - 평소 = 지난 14일 중 쓴 날(그날 사용량 > 0)의 "같은 시각까지 누적" 중앙값.
 *    예전 홈 평균은 하루 전체 평균이라 아침에 열면 늘 "평소보다 적음" 이었다.
 *  - 쓴 날이 7일 미만이면 비교하지 않는다(ratio·typical null) — 화면은 오늘 값만.
 *  - 토큰 목록은 token-usage 단일 출처(프록시 실측 + 훅 추정)를 그대로 쓴다.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createSession } from '../queries/session/write';
import { createProxyRequest } from '../queries/proxy';
import { getTopUsageSessions, getUsageToday } from '../queries/request/token-usage';
import { drainRecountQueue } from '../queries/usage/recount-queue';
import { USAGE_RECOUNT } from '../queries/usage/api-calls';
import { resolveProjectScope } from '../queries/project-scope';
import { deleteOldData } from '../queries/session/retention';
import { usageWeight } from '../domain/usage-weight';

let db: Database;
let seq = 0;

/** 로컬 시각(서버가 도는 Mac 의 시간대)으로 날짜를 만든다 — 하루 경계가 로컬 자정이다. */
const at = (dayOffset: number, hour: number, min = 0): number => {
  const d = new Date(2026, 11, 20, 0, 0, 0, 0);
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, min, 0, 0);
  return d.getTime();
};
const NOW = at(0, 10); // 오늘 10:00

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
  seq = 0;
  createSession(db, { id: 's', project_name: 'hub', started_at: 1 });
  createSession(db, { id: 's2', project_name: 'hub', started_at: 1 });
  createSession(db, { id: 's3', project_name: 'hub', started_at: 1 });
  createSession(db, { id: 's4', project_name: 'toy', started_at: 1 });
});
afterEach(() => db.close());

/** 출력 20토큰 = 사용량 100. */
function call(ts: number, u: { i?: number; o?: number; cc?: number; cr?: number } = { o: 20 }, session: string | null = 's'): void {
  createProxyRequest(db, {
    id: `p-${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages', status_code: 200,
    model: 'claude-opus-5-5', tokens_input: u.i ?? 0, tokens_output: u.o ?? 0, cache_read_tokens: u.cr ?? 0,
    cache_creation_tokens: u.cc ?? 0, session_id: session, api_request_id: `msg_${seq}`,
  });
}

describe('usageWeight', () => {
  it('입력 1 · 출력 5 · 캐시 쓰기 1.25 · 캐시 읽기 0.1', () => {
    expect(usageWeight({ input: 1000, output: 100, cacheCreation: 400, cacheRead: 10000 })).toBe(3000);
    expect(usageWeight({ input: 0, output: 0, cacheCreation: 0, cacheRead: 0 })).toBe(0);
  });
});

describe('getUsageToday', () => {
  it('오늘 같은 시각까지 누적을 지난 쓴 날들의 같은 시각까지 누적 중앙값과 비교한다', () => {
    for (let d = -8; d <= -1; d++) call(at(d, 9)); // 지난 8일, 매일 09:00 에 100
    call(at(0, 8)); call(at(0, 9, 30), { o: 6 }); // 오늘 100 + 30
    const r = getUsageToday(db, NOW);
    expect(r).toMatchObject({
      weight: 130, tokens: 26, typical_weight: 100, ratio: 1.3, days_of_history: 8,
      as_of: NOW, day_start: at(0, 0),
    });
  });

  it('지금 시각 뒤에 쓴 양은 평소에 넣지 않는다(그날은 쓴 날로는 센다)', () => {
    for (let d = -7; d <= -1; d++) { call(at(d, 9)); call(at(d, 15), { o: 200 }); } // 15:00 은 지금(10:00) 뒤
    call(at(0, 9));
    const r = getUsageToday(db, NOW);
    expect(r.typical_weight).toBe(100);
    expect(r.ratio).toBe(1);
    expect(r.days_of_history).toBe(7);
  });

  it('쓴 날이 7일 미만이면 비교하지 않는다 — 0 이나 1 로 바꾸지 않고 null', () => {
    for (let d = -6; d <= -1; d++) call(at(d, 9));
    call(at(0, 9));
    const r = getUsageToday(db, NOW);
    expect(r.weight).toBe(100);
    expect(r.days_of_history).toBe(6);
    expect(r.typical_weight).toBeNull();
    expect(r.ratio).toBeNull();
  });

  it('평소는 14일 전 자정부터 — 15일 전 날은 넣지 않는다', () => {
    call(at(-15, 9)); call(at(-15, 23, 59));
    for (let d = -14; d <= -9; d++) call(at(d, 9));
    call(at(0, 9));
    expect(getUsageToday(db, NOW).days_of_history).toBe(6);
  });

  it('지난 날들이 이 시각까지는 늘 0 이었으면(늦게 쓰는 사람) ratio 는 null — 나눌 수 없다', () => {
    for (let d = -7; d <= -1; d++) call(at(d, 20));
    call(at(0, 9));
    const r = getUsageToday(db, NOW);
    expect(r.typical_weight).toBe(0);
    expect(r.ratio).toBeNull();
  });

  it('오늘 아직 안 썼으면 weight 0 · ratio 0', () => {
    for (let d = -7; d <= -1; d++) call(at(d, 9));
    const r = getUsageToday(db, NOW);
    expect(r.weight).toBe(0);
    expect(r.ratio).toBe(0);
  });

  it('짝수 개면 가운데 둘의 평균, ratio 는 소수 둘째 자리', () => {
    const per = [20, 20, 20, 40, 40, 60, 60, 60]; // 사용량 100·100·100·200·200·300·300·300 → 중앙값 200
    per.forEach((o, i) => call(at(-8 + i, 9), { o }));
    call(at(0, 9), { o: 50 }); // 250
    const r = getUsageToday(db, NOW);
    expect(r.typical_weight).toBe(200);
    expect(r.ratio).toBe(1.25);
  });

  it('최근 14일 일별(오늘 포함) — 사용량·토큰·세션 수, 쓰지 않은 날도 0 으로 칸이 있다(홈 14일 막대)', () => {
    call(at(-13, 9)); call(at(-13, 10), { o: 20 }, 's2');
    call(at(-1, 9));
    call(at(0, 9), { o: 6 });
    const { days } = getUsageToday(db, NOW);
    expect(days).toHaveLength(14);
    expect(days[0]).toEqual({ day_start: at(-13, 0), weight: 200, tokens: 40, sessions: 2 });
    expect(days[5]).toEqual({ day_start: at(-8, 0), weight: 0, tokens: 0, sessions: 0 });
    expect(days[12]).toEqual({ day_start: at(-1, 0), weight: 100, tokens: 20, sessions: 1 });
    expect(days[13]).toEqual({ day_start: at(0, 0), weight: 30, tokens: 6, sessions: 1 });
  });

  it('오늘 비싼 세션 3개 — 사용량 큰 순, 세션을 모르는 호출은 뺀다(홈 비싼 세션)', () => {
    call(at(0, 8), { o: 10 }, 's');   // 50
    call(at(0, 8), { o: 40 }, 's2');  // 200
    call(at(0, 9), { o: 20 }, 's3');  // 100
    call(at(0, 9), { o: 2 }, 's4');   // 10
    call(at(0, 9), { o: 999 }, null); // 세션 모름
    call(at(-1, 9), { o: 999 }, 's4'); // 어제
    expect(getUsageToday(db, NOW).top_sessions).toEqual([
      { session_id: 's2', weight: 200, tokens: 40 },
      { session_id: 's3', weight: 100, tokens: 20 },
      { session_id: 's', weight: 50, tokens: 10 },
    ]);
  });

  it('오늘 기록은 부를 때마다 바로 반영하고, 지난 날은 같은 날 1시간 동안 메모를 쓴다(메뉴 막대 60초 폴링)', () => {
    for (let d = -7; d <= -1; d++) call(at(d, 9));
    expect(getUsageToday(db, NOW).weight).toBe(0);
    call(at(0, 9));
    call(at(-3, 9), { o: 980 }); // 늦게 들어온 지난 날 기록 — 메모가 있는 동안은 평소에 안 들어간다
    const r = getUsageToday(db, NOW + 60_000);
    expect(r.weight).toBe(100);
    expect(r.typical_weight).toBe(100);
    expect(getUsageToday(db, NOW + 61 * 60_000).typical_weight).toBe(100); // 1시간 지나면 다시 만든다 — 중앙값은 그대로
    expect(getUsageToday(db, NOW + 61 * 60_000).days[10].weight).toBe(5000);
  });

  it('프로젝트로 좁히면 그 프로젝트 세션의 호출만 센다 — 오늘·평소·일별·비싼 세션 모두(홈 프로젝트 필터)', () => {
    for (let d = -7; d <= -1; d++) { call(at(d, 9)); call(at(d, 9), { o: 40 }, 's4'); }
    call(at(0, 9)); call(at(0, 9), { o: 60 }, 's4');
    const hub = getUsageToday(db, NOW, resolveProjectScope(db, 'hub'));
    const toy = getUsageToday(db, NOW, resolveProjectScope(db, 'toy'));
    expect([hub.weight, hub.typical_weight, hub.ratio]).toEqual([100, 100, 1]);
    expect([toy.weight, toy.typical_weight, toy.ratio]).toEqual([300, 200, 1.5]);
    expect(toy.top_sessions.map((x) => x.session_id)).toEqual(['s4']);
    expect(hub.days[12].weight).toBe(100);
    expect(getUsageToday(db, NOW).weight).toBe(400); // 범위 없음 = 전체(메모도 따로)
  });

  it('원본을 정리해도 14일 막대와 평소가 그대로다 — 마지막 한 시간만 지난 분만큼 나눈 어림', () => {
    createSession(db, { id: 'gone', project_name: 'toy', started_at: 1 });
    for (let d = -13; d <= -1; d++) { call(at(d, 9)); call(at(d, 10, 10), { o: 40 }); call(at(d, 20), { o: 60 }, 's2'); }
    for (let d = -13; d <= -8; d++) call(at(d, 9), { o: 80 }, 'gone'); // 정리되면 세션 행까지 지워진다
    call(at(0, 9));
    drainRecountQueue(db, [USAGE_RECOUNT]);
    const now = at(0, 10, 30); // 정리된 날의 10시대 200 은 절반(100)으로 어림한다
    const read = () => ({ all: getUsageToday(db, now), toy: getUsageToday(db, now, resolveProjectScope(db, 'toy')) });
    const top = () => getTopUsageSessions(db, { fromTs: at(-13, 0), toTs: now }, 9, resolveProjectScope(db, 'toy')).map((x) => [x.session_id, x.weight]);
    const [before, topBefore] = [read(), top()];
    expect(before.all.typical_weight).toBe(300);
    expect(topBefore).toEqual([['gone', 2400]]);

    deleteOldData(db, at(-6, 0));
    drainRecountQueue(db, [USAGE_RECOUNT]);

    expect(db.query("SELECT 1 FROM sessions WHERE id = 'gone'").get()).toBeNull();
    const after = read();
    expect(after.all.days).toEqual(before.all.days);
    expect(after.toy.days).toEqual(before.toy.days);
    expect([after.all.days_of_history, after.toy.days_of_history]).toEqual([before.all.days_of_history, before.toy.days_of_history]);
    expect(top()).toEqual(topBefore);
    // 정리된 날 -13~-8 은 100 + 400 + 100, -7 은 100 + 100, 남은 여섯 날은 100 + 200.
    expect(after.all.typical_weight).toBe(300);
    expect(getUsageToday(db, at(0, 11)).typical_weight).toBe(300); // 정각에는 어림이 없다
  });
});
