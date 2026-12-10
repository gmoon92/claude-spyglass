/**
 * features/settings/graph-api.ts — Graph DB / SQLite / Proxy fetch 핸들러 (P2-07)
 *
 * 원본: settings-view.js 의 graph/sqlite/proxy 섹션 *네트워크 부* 만 추출(hooks-api.ts 와 동일 정책).
 *   - graph : graph-db/status fetch + Ladybug 자동 설치 SSE(:904-1003). 모드 전환(graph/mode)은
 *             제거됨 — 그래프는 항상 켜진 상태로 고정(v4.3.x).
 *   - sqlite: sqlite/info fetch(:1072)
 *   - proxy : renderProxySection snippet+status 병렬(:1176) / onProxyInstall(:1353) /
 *             onProxyRestore(:1425)
 *
 * 계약(원본 1:1):
 *   - 응답 envelope `{ success, data?, error? }`. success=false → Error throw.
 *   - GET 류는 AbortSignal 수용 — sub-tab 전환/언마운트 cleanup(§5.1, hooks-api 동일).
 *   - Ladybug 설치만 POST 응답 스트림(SSE) — P4-04 useSSE(EventSource)와 다른 메커니즘(§5.3).
 *     consumeInstallStream 으로 reader 루프를 분리해 mock reader 로 단위 테스트 가능.
 */

import { ApiError } from './hooks-api';
import type { StorageUsage } from './storage-logic';
import type {
  HookUndoPoint,
  InstallEvent,
  InstallResult,
  LadybugStatus,
  ProxyInstallResult,
  ProxyPreviewData,
  ProxyShell,
  ProxyStatus,
  SqliteInfo,
} from './types';

/** 응답 envelope 공통 형태(hooks-api.ts Envelope 와 동일 — SSoT 의도상 재선언 최소화). */
interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

/** envelope 검사 후 data 추출 — success=false 면 throw(원본 :708,1073,1180). */
async function unwrap<T>(res: Response, fallbackMsg: string): Promise<T> {
  const json = (await res.json()) as Envelope<T>;
  if (!json.success) {
    // 409 settings-changed 같은 이유를 화면이 가를 수 있게 ApiError 로(hooks-api 와 같은 형태).
    const reason = (json.data as { reason?: unknown } | undefined)?.reason;
    throw new ApiError(json.error || fallbackMsg, res.status, typeof reason === 'string' ? reason : undefined);
  }
  return json.data as T;
}

// ── Graph DB ───────────────────────────────────────────────────────────────

/** GET /api/settings/graph-db/status — Ladybug 설치 상태(원본 :704). */
export async function fetchGraphDbStatus(signal?: AbortSignal): Promise<LadybugStatus> {
  const res = await fetch('/api/settings/graph-db/status', signal ? { signal } : undefined);
  return unwrap<LadybugStatus>(res, 'graph-db status failed');
}

// ── Ladybug 설치 SSE (POST 응답 스트림, §5.3) ─────────────────────────────────

/**
 * SSE 메시지 버퍼 파서 — `\n\n` 구분 메시지에서 `data:` 라인만 모아 JSON.parse(원본 :953-962).
 * 순수함수(I/O 없음) — 부분 메시지를 위해 잔여 버퍼를 반환한다.
 *
 * @returns { events, rest } — 완성된 이벤트 배열 + 다음 chunk 와 합칠 잔여 문자열.
 */
export function parseSseBuffer(buf: string): { events: InstallEvent[]; rest: string } {
  const events: InstallEvent[] = [];
  let rest = buf;
  let sepIdx: number;
  while ((sepIdx = rest.indexOf('\n\n')) !== -1) {
    const raw = rest.slice(0, sepIdx);
    rest = rest.slice(sepIdx + 2);
    // `data:` 로 시작하지 않는 라인(`: ping` heartbeat 등)은 무시(원본 :956-959).
    const dataLines = raw.split('\n').filter((l) => l.startsWith('data:'));
    if (!dataLines.length) continue;
    const json = dataLines.map((l) => l.slice(5).trimStart()).join('\n');
    try {
      events.push(JSON.parse(json) as InstallEvent);
    } catch {
      // 손상 메시지는 스킵(원본 :962 try/catch continue).
    }
  }
  return { events, rest };
}

/**
 * reader 루프 — SSE 스트림을 읽어 각 InstallEvent 를 onEvent 로 통지(원본 :944-973).
 * fetch 와 분리해 mock reader 로 단위 테스트 가능. 디코딩은 TextDecoder(stream:true).
 */
export async function consumeInstallStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onEvent: (event: InstallEvent) => void,
): Promise<void> {
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const { events, rest } = parseSseBuffer(buf);
    buf = rest;
    for (const evt of events) onEvent(evt);
  }
}

