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
 *  - 관측이 15분을 넘으면 값은 하한이다 — "적어도 38%". 두 출처(상태 줄·프록시)의 값이 5%p 넘게 다르면 둘을 함께 보인다(5.3.3).
 *  - 시안과 다르게: 시안은 경고·막힘이면 무조건 주간을 보였다(표본이 모두 주간) — 여기서는 막힌 쪽 창.
 *
 * 의존성: 없음(번역 함수·지역을 인자로). 호출 흐름: QuotaChip(useUsageLimits) → readQuota → quotaChip
 */

export type QuotaReason = 'ok' | 'warning' | 'rejected' | 'throttled';
type TFunc = (key: string, vars?: Record<string, unknown>) => string;

/** 사용률을 준 출처(서버 runtime/usage-snapshot.ts) — 상태 줄 파일 또는 프록시 응답 헤더. */
export type QuotaSource = 'statusline' | 'proxy';
interface SourceValue { observedAt: number; five: number | null; week: number | null }

interface QuotaWindow { pct: number; resetsAt: number; status: string | null }
/** 창 값이 없는 이유(서버 window_state, #7) — reset: 리셋이 지나 다음 응답 때 새 값 · absent: 이 한도가 없는 계정 · null: 옛 서버(모름). */
type WindowState = 'ok' | 'reset' | 'absent' | null;

export interface QuotaInput {
  reason: QuotaReason;
  five: QuotaWindow | null;
  week: QuotaWindow | null;
  fiveState: WindowState;
  weekState: WindowState;
  /** 리셋이 지난 창의 그 리셋 시각(서버 refilled_at) — "15:40에 다시 찼습니다". */
  fiveRefilledAt: number | null;
  weekRefilledAt: number | null;
  /** 이 속도면 5시간 창을 다 쓰는 시각(서버 five_hour_full_at). 근거가 없거나 옛 서버면 null. */
  fiveFullAt: number | null;
  /** 막힌 쪽 창(경고·막힘일 때만). */
  bind: 'five' | 'week' | null;
  observedAt: number | null;
  /** 관측을 준 출처. 옛 서버면 null(프록시뿐이었다). */
  source: QuotaSource | null;
  /** 출처마다의 값 — 서로 다르면 풀이 글에 함께 보인다. */
  sources: Record<QuotaSource, SourceValue | null>;
  /** 최근 1시간 HTTP 429 횟수·마지막 시각(서버 F04 뒤). */
  count429: number | null;
  last429At: number | null;
}

/** 관측이 이보다 오래되면 "○분 전" 을 붙인다(개발 문서 6-2 "관측 15분 넘음"). */
export const STALE_MS = 15 * 60_000;
/** 두 출처의 사용률이 이보다(%p) 더 다르면 함께 보인다. */
const DIFFER_POINTS = 5;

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

function readState(ws: unknown, key: string): WindowState {
  const v = isObj(ws) ? ws[key] : null;
  return v === 'ok' || v === 'reset' || v === 'absent' ? v : null;
}

function readSource(sources: unknown, key: QuotaSource): SourceValue | null {
  const s = isObj(sources) ? sources[key] : null;
  const observedAt = isObj(s) ? num(s.observed_at) : null;
  if (!isObj(s) || observedAt === null) return null;
  const pct = (w: unknown): number | null => (isObj(w) ? num(w.used_percentage) : null);
  return { observedAt, five: pct(s.five_hour), week: pct(s.seven_day) };
}

