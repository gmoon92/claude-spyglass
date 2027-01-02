/**
 * alerts/judge.ts — 읽은 값에서 알릴 일을 고른다(순수). 같은 일을 다시 알리지 않는 것은 once 로 넘겨 alerts/log.ts 가 지킨다.
 *
 * 종류 여섯: 컨텍스트 85% · 같은 도구 4번 연속 실패 · 구독 한도 · 수집 끊김 · 평소 하루의 3배 · 5분 넘게 답하지 않은 물음.
 * 한도는 우리 문턱을 두지 않는다 — 응답 헤더의 status 가 allowed_warning·rejected 일 때만 알린다.
 */
import type { ContextBasis } from '@spyglass/types';
import type { AlertFacts } from './facts';

export const ALERT_KINDS = ['context', 'failures', 'limit', 'silence', 'usage', 'waiting'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export interface AlertDetail {
  session_id?: string;
  pct?: number;
  /** 컨텍스트 알림의 pct 를 나눈 값. */
  basis?: ContextBasis;
  asked_at?: number;
  tool?: string;
  streak?: number;
  window?: 'five_hour' | 'seven_day';
  status?: string;
  resets_at?: number;
  full_at?: number | null;
}

export interface AlertCandidate {
  kind: AlertKind;
  detail: AlertDetail;
  /** 이 가운데 하나라도 이미 알렸으면 알리지 않는다. until 이 지나면 잊는다. */
  once: Array<{ key: string; until: number }>;
}

/** 끊긴 것 같은 첫 요청 뒤 이만큼 기다린다 — 쉬다가 다시 쓰면 첫 요청이 훅보다 몇 초 먼저 온다. */
const SILENCE_CONFIRM_MS = 5 * 60_000;
/** 물음은 대개 이보다 먼저 답한다. */
const WAITING_MS = 5 * 60_000;
const WEEK_MS = 7 * 24 * 60 * 60_000;
const USAGE_RATIO = 3;
const USAGE_MIN_HISTORY_MS = 14 * 24 * 60 * 60_000;

export function judgeAlerts(facts: AlertFacts, now: number): AlertCandidate[] {
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  const daily = (key: string) => [{ key, until: midnight }];
  const out: AlertCandidate[] = [];

  for (const c of facts.contexts) out.push({ kind: 'context', detail: c, once: daily(`context|${c.session_id}`) });
  for (const f of facts.failures) out.push({ kind: 'failures', detail: f, once: daily(`failures|${f.session_id}`) });

  for (const a of facts.asks) {
    if (now - a.asked_at < WAITING_MS) continue;
    out.push({ kind: 'waiting', detail: a, once: [{ key: `waiting|${a.session_id}|${a.asked_at}`, until: a.asked_at + WEEK_MS }] });
  }

  for (const l of facts.limits) {
    if (l.status !== 'allowed_warning' && l.status !== 'rejected') continue;
    const key = `limit|${l.account ? Bun.hash(l.account).toString(36) : ''}|${l.window}|${l.status}`;
    out.push({
      kind: 'limit',
      detail: { window: l.window, status: l.status, pct: Math.round(l.used_percentage), resets_at: l.resets_at, full_at: l.full_at },
      // 창 하나에서 단계마다 한 번. 5시간 창이 새로 차도 그날은 다시 알리지 않는다.
      once: [{ key: `${key}|${l.resets_at}`, until: l.resets_at }, ...daily(key)],
    });
  }

  if (facts.silence && now - facts.silence.request_at >= SILENCE_CONFIRM_MS) out.push({ kind: 'silence', detail: {}, once: daily('silence') });

  const u = facts.usage;
  if (u?.typical_day && u.weight > USAGE_RATIO * u.typical_day && u.first_at !== null && now - u.first_at >= USAGE_MIN_HISTORY_MS) {
    out.push({ kind: 'usage', detail: {}, once: daily('usage') });
  }
  return out;
}
