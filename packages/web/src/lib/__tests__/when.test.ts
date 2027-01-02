import { describe, expect, it } from 'vitest';
import { clockName, dateName, hourName, spanName, weekdayName, whenName } from '../when';

const MINUTE = 60_000;
const NOW = new Date(2027, 0, 5, 19, 42).getTime();
/** 영어의 오전과 오후 앞에는 좁은 빈칸이 올 수 있다. */
const plain = (text: string): string => text.replace(/\s/g, ' ');

describe('때를 적는 법은 네 언어에서 하나다', () => {
  it.each([
    ['ko', '19:42', '19시', '화요일', '화'],
    ['en', '7:42 PM', '7 PM', 'Tuesday', 'Tue'],
    ['ja', '19:42', '19時', '火曜日', '火'],
    ['zh', '19:42', '19点', '周二', '周二'],
  ])('시각과 요일: %s', (lang, clock, hour, long, short) => {
    expect([clockName(NOW, lang), hourName(NOW, lang), weekdayName(NOW, lang), weekdayName(NOW, lang, 'short')].map(plain)).toEqual([clock, hour, long, short]);
  });

  it.each([
    ['ko', '1분 전', '2시간 전', '1월 4일', '2025년 1월 5일'],
    ['en', '1 minute ago', '2 hours ago', 'Jan 4', 'Jan 5, 2025'],
    ['ja', '1分前', '2時間前', '1月4日', '2025年1月5日'],
    ['zh', '1分钟前', '2小时前', '1月4日', '2025年1月5日'],
  ])('하루 안은 얼마 전, 그 뒤는 날짜, 오래된 것에는 해: %s', (lang, minute, hours, day, old) => {
    const ago = (ms: number): string => plain(whenName(NOW - ms, NOW, lang));
    expect([ago(5_000), ago(130 * MINUTE), ago(1440 * MINUTE), plain(dateName(new Date(2025, 0, 5).getTime(), NOW, lang))]).toEqual([minute, hours, day, old]);
  });

  it('영어의 오전과 오후는 붙는 빈칸으로 이어져 「PM」만 다음 줄로 떨어지지 않는다', () => {
    expect([clockName(NOW, 'en'), hourName(NOW, 'en')]).toEqual(['7:42\u00a0PM', '7\u00a0PM']);
  });

  it('자정은 0시다', () => {
    const midnight = new Date(2027, 0, 5).getTime();
    expect(['ko', 'ja', 'zh'].map((lang) => hourName(midnight, lang))).toEqual(['0시', '0時', '0点']);
  });

  it('좁은 칸의 영어는 줄여 적고, 기간은 영어만 줄표로 잇는다', () => {
    expect(whenName(NOW - 60 * MINUTE, NOW, 'en', 'short')).toBe('1 hr. ago');
    expect([spanName('a', 'b', 'en'), spanName('a', 'b', 'ko'), spanName('a', 'a', 'en')]).toEqual(['a – b', 'a~b', 'a']);
  });
});
