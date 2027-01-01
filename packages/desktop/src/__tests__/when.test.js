/** when.test.js — 앱이 적는 때가 창이 적는 때(web lib/when.ts)와 네 언어에서 같다. */
import { describe, expect, it } from 'bun:test';
import { clockName, dateName, weekdayName } from '../../../web/src/lib/when';
import { clockLabel } from '../main/when.js';

const NOW = new Date(2027, 0, 5, 19, 42).getTime();
const MORNING = new Date(2027, 0, 4, 9, 5).getTime();
/** 영어의 오전과 오후 앞에는 좁은 빈칸이 올 수 있다. */
const plain = (text) => text.replace(/\s/g, ' ');

describe('앱이 적는 때', () => {
  it('오늘이면 시각만 적는다', () => {
    expect(['ko', 'en', 'ja', 'zh'].map((lang) => plain(clockLabel(NOW, NOW, lang, 'date')))).toEqual(['19:42', '7:42 PM', '19:42', '19:42']);
  });
  it.each(['ko', 'en', 'ja', 'zh'])('창과 같은 글이다: %s', (lang) => {
    for (const at of [NOW, MORNING, new Date(2027, 0, 5).getTime()]) {
      const time = clockName(at, lang);
      const today = at !== MORNING;
      expect(clockLabel(at, NOW, lang, 'weekday')).toBe(today ? time : `${weekdayName(at, lang, 'short')} ${time}`);
      expect(clockLabel(at, NOW, lang, 'date')).toBe(today ? time : `${dateName(at, NOW, lang)} ${time}`);
    }
  });
  it('맥이 주는 긴 이름도 받고, 모르는 언어는 영어로 적는다', () => {
    expect(clockLabel(MORNING, NOW, 'zh-Hans-CN', 'weekday')).toBe(clockLabel(MORNING, NOW, 'zh', 'weekday'));
    expect(plain(clockLabel(MORNING, NOW, 'fr-FR', 'weekday'))).toBe('Mon 9:05 AM');
  });
});
