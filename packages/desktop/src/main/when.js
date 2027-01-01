/**
 * when.js — 앱이 적는 때 하나: 오늘이면 시각만, 다른 날이면 요일이나 날짜를 앞에 붙인다(순수).
 *
 * 적는 법은 창과 같다(packages/web/src/lib/when.ts). 앱은 웹의 소스를 부를 수 없어 제 것을 두고, when.test.js 가 네 언어의 글을 견준다.
 */
import { pickLang } from './desktop-text.js';

const OTHER_DAY = { weekday: { weekday: 'short' }, date: { month: 'short', day: 'numeric' } };

/**
 * 「19:42」, 영어는 「7:42 PM」. 다른 날이면 「화 19:42」나 「1월 5일 19:42」.
 * @param {number} at @param {number} now @param {string | null | undefined} locale @param {keyof typeof OTHER_DAY} other
 */
export function clockLabel(at, now, locale, other) {
  const lang = pickLang(locale);
  const write = (options) => new Intl.DateTimeFormat(lang, options).format(at);
  const time = write({ hour: 'numeric', minute: '2-digit', hourCycle: lang === 'en' ? 'h12' : 'h23' });
  return new Date(at).toDateString() === new Date(now).toDateString() ? time : `${write(OTHER_DAY[other])} ${time}`;
}
