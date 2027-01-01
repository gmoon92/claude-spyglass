/**
 * tools/readme-shots/language.ts — 그 언어의 화면에 다른 언어의 글자가 있는지 센다(순수)
 *
 * 글자의 모양으로만 가린다. 일본어와 중국어는 한자를 함께 쓰므로 서로의 한자말은 가리지 못한다.
 */
import type { Lang } from './scenes';

const HANGUL = '\\p{Script=Hangul}', KANA = '\\p{Script=Hiragana}\\p{Script=Katakana}', HAN = '\\p{Script=Han}';
const STRANGE: Record<Lang, string> = { en: HANGUL + KANA + HAN, ko: KANA + HAN, ja: HANGUL, zh: HANGUL + KANA };

/** 섞인 낱말들. 없으면 빈 목록. */
export function strangeWords(lang: Lang, text: string): string[] {
  const word = new RegExp(`[^\\s]*[${STRANGE[lang]}][^\\s]*`, 'gu');
  // 가운뎃점은 낱말 사이에 쓰여 띄어 본다. 긴소리표는 낱말의 일부라 그대로 둔다(홀로는 가나로 세지 않는다).
  return [...new Set((text.replace(/・/g, ' ').match(word) ?? []))];
}
