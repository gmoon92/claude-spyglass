/**
 * update-offer.js — 업데이트 제안 상태(순수, electron 무관). "알림 → 클릭해야 설치·재시작"(사용자 결정 2026-12-10).
 *
 * 책임:
 *   - 새 버전을 찾으면 제안만 기록한다(설치하지 않음). 설치·재시작은 사용자가 알림·메뉴·화면 버튼을 눌렀을 때만.
 *   - 같은 버전의 macOS 알림은 한 번만(shouldNotify) — 15분 주기 확인마다 알림이 쌓이지 않게.
 *   - 상태가 바뀌면 구독자(메뉴 다시 그리기·화면 IPC update:state)에 알린다.
 *   - updateMenuLabel·serverUpdateMenuLabel: 앱 메뉴 항목 문구(앱 업데이트 / 앱이 붙은 brew services 서버 맞추기).
 *
 * 의존성: desktop-text.js(메뉴 문구). 호출 흐름: auto-updater.js(offer.set / setInstalling) → main.js(subscribe → 메뉴·webContents.send).
 */

import { desktopText } from './desktop-text.js';

/** @typedef {{ version: string, html_url: string }} UpdateOffer */
/** @typedef {{ available: boolean, version: string | null, installing: boolean }} RendererUpdateState */

export function createUpdateOffer() {
  /** @type {UpdateOffer | null} */
  let offer = null;
  let installing = false;
  const notified = new Set();
  const listeners = new Set();

  /** @returns {RendererUpdateState} */
  const rendererState = () => ({ available: offer !== null, version: offer?.version ?? null, installing });
  const emit = () => { const s = rendererState(); for (const f of listeners) f(s); };

  return {
    /** @returns {UpdateOffer | null} */
    get: () => offer,
    rendererState,
    /** 새 제안 기록. 같은 버전이면 아무것도 하지 않고 false. */
    set(next) {
      if (offer && next && offer.version === next.version) return false;
      offer = next;
      emit();
      return true;
    },
    setInstalling(v) {
      if (installing === v) return;
      installing = v;
      emit();
    },
    /** 이 버전의 알림을 띄울 차례인가(버전마다 한 번). */
    shouldNotify(version) {
      if (notified.has(version)) return false;
      notified.add(version);
      return true;
    },
    /** @returns {() => void} 해제 함수 */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/**
 * 앱 메뉴 항목 문구. 제안이 없으면 null(항목 없음).
 * @param {UpdateOffer | null} offer
 * @param {string | null} [locale] app.getLocale()
 */
export function updateMenuLabel(offer, locale) {
  return offer ? desktopText(locale).menu.update(offer.version) : null;
}

/**
 * 앱이 붙은 brew services 서버를 앱과 같은 버전으로 맞추는 메뉴 항목 문구. offer.version 은 지금 서버 버전.
 * 서버를 다시 시작하면 그 서버를 쓰는 프록시 세션이 잠깐 끊기므로 앱 업데이트와 같이 누를 때만 한다.
 * @param {UpdateOffer | null} offer
 * @param {string | null} [locale] app.getLocale()
 */
export function serverUpdateMenuLabel(offer, locale) {
  return offer ? desktopText(locale).menu.server(offer.version) : null;
}
