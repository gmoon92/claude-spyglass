/**
 * tray-data.test.js — 메뉴 막대 ②③④ 가 쓰는 서버 응답 읽기(기획 menubar-plan.md, ADR-417 ADR-002·CON-005).
 *
 * 단정 — 계산은 서버 몫, 앱은 받은 값을 고르기만 한다:
 *   - ② 한도(GET /api/usage/limits): state ok 일 때만. 창 값이 없거나(리셋 지남·구독 아님) 앱 캐시 중에 리셋 시각이 지나면 뺀다.
 *     경고 판정은 헤더 status(allowed_warning·rejected) 그대로 — 우리 문턱 상수 없음. 둘 다 났으면 막힘(rejected) 쪽,
 *     같은 단계면 지금 묶이는 창(representative_claim) 쪽 값을 보인다.
 *   - ③ 오늘(GET /api/usage/today ratio): 서버가 준 평소 대비만 쓴다. 없으면(기록 부족·옛 서버) /api/status 오늘 세션 수.
 *   - ④ 손볼 세션: 지금 활성 세션 가운데 컨텍스트 stage critical(서버 판정, 85% 이상) 또는 같은 도구 연속 실패.
 *     연속 실패가 먼저, 그다음 컨텍스트 높은 순. 이름은 프로젝트 이름.
 */

import { describe, expect, it } from 'bun:test';
import { readLimits, pickQuota, readToday, pickAttention } from '../main/tray-data.js';

const NOW = 1_800_000_000_000;
const HOUR = 3_600_000;

function limits(over = {}) {
  return {
    state: 'ok', observed_at: NOW - 60_000, status: 'allowed', representative_claim: 'five_hour',
    five_hour: { used_percentage: 62, resets_at: NOW + 2 * HOUR, status: 'allowed' },
    seven_day: { used_percentage: 41, resets_at: NOW + 72 * HOUR, status: 'allowed' },
    ...over,
  };
}

describe('readLimits — 신선한 창만', () => {
  it('state ok — 5시간·주간 창', () => {
    expect(readLimits(limits(), NOW)).toEqual({
      claim: 'five', five: { pct: 62, resetsAt: NOW + 2 * HOUR, status: 'allowed' }, week: { pct: 41, resetsAt: NOW + 72 * HOUR, status: 'allowed' },
      refilled: { five: false, week: false }, refilledAt: { five: null, week: null }, staleAt: null,
    });
  });
  it('서버가 오래된 관측(stale)이라 하면 그 관측 시각을 함께 준다 — 옛 서버(stale 없음)는 null', () => {
    expect(readLimits(limits({ observed_at: NOW - 8 * HOUR, stale: true }), NOW).staleAt).toBe(NOW - 8 * HOUR);
    expect(readLimits(limits({ observed_at: NOW - 8 * HOUR }), NOW).staleAt).toBeNull();
  });
  it('구독 아님(none)·관측 없음(unknown)·응답 없음은 null — ② 와 옆 글자를 숨긴다', () => {
    expect(readLimits(limits({ state: 'none', five_hour: null, seven_day: null }), NOW)).toBeNull();
    expect(readLimits(limits({ state: 'unknown' }), NOW)).toBeNull();
    expect(readLimits(null, NOW)).toBeNull();
    expect(readLimits({ state: 'ok', five_hour: null, seven_day: null }, NOW)).toBeNull();
  });
  it('앱이 들고 있는 동안 리셋 시각이 지난 창은 뺀다(오래된 값 노출 0)', () => {
    const r = readLimits(limits(), NOW + 3 * HOUR);
    expect(r.five).toBeNull();
    expect(r.refilled.five).toBe(true); // 지난 값 대신 "다시 참"
    expect(r.refilledAt.five).toBe(NOW + 2 * HOUR); // 들고 있던 리셋 시각
    expect(r.week.pct).toBe(41);
    // 하나 남은 창도 리셋 시각을 지나면 줄을 지우지 않고 "다시 참"(C6 대조 Q1 — 웹 상단 칸과 같은 판정)
    const only = readLimits(limits({ seven_day: null }), NOW + 3 * HOUR);
    expect(only.five).toBeNull();
    expect(only.refilled).toEqual({ five: true, week: false });
  });
  it('C6 Q1 두 창이 다 리셋 지나도 묶음을 남긴다 — 둘 다 "다시 참"', () => {
    const r = readLimits(limits({ five_hour: null, seven_day: null, window_state: { five_hour: 'reset', seven_day: 'reset' } }), NOW);
    expect(r).not.toBeNull();
    expect(r.refilled).toEqual({ five: true, week: true });
    expect(readLimits(limits({ five_hour: null, seven_day: null, window_state: { five_hour: 'absent', seven_day: 'absent' } }), NOW)).toBeNull();
  });
  it('#7 서버 window_state — reset 이면 다시 참, absent(이 한도 없음)면 줄 없음', () => {
    expect(readLimits(limits({ five_hour: null, window_state: { five_hour: 'reset', seven_day: 'ok' } }), NOW).refilled).toEqual({ five: true, week: false });
    expect(readLimits(limits({ five_hour: null, window_state: { five_hour: 'reset', seven_day: 'ok' }, refilled_at: { five_hour: NOW - HOUR, seven_day: null } }), NOW).refilledAt).toEqual({ five: NOW - HOUR, week: null });
    expect(readLimits(limits({ five_hour: null, window_state: { five_hour: 'absent', seven_day: 'ok' } }), NOW).refilled).toEqual({ five: false, week: false });
  });
});

