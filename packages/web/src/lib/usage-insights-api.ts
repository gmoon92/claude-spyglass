/**
 * lib/usage-insights-api.ts — 홈 일별 카드의 데이터: 오늘 사용량·평소 대비·14일 막대·비싼 세션 (4.17 F05·AS-13)
 *
 * 책임:
 *  - GET /api/usage/today(?project=) 한 번으로 카드 전체를 받는다. 사용량(비용 무게)·평소 대비·일별·비싼 세션 계산은
 *    서버 한 곳(storage getUsageToday, ADR-002 CON-005)이고 여기서는 모양만 바꾼다 — 같은 식을 복제하지 않는다.
 *  - 모양이 틀리거나 요청이 실패하면 null — 화면은 카드를 숨긴다. 비교값(ratio·typical)이 null 이면 그대로 둔다
 *    (쓴 날 7일 미만 — 0 이나 1 로 바꾸지 않는다).
 *  - 예전의 /api/stats/sessions/daily(프록시 세션만)·/api/requests/top(요청 한 건) 은 쓰지 않는다(회의 M3, 최종본 4절).
 *  - 홈 「비싼 세션」 은 기간 단추를 따른다 — GET /api/usage/top-sessions?from&to(5.2 4b-2, K3). 오늘 고정인
 *    top_sessions 는 읽기만 하고 홈에 그리지 않는다(한 숫자는 한 곳, D3).
 *
 * 의존성: react(useEffect), stores/view-store(받은 값), fetch.
 * 호출 흐름: BrowseLayout(기본 화면) → UsageInsights(project) → useUsageToday → fetchUsageToday → parseUsageToday.
 */
import { noteAnswer, noteBusy, readRereadingStale, type OnNote } from './reread-stale';
import { useScreenEffect } from './screen-visible';
import { useKept, viewKey } from '../stores/view-store';

const TIMEOUT_MS = 8000;

export interface UsageDay {
  /** 로컬 자정(ms). */
  dayStart: number;
  weight: number;
  tokens: number;
  sessions: number;
}

export interface UsageTopSession {
  sessionId: string;
  weight: number;
  tokens: number;
  /** 정리로 지워진 세션만 — 세션 목록에 없어 서버가 함께 준다. */
  projectName?: string;
  projectAliasNo?: number | null;
}

export interface UsageToday {
  /** 오늘 사용량(비용 무게). */
  weight: number;
  /** 오늘 원 토큰(4종 합). */
  tokens: number;
  /** 평소(지난 14일 쓴 날의 같은 시각까지 중앙값). 쓴 날 7일 미만이면 null. */
  typicalWeight: number | null;
  /** 평소의 몇 배. typical 이 null·0 이면 null. */
  ratio: number | null;
  /** 지난 14일 중 쓴 날 수. */
  daysOfHistory: number;
  /** 최근 14일(오늘 포함, 오래된 순). */
  days: UsageDay[];
  /** 오늘 사용량 큰 세션 3개. */
  topSessions: UsageTopSession[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const numOrNull = (v: unknown): number | null => (isNum(v) ? v : null);

/** /api/usage/today data → 화면 모양. 필수 숫자가 없으면 null. */
export function parseUsageToday(raw: unknown): UsageToday | null {
  if (!isObj(raw) || !isNum(raw.weight) || !isNum(raw.tokens) || !isNum(raw.days_of_history)) return null;
  const days = Array.isArray(raw.days) ? raw.days.filter(isObj) : [];
  const top = Array.isArray(raw.top_sessions) ? raw.top_sessions.filter(isObj) : [];
  return {
    weight: raw.weight,
    tokens: raw.tokens,
    typicalWeight: numOrNull(raw.typical_weight),
    ratio: numOrNull(raw.ratio),
    daysOfHistory: raw.days_of_history,
    days: days
      .filter((d) => isNum(d.day_start))
      .map((d) => ({ dayStart: d.day_start as number, weight: numOrNull(d.weight) ?? 0, tokens: numOrNull(d.tokens) ?? 0, sessions: numOrNull(d.sessions) ?? 0 })),
    topSessions: top
      .filter((s) => typeof s.session_id === 'string' && s.session_id !== '')
      .map((s) => ({ sessionId: s.session_id as string, weight: numOrNull(s.weight) ?? 0, tokens: numOrNull(s.tokens) ?? 0 })),
  };
}

export async function fetchUsageToday(signal: AbortSignal, project?: string | null, onNote?: OnNote): Promise<UsageToday | null> {
  const url = project ? `/api/usage/today?project=${encodeURIComponent(project)}` : '/api/usage/today';
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) {
      await noteBusy(res, onNote);
      return null;
    }
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    noteAnswer(json, onNote);
    return json.success ? parseUsageToday(json.data) : null;
  } catch {
    return null;
  }
}

/** 화면 저장소 열쇠 — 날이 바뀌면 달라져 어제 값이 「오늘」로 보이지 않는다. */
export const usageTodayView = (project?: string | null): string => viewKey('usage-today', new Date().toDateString(), project);

/** 마운트할 때, 프로젝트가 바뀔 때, 창에 다시 돌아올 때(focus) 읽는다. */
/** 오늘 사용량 — 첫 응답 전에는 undefined(아직 모름), 응답이 없거나 실패면 null. 홈 카드 자리를 스켈레톤으로 잡는 근거. */
export function useUsageToday(project?: string | null): UsageToday | null | undefined {
  const [data, putData] = useKept<UsageToday>(usageTodayView(project));
  useScreenEffect(() => {
    let ctrl = new AbortController();
    const load = (): void => {
      ctrl.abort();
      ctrl = new AbortController();
      const c = ctrl;
      void readRereadingStale((onNote) => fetchUsageToday(c.signal, project, onNote), putData, c.signal);
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      window.removeEventListener('focus', load);
      ctrl.abort();
    };
  }, [project, putData]);
  return data;
}

/** 홈 비싼 세션 수(시안 — 세 줄). */
export const TOP_SESSIONS_LIMIT = 3;

/** /api/usage/top-sessions data → 화면 모양. 배열이 아니면 null. */
export function parseTopUsageSessions(raw: unknown): UsageTopSession[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter(isObj)
    .filter((s) => typeof s.session_id === 'string' && s.session_id !== '')
    .map((s) => ({
      sessionId: s.session_id as string, weight: numOrNull(s.weight) ?? 0, tokens: numOrNull(s.tokens) ?? 0,
      ...(typeof s.project_name === 'string' ? { projectName: s.project_name, projectAliasNo: numOrNull(s.project_alias_no) } : {}),
    }));
}

/** 기간(from/to, 생략 = 전체) 안 사용량 큰 세션. 실패하면 null. */
export async function fetchTopUsageSessions(
  signal: AbortSignal, range: { from?: number; to?: number }, limit: number = TOP_SESSIONS_LIMIT, onNote?: OnNote,
): Promise<UsageTopSession[] | null> {
  const qs = new URLSearchParams();
  if (range.from != null) qs.set('from', String(range.from));
  if (range.to != null) qs.set('to', String(range.to));
  qs.set('limit', String(limit));
  try {
    const res = await fetch(`/api/usage/top-sessions?${qs}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) });
    if (!res.ok) {
      await noteBusy(res, onNote);
      return null;
    }
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    noteAnswer(json, onNote);
    return json.success ? parseTopUsageSessions(json.data) : null;
  } catch {
    return null;
  }
}
