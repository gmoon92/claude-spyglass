/**
 * lib/desktop-update.ts — 데스크톱 앱(Electron) 안에서 도는 화면의 업데이트 다리.
 *
 * 책임: 데스크톱 preload(packages/desktop/src/preload/preload.cjs)가 노출한 `window.electronAPI.update` 를 읽는다.
 *   - 앱이 업데이트를 제안했는지(available·version)·설치 중인지(installing)를 구독한다.
 *   - 사용자가 [업데이트] 를 누르면 apply() — 앱이 활성 세션 확인 → 설치 → 다시 시작한다.
 *   일반 브라우저에서는 다리가 없어 null(제안 없음)이다.
 *   사용자 결정(2026-12-10): 앱은 알림만 하고, 누를 때만 설치·다시 시작한다.
 *
 * 의존성: 없음(window 전역만). 호출 흐름: UpdateBadge·SettingsSheet → useDesktopUpdate → bridge.apply().
 *
 * @module lib/desktop-update
 */
import { useCallback, useEffect, useState } from 'react';

/** 앱이 화면에 보내는 업데이트 상태(desktop update-offer.js RendererUpdateState). */
export interface DesktopUpdateState {
  available: boolean;
  version: string | null;
  installing: boolean;
}

interface DesktopUpdateBridge {
  getState: () => Promise<DesktopUpdateState>;
  apply: () => Promise<boolean>;
  onState: (cb: (s: DesktopUpdateState) => void) => () => void;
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

function normalize(s: unknown): DesktopUpdateState | null {
  if (!s || typeof s !== 'object') return null;
  const o = s as Partial<DesktopUpdateState>;
  return { available: o.available === true, version: typeof o.version === 'string' ? o.version : null, installing: o.installing === true };
}

/**
 * 앱의 업데이트 상태와 적용 함수. 데스크톱 밖이면 state null, apply 는 아무것도 하지 않는다.
 */
export function useDesktopUpdate(): { state: DesktopUpdateState | null; apply: () => void } {
  const [state, setState] = useState<DesktopUpdateState | null>(null);
  useEffect(() => {
    const bridge = getDesktopUpdateBridge();
    if (!bridge) return undefined;
    let alive = true;
    bridge.getState().then((s) => { if (alive) setState(normalize(s)); }, () => {});
    const off = bridge.onState((s) => { if (alive) setState(normalize(s)); });
    return () => { alive = false; off(); };
  }, []);
  const apply = useCallback(() => { void getDesktopUpdateBridge()?.apply().catch(() => {}); }, []);
  return { state, apply };
}