describe('pickQuota — 헤더 status 가 난 쪽 한도', () => {
  const read = (over) => readLimits(limits(over), NOW);
  it('모두 allowed 면 없음(사용률이 높아도 — 우리 문턱 없음)', () => {
    expect(pickQuota(read({ seven_day: { used_percentage: 99, resets_at: NOW + HOUR, status: 'allowed' } }))).toBeNull();
    expect(pickQuota(null)).toBeNull();
  });
  it('주간만 경고 — 주간 값', () => {
    const q = pickQuota(read({ seven_day: { used_percentage: 99, resets_at: NOW + HOUR, status: 'allowed_warning' } }));
    expect(q).toEqual({ window: 'week', status: 'allowed_warning', pct: 99, resetsAt: NOW + HOUR });
  });
  it('오래된 관측이면 하한이라고 알린다', () => {
    const warned = { seven_day: { used_percentage: 99, resets_at: NOW + HOUR, status: 'allowed_warning' } };
    expect(pickQuota(read({ ...warned, observed_at: NOW - HOUR, stale: true })).atLeast).toBe(true);
  });
  it('경고와 막힘이 겹치면 막힘 쪽', () => {
    const q = pickQuota(read({
      five_hour: { used_percentage: 100, resets_at: NOW + HOUR, status: 'rejected' },
      seven_day: { used_percentage: 90, resets_at: NOW + 9 * HOUR, status: 'allowed_warning' },
    }));
    expect(q).toMatchObject({ window: 'five', status: 'rejected' });
  });
  it('둘 다 경고면 지금 묶이는 창(representative_claim)', () => {
    const both = { five_hour: { used_percentage: 82, resets_at: NOW + HOUR, status: 'allowed_warning' }, seven_day: { used_percentage: 91, resets_at: NOW + 9 * HOUR, status: 'allowed_warning' } };
    expect(pickQuota(read({ ...both, representative_claim: 'seven_day' })).window).toBe('week');
    expect(pickQuota(read({ ...both, representative_claim: 'five_hour' })).window).toBe('five');
  });
});

describe('readToday — 평소 대비는 서버 값만', () => {
  it('ratio 가 있으면 그것', () => {
    expect(readToday({ ratio: 1.3, days_of_history: 20 }, { sessions: 7 })).toEqual({ ratio: 1.3, sessions: 7, quiet: false });
  });
  it('ratio 없음(기록 부족)·옛 서버(응답 없음)면 세션 수만', () => {
    expect(readToday({ ratio: null }, { sessions: 7 })).toEqual({ ratio: null, sessions: 7, quiet: false });
    expect(readToday(null, { sessions: 2 })).toEqual({ ratio: null, sessions: 2, quiet: false });
    expect(readToday(null, null)).toEqual({ ratio: null, sessions: 0, quiet: false });
  });
});

