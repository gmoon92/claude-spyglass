/**
 * lib/when.ts — 때를 적는 법 하나: 시각, 요일, 얼마 전, 날짜, 기간(순수)
 *
 * 하루 안은 「n분 전」 「n시간 전」, 그 뒤는 날짜다. 같은 일은 어느 화면에서나 같은 글이다. 시각은 영어만 오전과 오후로 적는다.
 * 언어와 지금을 받기만 하고 스스로 찾지 않는다. 지금 언어를 넣어 부르는 것은 components/picture/words.ts 다.
 * 데스크톱은 웹의 소스를 부를 수 없어 제 것을 따로 두고, 시험에서 네 언어의 글을 여기와 견준다.
 */
const DAY = 86_400_000;
/** 이보다 오래됐으면 해를 적는다. 해가 막 바뀌었을 때 며칠 전에도 적으면 줄이 잘린다. */
const YEAR = 300 * DAY;

const write = (at: number, lang: string, options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(lang, options).format(at);

export const isEnglish = (lang: string): boolean => lang.startsWith('en');
const isChinese = (lang: string): boolean => lang.startsWith('zh');

/** 「7:42」 다음 줄에 「PM」만 떨어지지 않게 붙는 빈칸으로 잇는다. */
const joined = (time: string): string => time.replace(/\s(?=[AP]M$)/, '\u00a0');

/** 「19:42」, 영어는 「7:42 PM」. */
export const clockName = (at: number, lang: string): string => joined(write(at, lang, { hour: 'numeric', minute: '2-digit', hourCycle: isEnglish(lang) ? 'h12' : 'h23' }));

/** 「19시」, 영어는 「7 PM」, 중국어는 「19点」. Intl 은 중국어에서 글말인 「时」를 준다. */
export const hourName = (at: number, lang: string): string => (isChinese(lang) ? `${new Date(at).getHours()}点` : joined(write(at, lang, { hour: 'numeric', hourCycle: isEnglish(lang) ? 'h12' : 'h23' })));

/** 「화요일」. 중국어는 긴 꼴도 「周二」다. */
export const weekdayName = (at: number, lang: string, style: 'long' | 'short' = 'long'): string => write(at, lang, { weekday: isChinese(lang) ? 'short' : style });

/** 「12월 8일」. 오래된 것에는 해가 붙는다. month 는 영어의 달 이름을 줄일지다(Dec, December). */
export const dateName = (at: number, now: number, lang: string, month: 'short' | 'long' = 'short'): string =>
  write(at, lang, { year: now - at < YEAR ? undefined : 'numeric', month, day: 'numeric' });

/** 오늘이면 「14:20」, 아니면 「12월 30일 14:20」. */
export function clockOrDateName(at: number, now: number, lang: string, seconds = false): string {
  const isToday = new Date(at).toDateString() === new Date(now).toDateString();
  return write(at, lang, {
    ...(!isToday && { year: now - at < YEAR ? undefined : 'numeric', month: 'short', day: 'numeric' }),
    hour: 'numeric', minute: '2-digit', second: seconds ? '2-digit' : undefined, hourCycle: isEnglish(lang) ? 'h12' : 'h23',
  });
}

/** 「6분 전」 「2시간 전」 「12월 8일」. 문장에 들어가므로 1분이 안 돼도 1분으로 적는다. 좁은 칸에는 short(영어 「6 min. ago」)를 준다. */
export function whenName(at: number, now: number, lang: string, style: 'long' | 'short' = 'long'): string {
  if (now - at >= DAY) return dateName(at, now, lang);
  const minutes = Math.max(1, Math.floor((now - at) / 60_000));
  const ago = new Intl.RelativeTimeFormat(lang, { numeric: 'always', style });
  const text = minutes < 60 ? ago.format(-minutes, 'minute') : ago.format(-Math.floor(minutes / 60), 'hour');
  return lang.startsWith('ja') ? text.replace(/\s/g, '') : text;
}

/** 「11:25~13:45」. 둘이 같으면 하나만. 영어에서 물결은 「약」으로 읽혀 줄표로 잇는다. */
export const spanName = (from: string, to: string, lang: string): string => (from === to ? from : `${from}${isEnglish(lang) ? ' – ' : '~'}${to}`);
