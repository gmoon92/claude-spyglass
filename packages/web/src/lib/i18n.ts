// lib/i18n.ts — react-i18next 정공법 i18n 인스턴스
//
// 목적: 레거시 전역 IIFE window.I18n(assets/js/i18n.js) + 어댑터 tt() 를 대체하는 React-반응형
//   i18n 기반. 언어 변경 시 window.location.reload() 없이 useTranslation 구독 컴포넌트가
//   선언적으로 재렌더된다.
//
// 순수 i18next 관용구(어댑터/호환 셸 제거 완료):
//   - 5개 namespace(common/request/badges/session/ui)를 ns 단위 lazy fetch 한다
//     (/locales/{lng}/{ns}.json). 부팅 시 고른 언어의 5개를 받고, 빠진 글을 채울 영어는 글이 선 뒤에 받는다.
//     커스텀 backend 는 fetch 실패를 빈 리소스로 graceful 폴백한다(오프라인/테스트 환경에서 changeLanguage
//     가 hang 하지 않도록 — i18next-http-backend 는 실패를 콜백 에러로 넘겨 jsdom 상대경로 fetch 시 행).
//   - 키는 `<ns>:<key>` colon 분리(i18next 기본 nsSeparator ':') — 예: t('ui:cache-panel.hit-rate.desc').
//     <key> 는 평평한 키 하나다(keySeparator:false) — 언어리소스 파일이 "한 줄에 키 하나" 라
//     'cache-panel.hit-rate.desc' 전체가 키 이름이다. 로더는 받은 JSON 을 flattenLocale 로 펴서 싣는다.
//     defaultNS='ui'(전체 호출의 ~94%)라 ui 키는 colon 없이도 해석되지만, 호출부는 명시 colon 을 쓴다.
//   - 보간은 i18next 기본 `{{var}}` double-brace(locales JSON 도 {{var}} 포맷).
//
// 언어 결정: resolveLang 우선순위(URL ?lang= → localStorage['spyglass:lang'] → navigator → 'ko').

import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { BackendModule, ReadCallback } from 'i18next';
import { flattenLocale } from './locale-flat';

/** 지원 언어 — 레거시 i18n.js SUPPORTED_LANGS 1:1. */
export const SUPPORTED_LANGS = ['ko', 'en', 'ja', 'zh'] as const;
/** namespace — /locales/{lng}/{ns}.json (colon 분리 키의 ns 파트). */
const NAMESPACES = ['common', 'request', 'badges', 'session', 'ui'] as const;
/** localStorage 언어 키 — 레거시 LS_KEY 1:1. */
export const LANG_STORAGE_KEY = 'spyglass:lang';

/** BCP-47 primary subtag → 지원 언어(ko-KR → ko). 미지원이면 null. 레거시 mapPrimaryTag 1:1. */
function mapPrimaryTag(tag: string): string | null {
  const primary = tag.split('-')[0]?.toLowerCase() ?? '';
  return (SUPPORTED_LANGS as readonly string[]).includes(primary) ? primary : null;
}

/** 처음 언어: 주소 → 고른 것 → 시스템 언어의 차례. 네 말이 하나도 없으면 영어다(packages/desktop 의 desktop-text.js knownTag 와 같은 답). */
export function resolveInitialLang(): string {
  if (typeof window === 'undefined') return 'ko';
  try {
    const urlLang = new URLSearchParams(window.location.search).get('lang');
    if (urlLang && (SUPPORTED_LANGS as readonly string[]).includes(urlLang)) return urlLang;
  } catch { /* SSR/스텁 안전 */ }
  try {
    const stored = window.localStorage?.getItem(LANG_STORAGE_KEY);
    if (stored && (SUPPORTED_LANGS as readonly string[]).includes(stored)) return stored;
  } catch { /* 시크릿 모드 */ }
  try {
    const navLangs = window.navigator?.languages || [window.navigator?.language];
    for (const tag of navLangs) {
      if (!tag) continue;
      const mapped = mapPrimaryTag(tag);
      if (mapped) return mapped;
    }
  } catch { /* navigator 부재 */ }
  return 'en';
}

/**
 * 문구 파일 주소. 서버가 문구를 5분 저장하라고 답해서, 값이 없으면 판을 올린 직후 옛 문구로 그려져
 *   새 열쇠가 이름 그대로 보인다. 값은 빌드만 넣는다(vite.config) — 개발 서버와 시험에는 없다.
 */
function localeUrl(language: string, namespace: string): string {
  const url = `/locales/${language}/${namespace}.json`;
  return typeof __LOCALE_VERSION__ === 'string' ? `${url}?v=${__LOCALE_VERSION__}` : url;
}

/** 받지 못한 언어 파일이 있었나. */
let lost = false;

