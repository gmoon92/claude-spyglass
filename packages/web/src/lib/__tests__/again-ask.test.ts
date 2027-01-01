/** again-ask.test.ts — 부탁할 글의 본문과, 본문 밖의 글이 그 본문과 같은 말을 쓰는지 본다. */
import i18next from 'i18next';
import { describe, expect, it } from 'vitest';
import { AGAIN_ASK_OPENERS, type AgainAsk } from '../../../../types/src/again';
import { HIDDEN } from '../../../../types/src/hide-secrets';
import { LANGS, loadLocale, msg, type Lang } from '../../test-support/locales';
import { againAskText } from '../again-ask';

const speak = (lang: Lang) => {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: lang, initAsync: false, resources: { [lang]: { ui: loadLocale(lang) } }, keySeparator: false, interpolation: { escapeValue: false } });
  return (key: string, vars?: Record<string, unknown>): string => i18n.t(key, vars);
};
const row = { tool: 'Bash', days: 4, talks: 5, times: 7 };
const ask: AgainAsk = {
  cases: [{ day: '2027-01-03', line: 'cat: sales.csv: No such file', did: 'cat sales.csv' }, { day: '2027-01-02', line: `token ${HIDDEN} {{tool}}`, did: '' }],
  worked: [{ n: 1, did: 'cat data/sales.csv' }],
  fence: '````',
};
/** 네 말에서 「규칙으로 막을 일이 아님」. */
const NOT_RULE: Record<Lang, string> = { ko: '규칙으로 막을 일이 아님', en: 'Not something a rule can prevent', ja: 'ルールで防げることではない', zh: '不是规则能防止的事' };

describe.each(LANGS)('부탁할 글 — %s', (lang) => {
  const text = againAskText(speak(lang), row, ask);

  it('첫 줄은 붙여 넣은 글을 알아보는 줄과 같다', () => {
    expect(AGAIN_ASK_OPENERS).toContain(text.split('\n')[0]);
  });

  it('안내가 말하는 답과 단추가 본문과 단추의 글 그대로다', () => {
    const hint = msg(lang, 'ui:again.ask.not-rule-hint');
    expect(hint).toContain(NOT_RULE[lang]);
    expect(text).toContain(NOT_RULE[lang]);
    expect(hint).toContain(`[${msg(lang, 'ui:again.word.not-this')}]`);
  });

  it('상자 셋과 그것을 가리키는 말이 같은 울타리를 쓰고, 기록의 글은 번역에 끼워지지 않는다', () => {
    expect(text.match(/`+/g)).toEqual(Array(7).fill('````'));
    expect(text).toContain(`1) 2027-01-03\ncat: sales.csv: No such file\n2) 2027-01-02\ntoken ${HIDDEN} {{tool}}\n`);
  });

  it('통한 것이 없으면 그 자리를 통째로 뺀다', () => {
    const head = msg(lang, 'ui:again.ask.worked')!;
    expect(text).toContain(`${head}\n\`\`\`\`\n1)\ncat data/sales.csv\n`);
    expect(againAskText(speak(lang), row, { ...ask, worked: [] })).not.toContain(head);
  });

  it.each([3, 2, 1])('원문이 %d개 남으면 그 수에 맞는 글만 끼운다', (left) => {
    const said = againAskText(speak(lang), row, { ...ask, cases: [ask.cases[0]!, ask.cases[0]!, ask.cases[0]!].slice(0, left) });
    for (const part of ['recent', 'cause', 'prevents']) {
      expect([1, 2, 3].filter((n) => said.includes(msg(lang, `ui:again.ask.${part}-${n}`)!)), part).toEqual([left]);
    }
    expect(said).not.toContain('{{');
  });

  it('하나뿐이면 상자 안의 번호를 뺀다', () => {
    const one = againAskText(speak(lang), row, { ...ask, cases: ask.cases.slice(0, 1) });
    expect(one).toContain('````\n2027-01-03\ncat: sales.csv: No such file\n````');
    expect(one).toContain('````\ncat sales.csv\n````');
    expect(one).toContain('````\ncat data/sales.csv\n````');
  });
});

it('영어는 날 수를 따로 적어 하루여도 말이 맞다', () => {
  expect(againAskText(speak('en'), row, ask)).toContain('7 times in 5 conversations. Days it happened: 4.');
  expect(againAskText(speak('en'), { ...row, days: 1 }, ask)).toContain('7 times in 5 conversations. Days it happened: 1.');
  expect(againAskText(speak('en'), { ...row, times: 1, talks: 1, days: 1 }, ask)).toContain('Once in 1 conversation. Days it happened: 1.');
});
