/**
 * features/settings/install-sources.ts — 연결을 살피고 고치는 데 쓰는 서버 호출과 기억
 *
 * 호출 흐름: SettingsSheet · use-install · SettingsScreen → 여기 → hooks-api · graph-api.
 */
import { fetchGraphDbStatus, fetchProxyStatus, fetchProxyUndo, fetchSqliteInfo, proxyPreview, proxyRestore } from './graph-api';
import { fetchDiag, fetchHookUndo, fetchLogs, hookPreview, hookRestore } from './hooks-api';
import type { DiagnosticSources } from './diagnostic-info';
import type { InstallKind } from './fix-actions';
import type { HookPreviewData, HookProfile, HookUndoPoint, ProxyPreviewData, ProxyShell } from './types';

export type DiagnosticBundle = Omit<DiagnosticSources, 'status'>;

/** 설정 API 묶음 — 하나가 실패해도 나머지는 쓴다. */
export async function fetchDiagnosticBundle(signal: AbortSignal): Promise<DiagnosticBundle> {
  const settle = <T,>(p: Promise<T>) => p.then((v) => v, () => null);
  const [diag, sqlite, ladybug, proxy, logs] = await Promise.all([
    settle(fetchDiag(signal)),
    settle(fetchSqliteInfo(signal)),
    settle(fetchGraphDbStatus(signal)),
    settle(fetchProxyStatus('auto', signal)),
    settle(fetchLogs(signal)),
  ]);
  return { diag, sqlite, ladybug, proxy, logs };
}

/** 설치 미리보기·되돌리기 서버 호출(훅·프록시) — 테스트에서 가짜로 바꾼다. */
export interface PreviewDeps {
  hookPreview: (profile: HookProfile) => Promise<HookPreviewData>;
  fetchHookUndo: (signal: AbortSignal) => Promise<HookUndoPoint | null>;
  hookRestore: (backupPath: string) => Promise<unknown>;
  proxyPreview: (shell: ProxyShell) => Promise<ProxyPreviewData>;
  fetchProxyUndo: (signal: AbortSignal) => Promise<HookUndoPoint | null>;
  proxyRestore: (backupPath: string) => Promise<unknown>;
}

export const defaultPreviewDeps: PreviewDeps = {
  hookPreview,
  fetchHookUndo,
  hookRestore,
  proxyPreview,
  fetchProxyUndo,
  proxyRestore,
};

/** 설치가 어느 파일을 고치는지 — 미리보기 칸을 정한다. 그래프 엔진 설치는 사용자 파일을 고치지 않아 미리보기 없음. */
export function touches(kind: InstallKind): { hooks: boolean; proxy: boolean } {
  return { hooks: kind === 'install-hooks' || kind === 'reinstall', proxy: kind === 'install-proxy' || kind === 'reinstall' };
}

/**
 * 옛 워크트리 훅만 지운 적용의 백업 경로 — 새로고침 뒤에도 그 지점이면 되돌리기 단추를 "옛 워크트리 훅 되돌리기" 로 부른다(C11 W3).
 * 서버 되돌리기 지점(hooks/undo)에는 무엇을 하다 만든 백업인지가 없다. 이 브라우저에서만 기억하는 편의값이라 못 읽으면 일반 이름.
 */
const RETIRED_BACKUP_STORAGE_KEY = 'spyglass.settings.retired-hook-backup';
export function readRetiredBackup(): string | null {
  try { return localStorage.getItem(RETIRED_BACKUP_STORAGE_KEY); } catch { return null; }
}
export function saveRetiredBackup(path: string): void {
  try { localStorage.setItem(RETIRED_BACKUP_STORAGE_KEY, path); } catch { /* 저장 못 해도 이번 화면에서는 맞다 */ }
}
