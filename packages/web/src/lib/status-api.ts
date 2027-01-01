/**
 * lib/status-api.ts — GET /api/status 응답 타입 + 읽기 훅 (ux-clarity 2단계, 화면 공용 단일 출처)
 *
 * 책임:
 *  - 상태 API 계약(claude-hub .claude/.tmp/extensions/spyglass-ux/status-api-contract.md, 2026-12-09 확정)의
 *    응답 타입과 정규화(parseStatus). 모르는 id·계약 밖 level 은 버린다.
 *  - 고치는 곳 키(`<화면>#<구역>`) 해석(parseFixKey), reason → 화면 문구 키(statusReasonKey).
 *  - useStatus: 진입·창 포커스·주기(기본 60초)마다 다시 읽는다. 서버가 없거나(404) 실패하면 data=null,
 *    오류를 던지지 않는다(상태 줄이 없어도 나머지 화면은 그대로 동작해야 한다).
 *
 * 의존성: react(useState/useEffect/useCallback), fetch. 판정 로직은 서버(evaluateStatus) 몫 — 화면은 받은 level 만 쓴다.
 *
 * 호출 흐름:
 *  - 대시보드 상태 한 줄(D1) → useStatus() → overall 로 점 색, level!=ok 항목의 statusReasonKey 문구, fix 로 이동.
 *  - 설정 한 장(C1, features/settings/SettingsSheet) → useStatus({ keepLastOnError: true }), findStatusItem·statusReasonKey.
 */
import { putView, readView, viewKey } from '../stores/view-store';
import { sharedRead } from './shared-read';
import { useCallback, useRef, useState } from 'react';
import { useScreenEffect } from './screen-visible';

// ── 타입 ──────────────────────────────────────────────────────────────────────
export type StatusLevel = 'ok' | 'warn' | 'error';
export type StatusItemId = 'version' | 'hooks' | 'proxy' | 'disk' | 'config' | 'graph' | 'limits';

export interface VersionStatusDetail {
  runningVersion?: string;
  latestTag?: string | null;
  checkStatus?: string;
  lastCheckedAt?: number | null;
  restartRequired?: boolean;
  updateChannel?: string;
  /** 업데이트하면 실행될 버전(server status/evaluate.ts detail.updateVersion). 설정 버전 줄 설명 칸. */
  updateVersion?: string | null;
}
export interface HooksStatusDetail {
  lastEventAt?: number | null;
  registered?: number;
  profileEventCount?: number;
  missingProfileEvents?: string[];
  missingFiles?: string[];
}
export interface ProxyStatusDetail {
  lastRequestAt?: number | null;
  bypassedSessions?: number;
  windowSeconds?: number;
  shell?: string | null;
}
export interface DiskStatusDetail {
  freeBytes?: number | null;
  warnBytes?: number;
  criticalBytes?: number;
}
export interface ConfigStatusDetail {
  path?: string;
  error?: string | null;
  /** 적혀 있지만 쓰이지 않는 키(지운 키·오타) — 판정은 바꾸지 않는다. 예전 서버에는 없다. */
  ignoredKeys?: string[];
}
/** 관계 그래프(P2) — client failed 또는 circuit OPEN 이면 unreadable. 4.17 전 서버에는 이 항목이 없다. */
export interface GraphStatusDetail {
  client?: string;
  error?: string | null;
  circuit?: string;
}

/** 구독 한도(F04) — 창 값은 /api/usage/limits 와 같은 모양(리셋이 지난 창은 null). 4.17 전 서버에는 이 항목이 없다. */
export interface LimitsStatusDetail {
  five_hour?: { used_percentage: number; resets_at: number; status: string | null } | null;
  seven_day?: { used_percentage: number; resets_at: number; status: string | null } | null;
  /** 창 값이 null 인 이유(5.1) — reset: 리셋이 지나 다음 응답 때 새 값 · absent: 이 한도가 없는 계정. 옛 서버에는 없다. */
  window_state?: { five_hour: 'ok' | 'reset' | 'absent'; seven_day: 'ok' | 'reset' | 'absent' } | null;
  /** 이 속도면 5시간 창을 다 쓰는 시각. 옛 서버에는 없다. */
  five_hour_full_at?: number | null;
  observed_at?: number | null;
  count_429_1h?: number;
  last_429_at?: number | null;
}

