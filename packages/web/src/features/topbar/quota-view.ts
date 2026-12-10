/**
 * features/topbar/quota-view.ts — 상단 줄 한도 칸 (주 화면 v4 T-2 · F04 · 6-1①~⑨, 순수)
 *
 * 입력: 기획자 대장이 컨펌한 시안(허브 `.claude/docs/design/spyglass-layout/review-v4.js` quotaChip()·quotaContent()) ·
 *   대응표 T-2 "구독자·프록시만, 평소 회색, 경고·막힘이면 색, 막힌 쪽 한도" · F04 "한도에 닿음은 rejected 일 때만" ·
 *   개발 문서 6-2 "시각은 사용자 시간대, 다음 날이면 내일 09:00".
 *
 * 책임:
 *  - readQuota: GET /api/usage/limits data → 판정 입력. 판정은 헤더 status 그대로(allowed_warning·rejected) — 사용률 문턱을 두지
 *    않는다(기획 확정 4, 데스크톱 tray-data.js pickQuota 와 같은 규칙). 막힌 쪽 = status 가 난 창(막힘 > 경고, 같으면 지금 묶이는 창).
 *    요청 거절(429) 횟수는 서버 판정(F04 — /api/status limits.detail.count_429_1h)이 들어오면 채운다. 지금은 null.
 *  - quotaChip: 칸 한 개(색·아이콘·이름·값·다시 차는 시각·관측 지남) + 팝오버 줄.
 *  - 시안과 다르게: 시안은 경고·막힘이면 무조건 주간을 보였다(표본이 모두 주간) — 여기서는 막힌 쪽 창.
 *
 * 의존성: 없음(번역 함수·지역을 인자로). 호출 흐름: QuotaChip(useUsageLimits) → readQuota → quotaChip
 */

export type QuotaReason = 'ok' | 'warning' | 'rejected' | 'throttled';
type TFunc = (key: string, vars?: Record<string, unknown>) => string;

interface QuotaWindow { pct: number; resetsAt: number; status: string | null }

export interface QuotaInput {
  reason: QuotaReason;
  five: QuotaWindow | null;
  week: QuotaWindow | null;
  /** 막힌 쪽 창(경고·막힘일 때만). */
  bind: 'five' | 'week' | null;
  observedAt: number | null;
  /** 최근 1시간 HTTP 429 횟수·마지막 시각(서버 F04 뒤). */
  count429: number | null;
  last429At: number | null;
}

/** 관측이 이보다 오래되면 "○분 전" 을 붙인다(개발 문서 6-2 "관측 15분 넘음"). */
export const STALE_MS = 15 * 60_000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const RANK: Record<string, number> = { allowed_warning: 1, rejected: 2 };

function readWindow(w: unknown): QuotaWindow | null {
  if (!isObj(w)) return null;
  const pct = num(w.used_percentage);
  const resetsAt = num(w.resets_at);
  if (pct === null || resetsAt === null) return null;
  return { pct, resetsAt, status: typeof w.status === 'string' ? w.status : null };
}

export function readQuota(data: unknown): QuotaInput | null {
  if (!isObj(data) || data.state !== 'ok') return null;
  const five = readWindow(data.five_hour);
  const week = readWindow(data.seven_day);
  if (!five && !week) return null;
  const claim = data.representative_claim === 'five_hour' ? 'five' : data.representative_claim === 'seven_day' ? 'week' : null;
  let bind: 'five' | 'week' | null = null;
  let best = 0;
  for (const [key, w] of [['five', five], ['week', week]] as const) {
    const r = RANK[w?.status ?? ''] ?? 0;
    if (r > best || (r > 0 && r === best && claim === key)) { best = r; bind = key; }
  }
  return {
    reason: best === 2 ? 'rejected' : best === 1 ? 'warning' : 'ok',
    five, week, bind,
    observedAt: num(data.observed_at),
    count429: null, last429At: null,
  };
}

/**
 * 서버 한도 판정(F04 — /api/status 의 limits 항목) → 판정 입력. 서버가 정한 reason(ok·warning·rejected·throttled·no-data)을
 * 그대로 쓰고, 창 값·막힌 쪽은 /api/usage/limits 와 같은 모양의 detail 에서 읽는다. 429 횟수·마지막 시각을 싣는다.
 * 값 없음(no-data)이거나 창이 모두 없으면 null — 칸 없음. 4.17 전 서버(이 항목 없음)는 readQuota(/api/usage/limits)로 대신한다.
 */
