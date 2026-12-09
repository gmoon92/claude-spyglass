/**
 * lib/usage-insights-api.ts — 대시보드 사용량 한 줄의 데이터 (ux-clarity F3)
 *
 * 책임:
 *  - 일별 추이: GET /api/stats/sessions/daily(세션 × 일자 토큰, 브라우저 시간대)를 날짜별로 더해
 *    최근 n 일 칸을 만든다. 기록 없는 날도 0 으로 채운다.
 *  - 토큰 많이 쓴 요청: GET /api/requests/top(보관 중인 요청 전체에서 tokens_total 큰 순)을
 *    화면 한 줄(사용자 입력 미리보기 / 도구 이름+대상 / 모델)로 바꾼다.
 *  - 모양이 틀리거나 요청이 실패하면 null — 화면은 그 칸을 숨긴다.
 *
 * 의존성: react(useState/useEffect), fetch. 서버 API 는 그대로 쓴다(새 API 없음).
 *
 * 호출 흐름: BrowseLayout(대시보드 기본 화면) → UsageInsights → useUsageInsights
 *   → fetchDaily + fetchTop → parseDaily / parseTop.
 */
import { useEffect, useState } from 'react';

/** 일별 칸 수. */
export const USAGE_DAYS = 14;
/** /api/requests/top 에서 읽을 개수(화면은 앞 3개). payload 가 함께 오므로 작게 둔다. */
export const TOP_LIMIT = 5;
const TIMEOUT_MS = 8000;

export interface DailyPoint {
  /** YYYY-MM-DD(브라우저 시간대). */
  date: string;
  tokens: number;
  /** 그날 토큰을 쓴 세션 수. */
  sessions: number;
}

export interface TopRequest {
  id: string;
  sessionId: string;
  /** requests.type — prompt(사용자 입력)·tool_call(도구 실행)·system. */
  kind: string;
  tokens: number;
  timestamp: number;
  /** 한 줄 설명(원문 — 가리기 대상). */
  text: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** 로컬 날짜 키 YYYY-MM-DD. */
function dayKey(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** now 가 속한 날을 끝으로 n 일의 날짜 키와, 첫날 자정(ms). */
export function buildDays(now: number, n: number = USAGE_DAYS): { keys: string[]; from: number } {
  const today = new Date(now);
  const first = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (n - 1));
  const keys: string[] = [];
  for (let i = 0; i < n; i++) {
    keys.push(dayKey(new Date(first.getFullYear(), first.getMonth(), first.getDate() + i)));
  }
  return { keys, from: first.getTime() };
}

/** 세션 × 일자 행 → 날짜 칸(keys 순서). 모양이 틀리면 null. */
export function parseDaily(raw: unknown, keys: string[]): DailyPoint[] | null {
  if (!Array.isArray(raw)) return null;
  const byDate = new Map<string, { tokens: number; sessions: Set<string> }>();
  for (const k of keys) byDate.set(k, { tokens: 0, sessions: new Set() });
  for (const r of raw) {
    if (!isObj(r)) continue;
    const slot = byDate.get(str(r.date));
    if (!slot) continue;
    slot.tokens += num(r.tokens_total);
    if (typeof r.session_id === 'string') slot.sessions.add(r.session_id);
  }
  return keys.map((date) => {
    const s = byDate.get(date)!;
    return { date, tokens: s.tokens, sessions: s.sessions.size };
  });
}

/** 요청 행 → 한 줄 설명. 사용자 입력은 미리보기 첫 줄, 도구 실행은 도구 이름+대상, 그 밖은 모델. */
function describe(r: Obj): string {
  const type = str(r.type);
  if (type === 'prompt' && str(r.preview)) return str(r.preview).split('\n', 1)[0].trim();
  if (type === 'tool_call' && str(r.tool_name)) return `${str(r.tool_name)} ${str(r.tool_detail)}`.trim();
  return str(r.model) || str(r.tool_name) || type;
}

/** /api/requests/top data → 화면 줄. 배열이 아니면 null. */
export function parseTop(raw: unknown): TopRequest[] | null {
  if (!Array.isArray(raw)) return null;
  const out: TopRequest[] = [];
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== 'string' || typeof r.session_id !== 'string') continue;
    out.push({
      id: r.id,
      sessionId: r.session_id,
      kind: str(r.type),
      tokens: num(r.tokens_total),
      timestamp: num(r.timestamp),
      text: describe(r),
    });
  }
  return out;
}

async function getData(url: string, signal: AbortSignal): Promise<unknown> {
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    return json.success ? json.data : undefined;
  } catch {
    return undefined;
  }
}

/** 브라우저 시간대(IANA). 못 구하면 빈 문자열 — 서버 로컬 시간대로 묶인다. */
function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

export async function fetchDaily(now: number, signal: AbortSignal): Promise<DailyPoint[] | null> {
  const { keys, from } = buildDays(now);
  const qs = new URLSearchParams({ from: String(from), to: String(now) });
  const tz = browserTimeZone();
  if (tz) qs.set('tz', tz);
  return parseDaily(await getData(`/api/stats/sessions/daily?${qs.toString()}`, signal), keys);
}

export async function fetchTop(signal: AbortSignal): Promise<TopRequest[] | null> {
  return parseTop(await getData(`/api/requests/top?limit=${TOP_LIMIT}`, signal));
}

export interface UsageInsightsData {
  daily: DailyPoint[] | null;
  top: TopRequest[] | null;
}

/** 마운트할 때와 창에 다시 돌아올 때(focus) 두 API 를 읽는다. */
export function useUsageInsights(): UsageInsightsData {
  const [data, setData] = useState<UsageInsightsData>({ daily: null, top: null });
  useEffect(() => {
    let ctrl = new AbortController();
    const load = (): void => {
      ctrl.abort();
      ctrl = new AbortController();
      const c = ctrl;
      void Promise.all([fetchDaily(Date.now(), c.signal), fetchTop(c.signal)]).then(([daily, top]) => {
        if (!c.signal.aborted) setData({ daily, top });
      });
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      window.removeEventListener('focus', load);
      ctrl.abort();
    };
  }, []);
  return data;
}