interface DetailById {
  version: VersionStatusDetail;
  hooks: HooksStatusDetail;
  proxy: ProxyStatusDetail;
  disk: DiskStatusDetail;
  config: ConfigStatusDetail;
  graph: GraphStatusDetail;
  limits: LimitsStatusDetail;
}

/** 항목 1개. reason 은 서버가 주는 코드(문구 아님) — 화면이 statusReasonKey 로 문구를 찾는다. */
export interface StatusItem<Id extends StatusItemId = StatusItemId> {
  id: Id;
  level: StatusLevel;
  reason: string;
  /** 고치는 곳 `<화면>#<구역>`. null 이면 고칠 버튼 없음. */
  fix: string | null;
  detail: DetailById[Id];
}

export interface StatusPayload {
  /** 항목 중 가장 나쁜 level. */
  overall: StatusLevel;
  /** 서버 판정 시각(unix ms). */
  checkedAt: number;
  /** 서버가 기록을 읽지 못했다 — 마지막 시각이 없어도 「기록 없음」이 아니다. */
  recordsUnread?: boolean;
  /**
   * 오늘(서버 로컬 자정 이후) 요약 — 대시보드 한 줄 '오늘 세션 N개'(메인 결정 2026-12-09).
   * 이 필드가 없는 옛 서버면 null — 화면은 그 칸을 숨긴다.
   */
  today: { sessions: number } | null;
  /**
   * 서버가 꺼져 있어 수집하지 못한 최근 구간(unix ms) — 다시 켜진 지 24시간 안의 것만(B3).
   * 없거나 이 필드가 없는 옛 서버면 null.
   */
  gap: { from: number; to: number } | null;
  items: StatusItem[];
  /**
   * 수집기 자기 진단(4.17 F11) — 설정 진단 칸에만 그린다. overall·상단 줄에 넣지 않는다(서버 status/diagnostics.ts).
   * parseStatus 는 늘 배열을 채운다(옛 서버면 빈 배열). 직접 만든 값(테스트 픽스처)은 빠질 수 있어 선택 칸 — 읽는 쪽은 `?? []`.
   */
  diagnostics?: DiagnosticItem[];
}

export type DiagnosticId = 'api-errors' | 'limit-headers' | 'cleanup';

export interface DiagnosticItem {
  id: DiagnosticId;
  level: StatusLevel;
  reason: string;
  detail: Record<string, unknown>;
}

const LEVELS: ReadonlySet<string> = new Set(['ok', 'warn', 'error']);
const IDS: ReadonlySet<string> = new Set(['version', 'hooks', 'proxy', 'disk', 'config', 'graph', 'limits']);
const DIAGNOSTIC_IDS: ReadonlySet<string> = new Set(['api-errors', 'limit-headers', 'cleanup']);

/** data.diagnostics → 진단 항목. 모르는 id·이상한 level 은 버리고, 배열이 아니면 빈 배열(옛 서버). */
function parseDiagnostics(raw: unknown): DiagnosticItem[] {
  if (!Array.isArray(raw)) return [];
  const out: DiagnosticItem[] = [];
  for (const it of raw as Array<Record<string, unknown>>) {
    if (!it || typeof it !== 'object') continue;
    if (typeof it.id !== 'string' || !DIAGNOSTIC_IDS.has(it.id)) continue;
    if (typeof it.level !== 'string' || !LEVELS.has(it.level)) continue;
    out.push({
      id: it.id as DiagnosticId,
      level: it.level as StatusLevel,
      reason: typeof it.reason === 'string' ? it.reason : '',
      detail: it.detail && typeof it.detail === 'object' ? (it.detail as Record<string, unknown>) : {},
    });
  }
  return out;
}

