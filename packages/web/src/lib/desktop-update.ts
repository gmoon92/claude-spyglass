/**
 * lib/desktop-update.ts — 데스크톱 앱 안에서 앱의 업데이트 다리(window.electronAPI.update)를 쓴다.
 *
 * 책임:
 *  - getState / onState: 앱이 보내는 업데이트 상태. 새 모양은 @spyglass/types UpdateInfo, 옛 앱은 {available, version, installing}.
 *    화면은 해석하지 않고 그대로 넘긴다 — 판정은 features/update/update-model mergeDesktop 한 곳.
 *  - apply: [지금 업데이트](앱이 설치하고 다시 연다).
 *  - onFound: 메뉴의 「업데이트 확인…」을 눌렀는데 새 버전이 없을 때의 결과. 5.9 전의 앱엔 없다.
 *  - onOpenDialog: 앱 알림·메뉴·앱 배지가 안내를 열 때(IPC update:open-dialog, update-flow-plan 5-1). 옛 앱엔 없다.
 *
 * 브라우저(앱 밖)에서는 다리가 없어 state null, inApp false.
 * 호출 흐름: features/update/use-update-flow → useDesktopUpdate.
 */
import { useCallback, useEffect, useState } from 'react';

/** 메뉴에서 직접 확인한 결과. not-ready: 새 버전은 있는데 아직 설치할 수 없다. */
export interface UpdateFound { kind: 'latest' | 'not-ready' | 'failed'; version: string | null }

interface DesktopUpdateBridge {
  getState: () => Promise<unknown>;
  apply: () => Promise<boolean>;
  onState: (cb: (s: unknown) => void) => () => void;
  onOpenDialog?: (cb: () => void) => () => void;
  onFound?: (cb: (found: UpdateFound) => void) => () => void;
}

/** 데스크톱 앱 안이면 업데이트 다리, 아니면 null. */
export function getDesktopUpdateBridge(): DesktopUpdateBridge | null {
  if (typeof window === 'undefined') return null;
  const api = (window as unknown as { electronAPI?: { update?: Partial<DesktopUpdateBridge> } }).electronAPI;
  const u = api?.update;
  return u && typeof u.getState === 'function' && typeof u.apply === 'function' && typeof u.onState === 'function'
    ? (u as DesktopUpdateBridge)
    : null;
}

export interface UseDesktopUpdateResult {
  /** 앱이 보낸 상태(해석 전). 앱 밖·아직 못 받음이면 null. */
  state: unknown;
  /** 데스크톱 앱 안인가. */
  inApp: boolean;
  apply: () => void;
}

/** 둘 다 바뀌면 다시 구독하므로 호출처가 안정 참조로 준다. */
export function useDesktopUpdate(onOpenDialog?: () => void, onFound?: (found: UpdateFound) => void): UseDesktopUpdateResult {
  const [state, setState] = useState<unknown>(null);
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    const bridge = getDesktopUpdateBridge();
    if (!bridge) return undefined;
    setInApp(true);
    let alive = true;
    bridge.getState().then((s) => { if (alive) setState(s ?? null); }, () => {});
    const off = bridge.onState((s) => { if (alive) setState(s ?? null); });
    const offOpen = onOpenDialog && typeof bridge.onOpenDialog === 'function' ? bridge.onOpenDialog(onOpenDialog) : undefined;
    const offFound = onFound && typeof bridge.onFound === 'function' ? bridge.onFound(onFound) : undefined;
    return () => { alive = false; off(); offOpen?.(); offFound?.(); };
  }, [onOpenDialog, onFound]);
  const apply = useCallback(() => { void getDesktopUpdateBridge()?.apply().catch(() => {}); }, []);
  return { state, inApp, apply };
}
