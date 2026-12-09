/**
 * lib/privacy-mask.ts — 화면 공유·캡처용 "가리기" 상태 (ux-clarity E4)
 *
 * 책임:
 *  - 켜짐/꺼짐 하나만 브라우저 localStorage 에 둔다(설정 파일 키·옵션이 아니라 화면 상태 — 내재화 원칙).
 *  - 켜지면 <html data-privacy-mask> 를 붙인다. 실제로 흐리는 일은 CSS(assets/css/state.css "가리기" 절)가 한다.
 *    화면 컴포넌트를 하나씩 고치지 않아도 되고, 새 화면은 그 CSS 목록에 클래스만 더하면 된다.
 *  - 저장소가 막힌 환경(사생활 보호 창 등)에서도 예외 없이 동작한다 — 읽기는 꺼짐, 켜기는 지금 화면에만.
 *  - 같은 브라우저의 다른 탭과 storage 이벤트로 상태를 맞춘다.
 *
 * 의존성: react(useSyncExternalStore·useEffect), 브라우저 localStorage·document.
 *
 * 호출 흐름: AppRail → PrivacyMaskButton → usePrivacyMask() → setPrivacyMask(on)
 *   → localStorage 저장 + applyPrivacyMaskAttr(on) + 구독자 알림 → 버튼 aria-pressed 갱신.
 */
import { useEffect, useSyncExternalStore } from 'react';

export const PRIVACY_MASK_STORAGE_KEY = 'spyglass.privacy-mask';
export const PRIVACY_MASK_ATTR = 'data-privacy-mask';

const listeners = new Set<() => void>();
/** 저장소에 못 쓸 때의 현재 값(지금 탭에서만 유지). null 이면 저장소 값을 따른다. */
let memoryValue: boolean | null = null;

function storage(): Storage | null {
  try {
    return (globalThis as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** 저장된 상태. 저장소가 없거나 막혔으면 이 탭에서 정한 값, 그것도 없으면 꺼짐. */
export function readPrivacyMask(): boolean {
  try {
    const v = storage()?.getItem(PRIVACY_MASK_STORAGE_KEY);
    if (v != null) return v === '1';
  } catch {
    // 저장소 접근 거부 — 아래 메모리 값으로.
  }
  return memoryValue ?? false;
}

/** <html> 표시를 상태에 맞춘다. DOM 이 없으면(SSR·테스트 일부) 아무것도 하지 않는다. */
export function applyPrivacyMaskAttr(on: boolean): void {
  const root = (globalThis as { document?: Document }).document?.documentElement;
  if (!root) return;
  if (on) root.setAttribute(PRIVACY_MASK_ATTR, '');
  else root.removeAttribute(PRIVACY_MASK_ATTR);
}

/** 켜고 끈다 — 저장(실패해도 진행) + <html> 표시 + 구독자 알림. */
export function setPrivacyMask(on: boolean): void {
  memoryValue = on;
  try {
    const s = storage();
    if (on) s?.setItem(PRIVACY_MASK_STORAGE_KEY, '1');
    else s?.removeItem(PRIVACY_MASK_STORAGE_KEY);
  } catch {
    // 저장 실패 — 이 탭에서만 유지(memoryValue).
  }
  applyPrivacyMaskAttr(on);
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // 다른 탭에서 바뀐 값 — 이 키만 본다(clear() 는 key=null).
  const onStorage = (e: StorageEvent): void => {
    if (e.key === PRIVACY_MASK_STORAGE_KEY || e.key === null) {
      memoryValue = null;
      listener();
    }
  };
  const win = (globalThis as { window?: Window }).window;
  win?.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    win?.removeEventListener('storage', onStorage);
  };
}

/** 가리기 상태 훅 — [켜짐 여부, 켜고 끄기]. 상태가 바뀌면(다른 탭 포함) <html> 표시도 맞춘다. */
export function usePrivacyMask(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribe, readPrivacyMask, () => false);
  // 다른 탭에서 바뀐 값을 <html> 에 반영. useLayoutEffect 는 서버 렌더(테스트의 renderToStaticMarkup)에서 경고가 나서 쓰지 않는다.
  useEffect(() => applyPrivacyMaskAttr(on), [on]);
  return [on, setPrivacyMask];
}

// 모듈을 불러오는 즉시(첫 그리기 전) 저장된 상태를 적용 — 켜진 채 다시 열 때 원문이 한 번 보였다 가려지는 것을 막는다.
applyPrivacyMaskAttr(readPrivacyMask());