export function readQuota(data: unknown): QuotaInput | null {
  if (!isObj(data) || data.state !== 'ok') return null;
  const five = readWindow(data.five_hour);
  const week = readWindow(data.seven_day);
  const fiveState = readState(data.window_state, 'five_hour');
  const weekState = readState(data.window_state, 'seven_day');
  const refilledAt = (key: string): number | null => (isObj(data.refilled_at) ? num(data.refilled_at[key]) : null);
  // 두 창이 다 비어도 리셋이 지나 다시 찬 창이 있으면 칸을 남긴다(C6 대조 Q1 — "다시 참" 을 볼 곳이 사라지지 않게).
  //   둘 다 없는 한도·옛 서버(이유 모름)면 지금처럼 칸 없음.
  if (!five && !week && fiveState !== 'reset' && weekState !== 'reset') return null;
  const claim = data.representative_claim === 'five_hour' ? 'five' : data.representative_claim === 'seven_day' ? 'week' : null;
  let bind: 'five' | 'week' | null = null;
  let best = 0;
  for (const [key, w] of [['five', five], ['week', week]] as const) {
    const r = RANK[w?.status ?? ''] ?? 0;
    if (r > best || (r > 0 && r === best && claim === key)) { best = r; bind = key; }
  }
  return {
    reason: best === 2 ? 'rejected' : best === 1 ? 'warning' : 'ok',
    five, week, fiveState, weekState, fiveRefilledAt: refilledAt('five_hour'), weekRefilledAt: refilledAt('seven_day'), fiveFullAt: num(data.five_hour_full_at), bind,
    observedAt: num(data.observed_at),
    source: data.source === 'statusline' || data.source === 'proxy' ? data.source : null,
    sources: { statusline: readSource(data.sources, 'statusline'), proxy: readSource(data.sources, 'proxy') },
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
  const base = readQuota({ state: 'ok', observed_at: d.observed_at, representative_claim: null, five_hour: d.five_hour, seven_day: d.seven_day, window_state: d.window_state, refilled_at: d.refilled_at, five_hour_full_at: d.five_hour_full_at, source: d.source, sources: d.sources });
  if (!base) return null;
  // 한도 칸 색은 헤더 판정만(기획자 대장 결정 A): 서버 reason 이 throttled(429)여도 창의 헤더 status 로 다시 판정한다 —
  //   429 는 상단 줄 조건 칸이 따로 말하고, 회색으로 덮으면 더 급한 경고가 감춰진다. 429 횟수는 팝오버용으로 남긴다.
  const reason: QuotaReason = item.reason === 'throttled' ? base.reason : item.reason === 'warning' || item.reason === 'rejected' ? item.reason : 'ok';
  // 서버 판정이면 요청 거절 횟수는 늘 숫자 — 값이 빠져도 0(C6 대조 Q3: 같은 조건이면 같은 줄).
  return { ...base, reason, count429: num(d.count_429_1h) ?? 0, last429At: num(d.last_429_at) };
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

export interface QuotaRow {
  name: string;
  pct: number | null;
  /** "62%", 관측이 지났으면 "적어도 62%". 값이 없으면 null. */
  value: string | null;
  tone: 'neutral' | 'warning' | 'danger';
  reset: string | null;
  /** 값이 없을 때 무엇을 보일지 — refilled: "다시 참"(리셋이 지남) · no-value: "정보 없음"(옛 서버라 이유를 모름) · 값 있으면 null. */
  empty: 'refilled' | 'no-value' | null;
  /** refilled 일 때 다시 찬 시각 "15:40"(서버 refilled_at, 들고 있던 창이면 그 resets_at). 모르면 null. 날짜 계산은 하지 않는다. */
  refilledAt: string | null;
}

export interface QuotaChipView {
  tone: 'neutral' | 'warning' | 'danger';
  icon: 'gauge' | 'warn' | 'error';
  name: string;
  /** "62%", 관측이 지났으면 "적어도 62%"(창 안에서 사용률은 줄지 않는다) — 막힘이면 null. */
  value: string | null;
  /** 다시 차는 시각 — 두 창이 다 다시 찬 칸이면 null(시각 칸 없음). */
  reset: string | null;
  /** 관측 지남 "20분 전" — 아니면 null. */
  stale: string | null;
  rows: QuotaRow[];
  /** 두 창이 다 다시 찬 칸일 때 다시 찬 시각 "09:30"(모르면 null) — 칸 툴팁 첫 줄. 값이 있는 칸이면 null. */
  refilledAt: string | null;
  /** 팝오버에 5시간 줄이 있나 — 없으면 출처 툴팁의 "5시간 창이 언제 시작되는지…" 문장을 뺀다(C6 대조 Q2). */
  fiveListed: boolean;
  source: QuotaSource;
  /** "이 속도면 15:40쯤 5시간 한도를 다 씁니다" — 말할 근거가 없으면 null. */
  forecast: string | null;
  /** 두 출처의 값이 다를 때 창마다 한 줄. 같으면 빈 배열. */
  differ: string[];
}

/** 두 출처가 모두 지나지 않은 관측인데 DIFFER_POINTS 넘게 다른 창 — 큰 값을 보이는 까닭을 알 수 있게 두 값을 준다. */
function differLines(q: QuotaInput, now: number, t: TFunc): string[] {
  const { statusline: s, proxy: p } = q.sources;
  if (!s || !p || now - s.observedAt > STALE_MS || now - p.observedAt > STALE_MS) return [];
  return (['five', 'week'] as const).flatMap((k) => {
    const a = s[k];
    const b = p[k];
    if (a === null || b === null || Math.abs(a - b) <= DIFFER_POINTS) return [];
    return [t('ui:quota.differ', { name: t(k === 'five' ? 'ui:quota.five' : 'ui:quota.week'), statusline: Math.round(a), proxy: Math.round(b) })];
  });
}

export function quotaChip(q: QuotaInput, now: number, locale: string, t: TFunc): QuotaChipView {
  const colored = q.reason === 'warning' || q.reason === 'rejected';
  // 들고 있는 동안 리셋 시각이 지난 창은 값이 없는 것으로 본다(지난 사용률을 보이지 않는다 — 서버 window_state reset 과 같은 뜻).
  const live = (k: 'five' | 'week'): QuotaWindow | null => { const x = q[k]; return x && x.resetsAt > now ? x : null; };
  // 값이 살아 있는 창이 하나도 없으면(두 창 다 다시 참) 칸은 "다시 참" — 지난 사용률을 보이지 않는다(C6 대조 Q1).
  const allRefilled = !colored && !live('five') && !live('week');
  const fiveOn = !!q.five || q.fiveState === 'reset';
  const key: 'five' | 'week' = colored && q.bind ? q.bind : live('five') ? 'five' : live('week') ? 'week' : fiveOn ? 'five' : 'week';
  const w = q[key];
  const tone = q.reason === 'rejected' ? 'danger' : q.reason === 'warning' ? 'warning' : 'neutral';
  const icon = q.reason === 'rejected' ? 'error' : q.reason === 'warning' ? 'warn' : 'gauge';
  const name = q.reason === 'rejected' ? t('ui:quota.rejected') : t(key === 'five' ? 'ui:quota.five' : 'ui:quota.week');
  const staleMin = q.observedAt !== null && now - q.observedAt > STALE_MS ? Math.round((now - q.observedAt) / 60_000) : null;
  const percent = (pct: number): string => (staleMin !== null ? t('ui:quota.at-least', { pct: Math.round(pct) }) : `${Math.round(pct)}%`);
  const source = q.source ?? 'proxy';
  const differ = differLines(q, now, t);
  const forecast = q.fiveFullAt !== null && q.fiveFullAt > now && staleMin === null && live('five')
    ? t('ui:quota.forecast', { at: resetLabel(q.fiveFullAt, now, locale, t) }) : null;
  const refilledClock = (k: 'five' | 'week'): string | null => {
    const held = q[k];
    const at = held && held.resetsAt <= now ? held.resetsAt : k === 'five' ? q.fiveRefilledAt : q.weekRefilledAt;
    return at !== null ? hhmm(at) : null;
  };
  const row = (k: 'five' | 'week'): QuotaRow | null => {
    const x = live(k);
    const state = k === 'five' ? q.fiveState : q.weekState;
    // #7 이 한도가 없는 계정(absent)은 줄을 뺀다 — "정보 없음" 으로 남기면 고장처럼 읽힌다.
    if (!x && !q[k] && state === 'absent') return null;
    const bound = colored && q.bind === k;
    return {
      name: t(k === 'five' ? 'ui:quota.five' : 'ui:quota.week'),
      pct: x ? x.pct : null,
      value: x ? percent(x.pct) : null,
      tone: bound ? (q.reason === 'rejected' ? 'danger' : 'warning') : 'neutral',
      reset: x ? resetLabel(x.resetsAt, now, locale, t) : null,
      empty: x ? null : q[k] || state === 'reset' ? 'refilled' : 'no-value',
      refilledAt: x ? null : refilledClock(k),
    };
  };
  const rows = [row('five'), row('week')].filter((r): r is QuotaRow => r !== null);
  const fiveListed = rows.length > 0 && rows[0].name === t('ui:quota.five');
  if (allRefilled || !w) {
    return {
      tone, icon, name, value: t('ui:quota.refilled'), reset: null,
      stale: staleMin !== null ? t('ui:quota.stale', { n: staleMin }) : null,
      rows, refilledAt: refilledClock(key), fiveListed, source, forecast, differ,
    };
  }
  return {
    tone, icon, name,
    value: q.reason === 'rejected' ? null : percent(w.pct),
    reset: resetLabel(w.resetsAt, now, locale, t),
    stale: staleMin !== null ? t('ui:quota.stale', { n: staleMin }) : null,
    rows, refilledAt: null, fiveListed, source, forecast, differ,
  };
}
