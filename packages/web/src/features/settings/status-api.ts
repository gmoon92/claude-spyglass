/**
 * features/settings/status-api.ts — GET /api/status 응답 타입과 조회 훅 (임시)
 *
 * 임시 파일: 같은 API 를 대시보드 한 줄(D1)도 쓰므로 타입·훅의 단일 출처는 lib/status-api.ts 다.
 *   그 파일이 main 에 들어오면 이 파일을 지우고 그쪽을 import 한다. 그때까지 설정 화면만 이 파일을 쓴다.
 *
 * 계약: 서버는 문구를 주지 않고 id·level·reason 만 준다. 화면은 id 로 항목을 찾고 모르는 id 는 무시한다.
 *   items 순서·id 는 version·hooks·proxy·disk·config 로 고정, overall 은 가장 나쁜 level.
 *
 * 다시 읽는 시점: 화면 진입, 창 포커스, 60초마다, 고치기 직후(refetch). 다시 읽는 동안에도 이전 값을 유지해
 *   줄이 깜빡이지 않게 한다.
 *
 * @module features/settings/status-api
 */
import { useCallback, useEffect, useState } from 'react';

export type StatusLevel = 'ok' | 'warn' | 'error';
export type StatusItemId = 'version' | 'hooks' | 'proxy' | 'disk' | 'config';

export interface VersionDetail {
  runningVersion: string;
  latestTag: string | null;
  checkStatus: string;
  lastCheckedAt: number | null;
  restartRequired: boolean;
  updateChannel: string;
}
export interface HooksDetail {
  lastEventAt: number | null;
  registered: number;
  profileEventCount: number;
  missingProfileEvents: string[];
  missingFiles: string[];
}
export interface ProxyDetail {
  lastRequestAt: number | null;
  bypassedSessions: number;
  windowSeconds: number;
  shell: string;
}
export interface DiskDetail {
  freeBytes: number | null;
  warnBytes: number;
  criticalBytes: number;
}
export interface ConfigDetail {
  path: string;
  error: string | null;
}

interface ItemOf<I extends StatusItemId, D> {
  id: I;
  level: StatusLevel;
  reason: string;
  /** 고치는 곳 `<화면>#<구역>`. null 이면 고칠 버튼 없음. */
  fix: string | null;
  detail: D;
}

export type StatusItem =
  | ItemOf<'version', VersionDetail>
  | ItemOf<'hooks', HooksDetail>
  | ItemOf<'proxy', ProxyDetail>
  | ItemOf<'disk', DiskDetail>
  | ItemOf<'config', ConfigDetail>;

export interface StatusData {
  overall: StatusLevel;
  checkedAt: number;
  /** 로컬 자정 이후 활동한 세션 수(items 밖 메타). 세지 못하면 null. 설정 화면은 쓰지 않는다. */
  today?: { sessions: number | null };
  /** 모르는 id 가 섞여 올 수 있다 — findItem 으로만 꺼낸다. */
  items: Array<StatusItem | { id: string; level: StatusLevel; reason: string; fix: string | null; detail: unknown }>;
}

/** id 로 항목을 찾는다. 없거나 모르는 id 면 null. */
export function findItem<I extends StatusItemId>(data: StatusData | null, id: I): Extract<StatusItem, { id: I }> | null {
  const hit = data?.items.find((it) => it.id === id);
  return (hit as Extract<StatusItem, { id: I }> | undefined) ?? null;
}

export async function fetchStatus(signal?: AbortSignal): Promise<StatusData> {
  const res = await fetch('/api/status', signal ? { signal } : undefined);
  if (!res.ok) throw new Error(`status ${res.status}`);
  const json = (await res.json()) as { success: boolean; data?: StatusData; error?: string };
  if (!json.success || !json.data) throw new Error(json.error || 'status fetch failed');
  return json.data;
}

export const STATUS_REFRESH_MS = 60_000;

export interface StatusState {
  data: StatusData | null;
  error: string | null;
  refetch: () => void;
}

export function useStatus(fetcher: (signal: AbortSignal) => Promise<StatusData> = fetchStatus): StatusState {
  const [data, setData] = useState<StatusData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const refetch = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    const ctrl = new AbortController();
    fetcher(ctrl.signal).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (err) => {
        if (ctrl.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
      },
    );
    return () => ctrl.abort();
  }, [fetcher, nonce]);

  useEffect(() => {
    const timer = setInterval(refetch, STATUS_REFRESH_MS);
    window.addEventListener('focus', refetch);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refetch);
    };
  }, [refetch]);

  return { data, error, refetch };
}