// ── 순수 함수 ─────────────────────────────────────────────────────────────────
/** 응답 data → StatusPayload. 모양이 틀리면 null, 모르는 id·이상한 level 항목은 버린다. */
export function parseStatus(raw: unknown): StatusPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { overall?: unknown; checkedAt?: unknown; items?: unknown };
  if (typeof r.overall !== 'string' || !LEVELS.has(r.overall)) return null;
  if (!Array.isArray(r.items)) return null;
  const items: StatusItem[] = [];
  for (const it of r.items as Array<Record<string, unknown>>) {
    if (!it || typeof it !== 'object') continue;
    if (typeof it.id !== 'string' || !IDS.has(it.id)) continue;
    if (typeof it.level !== 'string' || !LEVELS.has(it.level)) continue;
    items.push({
      id: it.id as StatusItemId,
      level: it.level as StatusLevel,
      reason: typeof it.reason === 'string' ? it.reason : '',
      fix: typeof it.fix === 'string' ? it.fix : null,
      detail: (it.detail && typeof it.detail === 'object' ? it.detail : {}) as DetailById[StatusItemId],
    });
  }
  const today = (r as { today?: { sessions?: unknown } }).today;
  const gap = (r as { gap?: { from?: unknown; to?: unknown } | null }).gap;
  return {
    overall: r.overall as StatusLevel,
    checkedAt: typeof r.checkedAt === 'number' ? r.checkedAt : 0,
    recordsUnread: (r as { recordsUnread?: unknown }).recordsUnread === true,
    today: today && typeof today.sessions === 'number' ? { sessions: today.sessions } : null,
    gap:
      gap && typeof gap.from === 'number' && typeof gap.to === 'number' && gap.to >= gap.from
        ? { from: gap.from, to: gap.to }
        : null,
    items,
    diagnostics: parseDiagnostics((r as { diagnostics?: unknown }).diagnostics),
  };
}

/** id 로 항목 찾기(타입 좁힘). payload 가 없거나 항목이 없으면 null. */
export function findStatusItem<Id extends StatusItemId>(
  payload: StatusPayload | null | undefined,
  id: Id,
): StatusItem<Id> | null {
  const found = payload?.items.find((i) => i.id === id);
  return (found as StatusItem<Id> | undefined) ?? null;
}

/**
 * 서버가 받은 기록이 아직 하나도 없나(시작하기 상태) — 훅 마지막 수신·프록시 마지막 요청이 둘 다 없다.
 * 두 항목이 없는 옛 서버거나, 상태나 기록을 못 읽었으면 판정 근거가 없어 false.
 * 쓰는 곳: 시작하기 보일 조건(features/getting-started), 업데이트 자동 창 보류(features/update use-update-flow).
 */
export function hasNoRecordsYet(payload: StatusPayload | null | undefined): boolean {
  const hooks = findStatusItem(payload, 'hooks');
  const proxy = findStatusItem(payload, 'proxy');
  if (!hooks || !proxy || payload?.recordsUnread) return false;
  return hooks.detail.lastEventAt == null && proxy.detail.lastRequestAt == null;
}

/** 고치는 곳 키 해석 — 'settings#hooks' → { screen:'settings', section:'hooks' }. 형식이 틀리면 null. */
export function parseFixKey(fix: string | null | undefined): { screen: string; section: string } | null {
  if (!fix) return null;
  const m = /^([a-z][a-z0-9-]*)#([a-z][a-z0-9-]*)$/.exec(fix);
  return m ? { screen: m[1], section: m[2] } : null;
}

/** reason → 화면 문구 키 `ui:status.<id>.<reason>`(4개 언어 문구는 각 화면 담당이 locales 에 둔다). */
export function statusReasonKey(item: Pick<StatusItem, 'id' | 'reason'>): string {
  return `ui:status.${item.id}.${item.reason}`;
}

// ── 읽기 ──────────────────────────────────────────────────────────────────────
const STATUS_PATH = '/api/status';
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_INTERVAL_MS = 60_000;

/**
 * GET /api/status → StatusPayload. 실패(HTTP 오류·!success·형식 오류·abort)는 null.
 * @param fresh 서버 10초 캐시를 건너뛰고 새로 판정(?fresh=1) — 사용자가 [다시 확인] 을 눌렀을 때.
 */