export function readStatusLimits(item: { reason: string; detail: unknown }): QuotaInput | null {
  if (item.reason === 'no-data' || !isObj(item.detail)) return null;
  const d = item.detail;
  const base = readQuota({ state: 'ok', observed_at: d.observed_at, representative_claim: null, five_hour: d.five_hour, seven_day: d.seven_day });
  if (!base) return null;
  // 한도 칸 색은 헤더 판정만(기획자 대장 결정 A): 서버 reason 이 throttled(429)여도 창의 헤더 status 로 다시 판정한다 —
  //   429 는 상단 줄 조건 칸이 따로 말하고, 회색으로 덮으면 더 급한 경고가 감춰진다. 429 횟수는 팝오버용으로 남긴다.
  const reason: QuotaReason = item.reason === 'throttled' ? base.reason : item.reason === 'warning' || item.reason === 'rejected' ? item.reason : 'ok';
  return { ...base, reason, count429: num(d.count_429_1h), last429At: num(d.last_429_at) };
}

const pad2 = (n: number): string => String(n).padStart(2, '0');
const hhmm = (ms: number): string => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

/** 다시 차는 시각 — 오늘 "15:40", 내일 "내일 09:00", 그 뒤 "월 09:00"(요일은 그 언어의 짧은 이름). */
export function resetLabel(resetsAt: number, now: number, locale: string, t: TFunc): string {
  const day = (ms: number): number => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const diffDays = Math.round((day(resetsAt) - day(now)) / 86_400_000);
  const time = hhmm(resetsAt);
  if (diffDays <= 0) return time;
  if (diffDays === 1) return t('ui:quota.tomorrow', { time });
  let weekday: string;
  try { weekday = new Intl.DateTimeFormat(locale || 'en', { weekday: 'short' }).format(new Date(resetsAt)); }
  catch { weekday = new Intl.DateTimeFormat('en', { weekday: 'short' }).format(new Date(resetsAt)); }
  return t('ui:quota.weekday-time', { weekday, time });
}

export interface QuotaRow { name: string; pct: number | null; tone: 'neutral' | 'warning' | 'danger'; reset: string | null }

export interface QuotaChipView {
  tone: 'neutral' | 'warning' | 'danger';
  icon: 'gauge' | 'warn' | 'error';
  name: string;
  /** "62%" — 막힘이면 null. */
  value: string | null;
  reset: string;
  /** 관측 지남 "20분 전" — 아니면 null. */
  stale: string | null;
  rows: QuotaRow[];
}

export function quotaChip(q: QuotaInput, now: number, locale: string, t: TFunc): QuotaChipView {
  const colored = q.reason === 'warning' || q.reason === 'rejected';
  const key: 'five' | 'week' = colored && q.bind ? q.bind : q.five ? 'five' : 'week';
  const w = q[key]!;
  const tone = q.reason === 'rejected' ? 'danger' : q.reason === 'warning' ? 'warning' : 'neutral';
  const icon = q.reason === 'rejected' ? 'error' : q.reason === 'warning' ? 'warn' : 'gauge';
  const name = q.reason === 'rejected' ? t('ui:quota.rejected') : t(key === 'five' ? 'ui:quota.five' : 'ui:quota.week');
  const staleMin = q.observedAt !== null && now - q.observedAt > STALE_MS ? Math.round((now - q.observedAt) / 60_000) : null;
  const row = (k: 'five' | 'week'): QuotaRow => {
    const x = q[k];
    const bound = colored && q.bind === k;
    return {
      name: t(k === 'five' ? 'ui:quota.five' : 'ui:quota.week'),
      pct: x ? x.pct : null,
      tone: bound ? (q.reason === 'rejected' ? 'danger' : 'warning') : 'neutral',
      reset: x ? resetLabel(x.resetsAt, now, locale, t) : null,
    };
  };
  return {
    tone, icon, name,
    value: q.reason === 'rejected' ? null : `${Math.round(w.pct)}%`,
    reset: resetLabel(w.resetsAt, now, locale, t),
    stale: staleMin !== null ? t('ui:quota.stale', { n: staleMin }) : null,
    rows: [row('five'), row('week')],
  };
}
