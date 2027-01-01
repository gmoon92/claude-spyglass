/**
 * lib/app-language.ts — 맥 메뉴에서 고른 언어로 화면을 바꾼다. 데스크톱 앱에만 있다.
 *
 * 처음 언어는 앱이 화면보다 먼저 저장소에 두므로(desktop preload.cjs) 여기서는 떠 있는 동안 바뀐 것만 듣는다.
 * 호출 흐름: 맥 메뉴 「언어」 → 데스크톱 main.js pickLanguage → electronAPI.language.onPick → 여기 → i18next
 */
import { i18next } from './i18n';

export function followAppLanguage(): void {
  const language = (window as unknown as { electronAPI?: { language?: { onPick: (cb: (lang: string) => void) => () => void } } }).electronAPI?.language;
  language?.onPick((lang) => void i18next.changeLanguage(lang));
}