export function fetchStatus(signal?: AbortSignal, fresh = false): Promise<StatusPayload | null> {
  return fresh ? readStatus(`${STATUS_PATH}?fresh=1`, signal) : sharedStatus(STATUS_PATH, signal);
}

const sharedStatus = sharedRead(readStatus);

async function readStatus(url: string, signal?: AbortSignal): Promise<StatusPayload | null> {
  try {
    const timeout = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
    const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: unknown };
    if (!json.success) return null;
    return parseStatus(json.data);
  } catch {
    return null;
  }
}

export interface StatusState {
  data: StatusPayload | null;
  /** 첫 응답 전까지 true. */
  loading: boolean;
  /** 마지막 읽기가 실패했다 — data 가 있으면 그것은 지난 값이다. */
  failed: boolean;
  /** 바로 다시 읽기(예: 설정을 고친 직후). fresh 면 서버 캐시도 건너뛴다([다시 확인]). */
  refresh: (opts?: { fresh?: boolean }) => void;
}

export interface UseStatusOptions {
  /** 주기(ms). 기본 60초, 0 이하면 주기 없이 진입·포커스 때만. */
  intervalMs?: number;
  /**
   * 다시 읽다 실패하면 이전 값을 그대로 둔다(기본 false — 실패하면 data=null).
   * 설정 한 장은 줄이 깜빡이며 사라지지 않게 true 로 쓴다. 첫 읽기 실패는 어느 쪽이든 null.
   */
  keepLastOnError?: boolean;
}

const REFRESH_EVENT = 'spyglass:status-refresh';
/** 마지막으로 받은 상태를 두는 자리(stores/view-store). */
export const STATUS_VIEW = viewKey('status');

/**
 * 화면 곳곳의 useStatus 를 모두 서버 캐시 없이(fresh) 바로 다시 읽게 한다.
 * 첫 기록이 들어온 순간(시작하기 → 홈)에 쓴다 — 상단 줄이 60초 주기·서버 10초 캐시 때문에
 * 띠 '첫 기록이 들어왔습니다' 옆에서 '첫 기록 대기' 로 남지 않게(F07 고친 뒤 확인 F3).
 */
export function requestStatusRefresh(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(REFRESH_EVENT));
}

/** 상태 API 읽기 훅 — 진입·창 포커스·주기·requestStatusRefresh 때 다시 읽는다. 겹친 요청은 앞의 것을 취소한다. */
export function useStatus(options: UseStatusOptions = {}): StatusState {
  const { intervalMs = DEFAULT_INTERVAL_MS, keepLastOnError = false } = options;
  // 화면을 다시 열면 지난 상태부터 보이고 바로 다시 읽는다.
  const [data, setData] = useState<StatusPayload | null>(() => (readView(STATUS_VIEW)?.value as StatusPayload | undefined) ?? null);
  const [loading, setLoading] = useState(data === null);
  const [failed, setFailed] = useState(false);
  const loadRef = useRef<(fresh?: boolean) => void>(() => {});

  useScreenEffect(() => {
    let inflight: AbortController | null = null;
    let cancelled = false;
    const load = (fresh = false): void => {
      inflight?.abort();
      const ctrl = new AbortController();
      inflight = ctrl;
      void fetchStatus(ctrl.signal, fresh).then((next) => {
        if (cancelled || ctrl.signal.aborted) return;
        if (next !== null) putView(STATUS_VIEW, next);
        setData((prev) => (next === null && keepLastOnError ? prev : next));
        setFailed(next === null);
        setLoading(false);
      });
    };
    loadRef.current = load;
    load();
    const onFocus = (): void => load();
    const onRefresh = (): void => load(true);
    window.addEventListener('focus', onFocus);
    window.addEventListener(REFRESH_EVENT, onRefresh);
    const timer = intervalMs > 0 ? setInterval(() => load(), intervalMs) : null;
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener(REFRESH_EVENT, onRefresh);
      if (timer) clearInterval(timer);
      inflight?.abort();
    };
  }, [intervalMs, keepLastOnError]);

  const refresh = useCallback((opts?: { fresh?: boolean }) => loadRef.current(opts?.fresh === true), []);
  return { data, loading, failed, refresh };
}