/**
 * ns 단위 lazy fetch backend — /locales/{lng}/{ns}.json. fetch 실패는 빈 리소스({})로 graceful 폴백
 *   (오프라인/jsdom 상대경로 fetch 실패 시 callback(null,{})로 changeLanguage 정상 resolve — i18next-http-backend
 *   가 실패를 에러로 넘겨 hang 시키던 문제 회피). 정상 환경에선 ns JSON 을 그대로 로드.
 */
const lazyNsBackend: BackendModule = {
  type: 'backend',
  init: () => { /* 옵션 없음 */ },
  read(language: string, namespace: string, callback: ReadCallback): void {
    fetch(localeUrl(language, namespace))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      // 중첩 JSON 이 와도 평평한 키로 펴서 싣는다(keySeparator:false 와 짝).
      .then((data) => callback(null, flattenLocale(data)))
      .catch(() => { lost = true; callback(null, {}); });
  },
};

/**
 * 키 해석 옵션 — 앱 인스턴스와 검사 테스트(i18n-flat-keys.test.ts)가 같은 값을 쓴다.
 *   키 안의 '.' 은 경로가 아니라 키 이름의 일부(평평한 언어리소스). nsSeparator ':' 와 {{var}} 보간,
 *   복수형 접미사(_one/_other)는 i18next 기본 그대로.
 */
export const I18N_KEY_OPTIONS = {
  fallbackLng: 'en',
  supportedLngs: SUPPORTED_LANGS as unknown as string[],
  ns: NAMESPACES as unknown as string[],
  defaultNS: 'ui',
  keySeparator: false,
  interpolation: { escapeValue: false },
  returnNull: false,
} as const;

/** 빠진 글이 영어로 채워졌다는 신호. 글을 그린 곳이 languageChanged 와 함께 듣는다. */
const GAPS_FILLED = 'gapsFilled';
/** 글이 선 뒤 영어를 받기까지. 손이 비는 때(requestIdleCallback)는 글꼴이나 첫 답을 기다리는 동안에도 와서, 영어가 첫 화면의 물음보다 먼저 나갈 수 있다. */
const ENGLISH_WAIT_MS = 2000;
/** 지금 언어에서 키 이름 그대로 나간 글이 있었나. */
let missed = false;

/** 영어까지 기다리면 첫 글이 그만큼 늦는다. 빠진 글이 나간 적이 있을 때만 다시 그린다. */
async function fillGaps(): Promise<void> {
  // loadLanguages 로 받으면 그 사이 다른 말로 바꿀 때 영어까지 기다린다.
  await new Promise<void>((done) => { i18next.services.backendConnector.load([I18N_KEY_OPTIONS.fallbackLng], NAMESPACES, () => done()); });
  i18next.options.fallbackLng = I18N_KEY_OPTIONS.fallbackLng;
  if (missed) i18next.emit(GAPS_FILLED);
}

void i18next
  .use(lazyNsBackend)
  .use(initReactI18next)
  .init({
    lng: resolveInitialLang(),
    ...I18N_KEY_OPTIONS,
    // 여기에 영어를 적으면 영어 파일까지 다 온 뒤에야 글이 선다. fillGaps 가 넣는다.
    fallbackLng: false,
    parseMissingKeyHandler: (key: string, given?: string) => { missed ||= given === undefined; return given ?? key; },
    // SSR/테스트(renderToStaticMarkup)에서 렌더 중 suspend 회피 — 미로드 시 key 폴백 렌더 후 loaded 자가치유.
    react: { useSuspense: false, bindI18n: `languageChanged ${GAPS_FILLED}` },
  })
  // 부팅 시 5개 ns 일괄 선로드 — colon 키(session:x 등)가 defaultNS(ui) 외 ns 미로드로 폴백되는 것 방지.
  //   useSuspense:false 라 미로드 중 첫 렌더는 key 폴백, loaded 이벤트로 자가치유(기존 동작 동일).
  .then(() => i18next.loadNamespaces(NAMESPACES as unknown as string[]))
  // 고른 언어를 못 받았으면 보일 글이 영어뿐이라 미루지 않는다.
  .then(() => (lost ? fillGaps() : void setTimeout(() => void fillGaps(), ENGLISH_WAIT_MS)))
  .catch(() => { /* 백엔드 fetch 실패 — key 폴백 렌더로 안전 진행 */ });

// 언어 영속 — 런타임 전환(changeLanguage) 시 localStorage 에 저장한다. resolveInitialLang 이 다음 부팅에서
//   이 키('spyglass:lang')를 읽어 복원한다. SSR/시크릿모드(storage 차단)는 가드로 안전 폴백.
i18next.on('languageChanged', (lng) => {
  missed = false;
  if (typeof window === 'undefined') return;
  // 글꼴과 줄바꿈이 :lang() 으로 갈린다. 처음 값은 index.html 이 적는다.
  document.documentElement.lang = lng;
  try {
    window.localStorage?.setItem(LANG_STORAGE_KEY, lng);
  } catch { /* 시크릿 모드 등 storage 차단 — 영속 생략 */ }
});

export { i18next };
export default i18next;