/**
 * POST /api/settings/graph-db/install — SSE 설치 스트림 시작 + 이벤트 통지(원본 onLadybugInstall :904).
 *   done 이벤트의 result 를 반환(없으면 null). AbortSignal 로 취소(§5.3 신계약 — 원본은 가드 없음).
 *
 * @param strategy 'auto'|'brew'|'npm' — 백엔드가 선택(원본 buildLadybugCardHtml :874 data-ladybug-install).
 * @param onEvent  start/stdout/stderr/done 라인 단위 통지(UI 스트림 표시).
 */
export async function ladybugInstallStream(
  strategy: string,
  onEvent: (event: InstallEvent) => void,
  signal?: AbortSignal,
): Promise<InstallResult | null> {
  const res = await fetch('/api/settings/graph-db/install', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify({ strategy }),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

  let finalResult: InstallResult | null = null;
  await consumeInstallStream(res.body.getReader(), (evt) => {
    if (evt.type === 'done') finalResult = evt.result;
    onEvent(evt);
  });
  return finalResult;
}

// ── SQLite ───────────────────────────────────────────────────────────────────

/** GET /api/settings/sqlite/info — DB 파일 + 마이그레이션 + CLI(원본 :1072). */
/**
 * POST /api/settings/graph-db/restart — 관계 그래프 [다시 시작]: 회로를 닫고 동기화 워커를 다시 돌린다(cursor 유지).
 * 응답은 다시 시작한 뒤의 상태 — 아직 멈춰 있으면 호출자가 실패 한 줄로 보인다.
 */
export async function graphRestart(): Promise<{ running: boolean; circuitState: string }> {
  const res = await fetch('/api/settings/graph-db/restart', { method: 'POST' });
  const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string; data?: { running?: unknown; circuitState?: unknown } } | null;
  if (!res.ok || !json?.success || !json.data) throw new Error(json?.error ?? `HTTP ${res.status}`);
  return { running: json.data.running === true, circuitState: String(json.data.circuitState) };
}

export async function fetchSqliteInfo(signal?: AbortSignal): Promise<SqliteInfo> {
  const res = await fetch('/api/settings/sqlite/info', signal ? { signal } : undefined);
  return unwrap<SqliteInfo>(res, 'sqlite info failed');
}

// ── 저장 공간(4.17 F30) ─────────────────────────────────────────────────────

/** GET /api/settings/storage — 항목별 크기·압축 절약·디스크 여유·하루 증가·마지막 정리(server runtime/storage-usage.ts). */
export async function fetchStorageUsage(signal?: AbortSignal): Promise<StorageUsage> {
  const res = await fetch('/api/settings/storage', signal ? { signal } : undefined);
  return unwrap<StorageUsage>(res, 'storage usage failed');
}

// ── Proxy ──────────────────────────────────────────────────────────────────

/** GET /api/settings/proxy/status?shell= — 설치 상태(원본 :1178). 'auto' 그대로 전달. */
export async function fetchProxyStatus(shell: ProxyShell, signal?: AbortSignal): Promise<ProxyStatus> {
  const res = await fetch(
    `/api/settings/proxy/status?shell=${encodeURIComponent(shell)}`,
    signal ? { signal } : undefined,
  );
  return unwrap<ProxyStatus>(res, 'proxy status failed');
}

/** POST /api/settings/proxy/install — 셸 프로필 자동 등록(원본 :1353). body { shell }. */
export async function proxyInstall(shell: ProxyShell, fingerprint?: string): Promise<ProxyInstallResult> {
  const res = await fetch('/api/settings/proxy/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ shell, fingerprint }),
  });
  return unwrap<ProxyInstallResult>(res, 'install failed');
}

/** GET /api/settings/proxy/preview — 셸 프로필에서 바뀌는 줄(파일은 그대로). */
export async function proxyPreview(shell: ProxyShell): Promise<ProxyPreviewData> {
  const res = await fetch(`/api/settings/proxy/preview?shell=${shell}`);
  return unwrap<ProxyPreviewData>(res, 'proxy preview failed');
}

/** GET /api/settings/proxy/undo — 설정 화면 [프록시 설치 되돌리기] 지점. 없으면 null. */
export async function fetchProxyUndo(signal?: AbortSignal): Promise<HookUndoPoint | null> {
  const res = await fetch('/api/settings/proxy/undo?shell=auto', signal ? { signal } : undefined);
  return (await unwrap<{ undo: HookUndoPoint | null }>(res, 'proxy undo point failed')).undo;
}

/** POST /api/settings/proxy/restore — 설치 전 백업으로 되돌린다(지금 파일은 서버가 따로 백업). */
export async function proxyRestore(backupPath: string): Promise<{ restoredFrom: string | null; preRestoreBackup: string | null }> {
  const res = await fetch('/api/settings/proxy/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ backupPath, shell: 'auto' }),
  });
  return unwrap(res, 'proxy restore failed');
}

