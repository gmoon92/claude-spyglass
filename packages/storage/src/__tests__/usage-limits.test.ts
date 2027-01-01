/**
 * getUsageLimits — 구독 한도(5시간·7일 창) 마지막 관측을 화면용 값으로 바꾸는 규칙.
 *
 * 입력은 proxy_requests.rate_limit_json(프록시가 응답 헤더 anthropic-ratelimit-unified-* 를 접두 떼고 저장, 077).
 * 값 형식은 실제 응답 캡처(2026-12-10)로 확정: utilization 0~1 비율 문자열, reset epoch 초 문자열.
 *
 *  1) 관측이 없으면 state 'unknown'
 *  2) 마지막 관측이 '{}'(응답은 왔는데 한도 헤더 없음)면 state 'none' — 구독 아님(API 키 등)
 *  3) 비율 → 퍼센트, epoch 초 → ms, 창별 status, representative_claim, observed_at
 *  4) 리셋이 지난 창은 뺀다(묶이는 창의 리셋도 지났으면 status·claim 도 뺀다)
 *  5) 계정이 바뀌면 마지막 관측만 — 이전 계정 값과 섞지 않고, 조직 ID 는 응답에 넣지 않는다
 *  6) 077 마이그레이션 컬럼·부분 색인이 있다
 *  7) 창마다 window_state — ok(값 있음) · reset(리셋이 지나 다음 응답 때 새 값) · absent(헤더에 이 창이 없음 — 이 한도가 없는 계정).
 *     화면은 reset 이면 "다시 참", absent 면 줄을 뺀다(5.0.0 검증 #7 — 둘 다 null 이라 '정보 없음' 으로 같이 보였다)
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { createProxyRequest } from '../queries/proxy';
import { getLimitStates, getLimitWeek, getUsageLimits } from '../queries/usage-limits';

const NOW = Date.UTC(2026, 11, 10, 14, 0); // 2026-12-10 14:00Z
const SEC = (ms: number) => String(Math.floor(ms / 1000));
const H = 3_600_000;

const CAPTURED = {
  '5h-reset': SEC(NOW + 2 * H),
  '5h-status': 'allowed',
  '5h-utilization': '0.45',
  '7d-reset': SEC(NOW + 30 * H),
  '7d-status': 'allowed_warning',
  '7d-surpassed-threshold': '0.75',
  '7d-utilization': '0.99',
  'fallback-percentage': '0.5',
  'overage-disabled-reason': 'org_level_disabled',
  'overage-status': 'rejected',
  'representative-claim': 'seven_day',
  'reset': SEC(NOW + 30 * H),
  'status': 'allowed_warning',
};

let db: Database;
let seq = 0;

beforeEach(() => {
  db = new Database(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

function insert(ts: number, rateLimit: Record<string, string> | null, orgId = 'org-a', responseTimeMs?: number): void {
  createProxyRequest(db, {
    id: `p${++seq}`, timestamp: ts, method: 'POST', path: '/v1/messages', status_code: 200,
    anthropic_org_id: orgId, response_time_ms: responseTimeMs,
    rate_limit_json: rateLimit == null ? null : JSON.stringify(rateLimit),
  });
}

describe('getUsageLimits', () => {
  test('관측이 없으면 unknown', () => {
    insert(NOW - 1000, null); // 옛 행·count_tokens 등은 판단 근거가 아니다
    expect(getUsageLimits(db, NOW)).toEqual({
      state: 'unknown', observed_at: null, stale: false, status: null, representative_claim: null, five_hour: null, seven_day: null, window_state: null, refilled_at: null, five_hour_full_at: null,
    });
  });

  test("마지막 관측이 '{}' 면 none(한도 정보 없음)", () => {
    insert(NOW - 5000, CAPTURED);
    insert(NOW - 1000, {});
    const r = getUsageLimits(db, NOW);
    expect(r.state).toBe('none');
    expect(r.observed_at).toBe(NOW - 1000);
    expect(r.five_hour).toBeNull();
    expect(r.seven_day).toBeNull();
    expect(r.window_state).toBeNull();
  });

  test('캡처 값을 퍼센트·ms 로 바꾼다', () => {
    insert(NOW - 1000, CAPTURED);
    expect(getUsageLimits(db, NOW)).toEqual({
      state: 'ok',
      observed_at: NOW - 1000,
      stale: false,
      status: 'allowed_warning',
      representative_claim: 'seven_day',
      five_hour: { used_percentage: 45, resets_at: Number(CAPTURED['5h-reset']) * 1000, status: 'allowed' },
      seven_day: { used_percentage: 99, resets_at: Number(CAPTURED['7d-reset']) * 1000, status: 'allowed_warning' },
      window_state: { five_hour: 'ok', seven_day: 'ok' },
      refilled_at: { five_hour: null, seven_day: null },
      five_hour_full_at: null,
    });
  });

  test('리셋이 지난 창은 뺀다', () => {
    insert(NOW - 3 * H, { ...CAPTURED, '5h-reset': SEC(NOW - H) });
    const r = getUsageLimits(db, NOW);
    expect(r.five_hour).toBeNull();
    expect(r.seven_day?.used_percentage).toBe(99);
    expect(r.representative_claim).toBe('seven_day');
    expect(r.window_state).toEqual({ five_hour: 'reset', seven_day: 'ok' });
    // 지난 리셋 시각을 같이 준다 — 화면 "{시각}에 다시 찼습니다"(날짜 계산 없음)
    expect(r.refilled_at).toEqual({ five_hour: Number(SEC(NOW - H)) * 1000, seven_day: null });
  });

  test('헤더에 없는 창은 absent — 리셋 지남(reset)과 구분한다', () => {
    const { '5h-utilization': _u, '5h-reset': _r, '5h-status': _s, ...onlyWeek } = CAPTURED;
    insert(NOW - 1000, onlyWeek);
    const r = getUsageLimits(db, NOW);
    expect(r.five_hour).toBeNull();
    expect(r.window_state).toEqual({ five_hour: 'absent', seven_day: 'ok' });
  });

  test('묶이는 창의 리셋도 지났으면 status·claim 도 뺀다', () => {
    insert(NOW - 40 * H, { ...CAPTURED, '5h-reset': SEC(NOW - 38 * H), '7d-reset': SEC(NOW - H), reset: SEC(NOW - H) });
    const r = getUsageLimits(db, NOW);
    expect(r.state).toBe('ok');
    expect(r.five_hour).toBeNull();
    expect(r.seven_day).toBeNull();
    expect(r.status).toBeNull();
    expect(r.representative_claim).toBeNull();
    expect(r.window_state).toEqual({ five_hour: 'reset', seven_day: 'reset' });
  });

  test('숫자가 아닌 값의 창은 뺀다', () => {
    insert(NOW - 1000, { ...CAPTURED, '5h-utilization': 'n/a' });
    const r = getUsageLimits(db, NOW);
    expect(r.five_hour).toBeNull();
    expect(r.window_state?.five_hour).toBe('absent'); // 읽을 수 없는 값은 보일 값이 없다 — 줄을 뺀다
  });

  test('계정이 바뀌면 마지막 관측만 쓰고 조직 ID 는 넣지 않는다', () => {
    insert(NOW - 10_000, CAPTURED, 'org-old');
    const { '7d-utilization': _u, '7d-reset': _r, '7d-status': _s, ...onlyFiveHour } = CAPTURED;
    insert(NOW - 1000, { ...onlyFiveHour, '5h-utilization': '0.1', 'representative-claim': 'five_hour' }, 'org-new');
    const r = getUsageLimits(db, NOW);
    expect(r.five_hour?.used_percentage).toBe(10);
    expect(r.seven_day).toBeNull(); // 이전 계정의 99% 를 섞지 않는다
    expect(r.representative_claim).toBe('five_hour');
    expect(JSON.stringify(r)).not.toContain('org-');
  });

  test('077 컬럼과 부분 색인이 있고 최신 조회가 색인을 쓴다', () => {
    const cols = db.query("SELECT name FROM pragma_table_info('proxy_requests')").all().map((c) => (c as { name: string }).name);
    expect(cols).toContain('rate_limit_json');
    const plan = db.query(
      'EXPLAIN QUERY PLAN SELECT timestamp, rate_limit_json FROM proxy_requests WHERE rate_limit_json IS NOT NULL ORDER BY timestamp DESC LIMIT 1',
    ).all().map((p) => (p as { detail: string }).detail).join(' ');
    expect(plan).toContain('idx_proxy_requests_rate_limit');
  });

  // ADR-003 2(M4): "최신" 은 응답이 끝난 시각(timestamp + response_time_ms) — 헤더는 응답과 함께 오므로.
  //   요청 시작 시각으로 고르면 늦게 끝난 긴 스트림의 더 새 헤더가 짧은 요청에 밀렸다.
  test('늦게 끝난 긴 스트림의 헤더가 최신이고 observed_at 은 끝난 시각', () => {
    insert(NOW - 60_000, { ...CAPTURED, '5h-utilization': '0.9' }, 'org-a', 50_000); // 끝: NOW-10s
    insert(NOW - 30_000, { ...CAPTURED, '5h-utilization': '0.4' }, 'org-a', 1_000);  // 끝: NOW-29s
    const r = getUsageLimits(db, NOW);
    expect(r.five_hour?.used_percentage).toBe(90);
    expect(r.observed_at).toBe(NOW - 10_000);
  });

  // 프록시를 거치는 세션이 없으면 새 값이 오지 않는다 — 8시간 전 38% 를 지금 값으로 읽은 적이 있다(2026-12-28).
  test('마지막 관측이 15분을 넘으면 값은 그대로 주되 stale 로 알린다', () => {
    insert(NOW - 15 * 60_000, CAPTURED);
    expect(getUsageLimits(db, NOW).stale).toBe(false);
    const later = getUsageLimits(db, NOW + 1);
    expect(later.stale).toBe(true);
    expect(later.seven_day?.used_percentage).toBe(99);
  });

  test('stale 은 응답이 끝난 시각으로 잰다', () => {
    insert(NOW - 20 * 60_000, CAPTURED, 'org-a', 10 * 60_000);
    expect(getUsageLimits(db, NOW).stale).toBe(false);
  });

  test('응답 시간이 없는 행은 시작 시각을 끝난 시각으로 본다', () => {
    insert(NOW - 5_000, {}, 'org-a');
    expect(getUsageLimits(db, NOW)).toMatchObject({ state: 'none', observed_at: NOW - 5_000 });
  });
});

describe('이 속도면 5시간 창을 다 쓰는 시각', () => {
  const MIN = 60_000;
  const used = (ratio: string, over: Record<string, string> = {}) => ({ ...CAPTURED, '5h-utilization': ratio, ...over });
  const fullAt = () => getUsageLimits(db, NOW).five_hour_full_at;

  test('20분에 20%p 올랐고 60% 면 40분 뒤다', () => {
    insert(NOW - 20 * MIN, used('0.40'));
    insert(NOW, used('0.60'));
    expect(fullAt()).toBe(NOW + 40 * MIN);
  });

  test('동시에 돈 요청이 작은 값을 늦게 가져와도 큰 값이 지금 값이다', () => {
    insert(NOW - 20 * MIN, used('0.40'));
    insert(NOW - 1 * MIN, used('0.60'));
    insert(NOW, used('0.58'));
    expect(fullAt()).toBe(NOW + 40 * MIN);
  });

  test('자료가 10분치보다 적으면 말하지 않는다', () => {
    insert(NOW - 9 * MIN, used('0.40'));
    insert(NOW, used('0.60'));
    expect(fullAt()).toBeNull();
  });

  test('다시 차는 시각이 먼저면 말하지 않는다', () => {
    insert(NOW - 20 * MIN, used('0.40'));
    insert(NOW, used('0.42'));
    expect(fullAt()).toBeNull();
  });

  test('마지막 관측이 15분을 넘으면 말하지 않는다', () => {
    insert(NOW - 28 * MIN, used('0.40'));
    insert(NOW - 16 * MIN, used('0.60'));
    expect(fullAt()).toBeNull();
  });

  test('다시 찬 창과 앞 창을 이어 재지 않는다', () => {
    insert(NOW - 20 * MIN, used('0.10', { '5h-reset': SEC(NOW - 5 * MIN) }));
    insert(NOW, used('0.60'));
    expect(fullAt()).toBeNull();
  });

  test('다른 계정의 값과 섞지 않는다', () => {
    insert(NOW - 20 * MIN, used('0.10'), 'org-b');
    insert(NOW, used('0.60'), 'org-a');
    expect(fullAt()).toBeNull();
  });
});

describe('getLimitStates', () => {
  test('계정마다 마지막 상태를 따로 준다', () => {
    insert(NOW - 3000, CAPTURED, 'org-a');
    insert(NOW - 2000, { ...CAPTURED, '7d-status': 'allowed', '7d-utilization': '0.10' }, 'org-b');
    insert(NOW - 1000, CAPTURED, 'org-a');
    expect(getLimitStates(db, NOW).filter((s) => s.window === 'seven_day').map((s) => [s.account, s.status, s.used_percentage])).toEqual([
      ['org-a', 'allowed_warning', 99], ['org-b', 'allowed', 10],
    ]);
  });
});

describe('getLimitWeek', () => {
  const RESET = NOW + 30 * H;
  const SINCE = RESET - 7 * 24 * H;
  const week = (used: string, reset = RESET) => ({ '7d-reset': SEC(reset), '7d-utilization': used });

  test('시간마다 가장 찬 값을 주고, 늦게 온 낮은 값으로 내려가지 않는다', () => {
    insert(SINCE + H, week('0.02'));
    insert(SINCE + H + 60_000, week('0.05'));
    insert(SINCE + 5 * H, week('0.04'));
    insert(NOW - 60_000, week('0.375'));
    expect(getLimitWeek(db, NOW)).toEqual({
      since: SINCE, resets_at: RESET,
      points: [{ at: SINCE + H + 60_000, used: 5 }, { at: SINCE + 5 * H, used: 5 }, { at: NOW - 60_000, used: 37.5 }],
      last: null,
    });
  });

  test('앞 창, 다른 계정, 읽을 수 없는 값과 잇지 않는다', () => {
    insert(SINCE - H, week('0.9', SINCE));
    insert(SINCE + H, week('0.9', RESET - 24 * H));
    insert(SINCE + 2 * H, week('0.8'), 'org-b');
    insert(SINCE + 3 * H, {});
    insert(NOW - 60_000, week('0.1'));
    db.run("UPDATE proxy_requests SET rate_limit_json = '깨진 글' WHERE rate_limit_json = '{}'");
    expect(getLimitWeek(db, NOW).points).toEqual([{ at: NOW - 60_000, used: 10 }]);
  });

  test('본 적이 없으면 비어 있고, 다시 0 이 된 뒤 새 답이 없으면 시작한 때만 준다', () => {
    expect(getLimitWeek(db, NOW)).toEqual({ since: null, resets_at: null, points: [], last: null });
    insert(NOW - 3 * H, week('0.7', NOW - H));
    expect(getLimitWeek(db, NOW)).toEqual({ since: NOW - H, resets_at: null, points: [], last: { since: NOW - H - 7 * 24 * H, points: [{ at: NOW - 3 * H, used: 70 }] } });
  });

  test('같은 계정의 바로 앞 창을 따로 준다', () => {
    insert(SINCE - 50 * H, week('0.3', SINCE));
    insert(SINCE - 3 * H, week('0.74', SINCE));
    insert(SINCE - 2 * H, week('0.99', SINCE), 'org-b');
    insert(SINCE - 1000, week('0', RESET)); // 창이 바뀌는 사이에 보냈다
    insert(NOW - 60_000, week('0.1'));
    expect(getLimitWeek(db, NOW).last).toEqual({ since: SINCE - 7 * 24 * H, points: [{ at: SINCE - 50 * H, used: 30 }, { at: SINCE - 3 * H, used: 74 }] });
  });

  test('앞의 것이 다른 계정이거나 한 주 넘게 떨어졌으면 없다', () => {
    insert(SINCE - 3 * H, week('0.7', SINCE), 'org-b');
    insert(SINCE - 8 * 24 * H, week('0.7', SINCE - 7 * 24 * H - H));
    insert(NOW - 60_000, week('0.1'));
    expect(getLimitWeek(db, NOW).last).toBeNull();
  });

  test('한 시간에 기록이 많아도 마지막에 온 것들에서 가장 찬 값을 찾는다', () => {
    for (let i = 0; i < 40; i++) insert(SINCE + H + i * 1000, week(String((i + 1) / 100)));
    insert(SINCE + H + 41_000, week('0.02'));
    insert(NOW - 60_000, week('0.5'));
    expect(getLimitWeek(db, NOW).points[0]).toEqual({ at: SINCE + H + 41_000, used: 40 });
  });
});