describe('pickAttention — 손볼 세션', () => {
  const active = [
    { id: 's1', project_name: '릴리스 검증' },
    { id: 's2', project_name: '계측 도구' },
    { id: 's3', project_name: '웹 클라이언트' },
    { id: 's4', project_name: '조용한 세션' },
  ];
  const context = {
    s1: { latest_pct: 0.87, stage: 'critical', awaiting_post_compact: false },
    s3: { latest_pct: 0.852, stage: 'critical', awaiting_post_compact: false },
    s4: { latest_pct: 0.72, stage: 'warn', awaiting_post_compact: false },
  };
  const friction = { repeated_failures: [{ session_id: 's2', tool_name: 'Bash', streak: 4 }, { session_id: 'gone', tool_name: 'Edit', streak: 9 }] };

  it('연속 실패 먼저, 그다음 컨텍스트 높은 순 — warn(70%대)·활성 아닌 세션은 빼고', () => {
    expect(pickAttention(active, context, friction)).toEqual([
      { id: 's2', name: '계측 도구', aliasNo: null, reason: { kind: 'failures', tool: 'Bash', streak: 4 } },
      { id: 's1', name: '릴리스 검증', aliasNo: null, reason: { kind: 'context', pct: 87 } },
      { id: 's3', name: '웹 클라이언트', aliasNo: null, reason: { kind: 'context', pct: 85 } },
    ]);
  });
  it('한 세션이 둘 다면 연속 실패 한 줄만, 같은 세션 여러 도구면 가장 긴 연속', () => {
    const f = { repeated_failures: [{ session_id: 's1', tool_name: 'Edit', streak: 3 }, { session_id: 's1', tool_name: 'Bash', streak: 5 }] };
    expect(pickAttention(active, context, f).filter((a) => a.id === 's1')).toEqual([{ id: 's1', name: '릴리스 검증', aliasNo: null, reason: { kind: 'failures', tool: 'Bash', streak: 5 } }]);
  });
  it('압축 직후 측정 대기는 컨텍스트로 세지 않는다(서버 stage null)', () => {
    expect(pickAttention(active, { s1: { latest_pct: 0.9, stage: null, awaiting_post_compact: true } }, null)).toEqual([]);
  });
  it('응답이 없거나 모양이 틀리면 빈 목록', () => {
    expect(pickAttention(null, null, null)).toEqual([]);
    expect(pickAttention(active, 'x', { repeated_failures: 'x' })).toEqual([]);
  });
});

describe('readToday — 평소 값이 0 (기획 대장 결정 msg_40eaff73a547)', () => {
  it('기록 7일 이상인데 평소 이 시각 값이 0 이면 quiet — 기록 부족(7일 미만)과 다르다', () => {
    expect(readToday({ ratio: null, weight: 0.4, typical_weight: 0, days_of_history: 7 }, { sessions: 2 })).toEqual({ ratio: null, sessions: 2, quiet: true });
    expect(readToday({ ratio: null, typical_weight: 0, days_of_history: 6 }, { sessions: 2 }).quiet).toBe(false);
    expect(readToday({ ratio: null, typical_weight: null, days_of_history: 3 }, { sessions: 2 }).quiet).toBe(false);
  });
});

describe('readToday — 오늘도 0 이면 quiet 아님(검증 msg_c4a2cbb62abc — ③ 은 오늘 기록이 있을 때만, 0건 생략)', () => {
  it('평소 0 + 오늘 0(또는 오늘 값 없음)이면 quiet false', () => {
    expect(readToday({ ratio: null, weight: 0, typical_weight: 0, days_of_history: 9 }, { sessions: 0 }).quiet).toBe(false);
    expect(readToday({ ratio: null, typical_weight: 0, days_of_history: 9 }, { sessions: 0 }).quiet).toBe(false);
  });
});

describe('pickAttention — 가리기 고정 번호(alias_no, E5 기획 대장 결정)', () => {
  it('서버가 준 alias_no 를 그대로 싣는다(정리로 지워져도 당겨지지 않는 번호)', () => {
    const active = [{ id: 's1', project_name: 'a', alias_no: 12 }, { id: 's2', project_name: 'b', alias_no: 3 }];
    const context = { s1: { latest_pct: 0.9, stage: 'critical' }, s2: { latest_pct: 0.88, stage: 'critical' } };
    expect(pickAttention(active, context, null).map((a) => [a.id, a.aliasNo])).toEqual([['s1', 12], ['s2', 3]]);
  });
  it('옛 서버(필드 없음)·숫자가 아니면 null — 화면은 목록 위치 번호로 대신한다', () => {
    const active = [{ id: 's1', project_name: 'a' }, { id: 's2', project_name: 'b', alias_no: 'x' }];
    const context = { s1: { latest_pct: 0.9, stage: 'critical' }, s2: { latest_pct: 0.88, stage: 'critical' } };
    expect(pickAttention(active, context, null).map((a) => a.aliasNo)).toEqual([null, null]);
  });
});

