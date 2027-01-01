/**
 * language.js — 앱이 쓰는 언어. 창에서 고른 것이 먼저이고, 고른 적이 없으면 시스템의 언어다.
 *
 * 창의 언어는 화면의 저장소에 있어 앱이 켤 때 읽을 수 없다. 고른 것을 language.json 에 두고 다음에 켤 때부터 바로 쓴다.
 * 고르는 곳은 둘(창의 설정, 맥 메뉴)이고 어느 쪽이든 나머지가 따라온다.
 *
 * 의존성: electron(app), desktop-text.js.
 * 호출 흐름: 창에서 고름 → preload(<html lang>) → main.js 'app:language' → chooseLanguage → 메뉴와 메뉴 막대를 다시 그린다
 *            메뉴에서 고름 → main.js pickLanguage → chooseLanguage → preload → 열린 창. 닫혀 있던 창은 열 때 묻는다(languageForPage)
 */
import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DESKTOP_TEXT, knownTag, pickLang } from './desktop-text.js';

const known = (lang) => typeof lang === 'string' && Object.hasOwn(DESKTOP_TEXT, lang);
const fileOf = () => path.join(app.getPath('userData'), 'language.json');
/** undefined 면 아직 파일을 읽지 않았다. null 이면 고른 적이 없다. */
let chosen;

/** app.getLocale() 은 첫 말 하나만 주고, 앱 번들의 언어 폴더에 없는 말이면 영어가 되어 쓰지 않는다. */
const systemLanguage = () => pickLang(knownTag(app.getPreferredSystemLanguages()));

function chosenLanguage() {
  if (chosen === undefined) {
    chosen = null;
    try {
      const { lang } = JSON.parse(readFileSync(fileOf(), 'utf8'));
      if (known(lang)) chosen = lang;
    } catch { /* 고른 적이 없거나 읽을 수 없음 */ }
  }
  return chosen;
}

/** 앱이 지금 쓰는 말. app ready 뒤에 부른다. */
export const appLocale = () => chosenLanguage() ?? systemLanguage();

/** 화면이 그려지기 전에 묻는 것. 고른 적이 없으면 화면이 기억하는 것이 먼저다. 이 파일을 적기 전의 판에서 고른 것이 화면에만 있다. */
export const languageForPage = () => ({ lang: appLocale(), chosen: chosenLanguage() !== null });

/** 고른 언어를 받는다. 바뀌었으면 true. 시스템과 같으면 적어 두지 않아, 뒤에 시스템의 언어를 바꾸면 따라간다. */
export function chooseLanguage(lang) {
  if (!known(lang) || lang === appLocale()) return false;
  chosen = lang;
  try { writeFileSync(fileOf(), JSON.stringify({ lang })); } catch { /* 못 적으면 이번 실행에서만 쓴다 */ }
  return true;
}
