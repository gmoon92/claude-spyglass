/** language.test.ts — 다른 언어의 글자를 찾아내는지, 지어낸 글이 저마다 제 언어인지. */
import { describe, expect, test } from 'bun:test';
import { strangeWords } from '../language';
import { LANGS, SCENES } from '../scenes';
import { words as en } from '../record/words-en';
import { words as ja } from '../record/words-ja';
import { words as zh } from '../record/words-zh';
import { LAST_DAY, BEFORE, BRIEF, PROJECTS, SAID, SKILLS } from '../record/day-words';

describe('다른 언어의 글자', () => {
  test.each([
    ['en', 'Write the 보고서 today', ['보고서']],
    ['en', 'About <1 token · ⌘K “ok” 1.2万', ['1.2万']],
    ['ko', '오늘 カート 合計', ['カート', '合計']],
    ['ja', 'カートの合計・済みー 기록', ['기록']],
    ['zh', '购物车 ですか 기록', ['ですか', '기록']],
  ] as const)('%s: %s', (lang, text, found) => {
    expect(strangeWords(lang, text)).toEqual([...found]);
  });
  test('제 언어와 코드, 수는 섞인 것이 아니다', () => {
    expect(strangeWords('ko', '오늘 1.3배 npm test · src/cart.ts')).toEqual([]);
    expect(strangeWords('ja', 'セット・一覧 レポートー')).toEqual([]);
    expect(strangeWords('ko', '오늘・내일 1ー2')).toEqual([]);
  });
});

test('지어낸 글은 저마다 제 언어다', () => {
  const ko = { PROJECTS, SAID, SKILLS, names: [LAST_DAY, BEFORE, BRIEF].map((l) => l.map((t) => t.name)) };
  for (const [lang, words] of [['ko', ko], ['en', en], ['ja', ja], ['zh', zh]] as const) expect([lang, strangeWords(lang, JSON.stringify(words).replaceAll('\\n', ' '))]).toEqual([lang, []]);
});

test('장면의 이름이 겹치지 않고, 「Mac 사용 현황」은 켜지 않는다', () => {
  expect(new Set(SCENES.map((s) => s.name)).size).toBe(SCENES.length);
  // 켤 패널을 적지 않은 「오늘」은 그 패널이 켜진 채 찍힌다. 그 안의 값은 이 컴퓨터의 진짜 값이다.
  for (const s of SCENES.filter((x) => x.path === '/')) {
    expect(s.panels).toHaveProperty('today');
    expect(JSON.stringify(s.panels)).not.toContain('"run"');
  }
  expect(LANGS).toHaveLength(4);
});
