/**
 * 토큰 열 이름·툴팁 — 메타 문서(상세 패널 문서 정보, 5.0.1 대조 #2)와 도구 탭이 같은 이름 '토큰' 과 같은 뜻 (5.0)
 *
 * P1(출처 통일) 뒤로 두 열 값은 입력·출력·캐시 쓰기·캐시 읽기 4종 합이다(storage domain/token-math rowTokensSql,
 * request/response-key CALL_TOKENS_COLUMN). 그런데 이름은 '응답 토큰', 툴팁은 "캐시는 들어가지 않는다" 로 남아
 * 값(예: Bash 3064.6M)과 설명이 반대였다. 같은 응답 토큰을 한 번만 더하는 규칙(DEDUP_TOKEN_SUM)은 그대로다.
 * 화면 문구 규칙: 한 줄 한 정보, 줄표·가운데점 금지.
 */
import { describe, it, expect } from 'vitest';
import { LANGS, msg } from '../../../test-support/locales';

const LABEL: Record<string, string> = { ko: '토큰', en: 'Tokens', ja: 'トークン', zh: 'token' };

const RE: Record<string, { four: RegExp; excluded: RegExp; once: RegExp; notUsed: RegExp; perRun: RegExp; exact: RegExp }> = {
  ko: { four: /입력, 출력, 캐시 쓰기, 캐시 읽기/, excluded: /들어가지 않/, once: /한 번만/, notUsed: /스킬이나 에이전트가 실행되며 쓴 토큰이 아닙니다/, perRun: /실행마다/, exact: /정확히 읽은/ },
  en: { four: /[Ii]nput, output, cache write, and cache read/, excluded: /not included/, once: /only once/, notUsed: /[Nn]ot the tokens the skill or agent used/, perRun: /once per run/, exact: /read exactly/ },
  ja: { four: /入力、出力、キャッシュ書き込み、キャッシュ読み取り/, excluded: /含まず|含みません/, once: /1回だけ/, notUsed: /スキルやエージェントが実行中に使ったトークンではありません/, perRun: /実行ごと/, exact: /正確に読めた/ },
  zh: { four: /输入、输出、缓存写入、缓存读取/, excluded: /不含/, once: /只计一次/, notUsed: /不是技能或代理运行时使用的 token/, perRun: /按每次运行/, exact: /读取准确/ },
};

/** 줄표·가운데점(한국어 '·', 일본어 '・', 긴 줄표 '—'·'–'). */
const FORBIDDEN = /[·・—–]/;

const KEYS = [
  'ui:docs-health.detail.facts.tokens',
  'ui:meta-docs-view.col-total-tokens-tip',
  'ui:tool-stats.col-tokens',
  'ui:tool-stats.col-tokens-title',
  'ui:tool-stats.col-pct-title',
];

describe('토큰 열 이름·툴팁 (카탈로그·도구 탭)', () => {
  it.each(LANGS)('%s: 두 열 이름은 같은 "토큰"', (lang) => {
    expect(msg(lang, 'ui:tool-stats.col-tokens')).toBe(LABEL[lang]);
    // 5.0.1 대조 #2: 카탈로그 토큰 칸이 상세 패널 '문서 정보' 토큰 줄로 옮겨 갔다 — 이름은 그대로 같은 '토큰'.
    expect(msg(lang, 'ui:docs-health.detail.facts.tokens')).toBe(LABEL[lang]);
  });

  it.each(LANGS)('%s: 카탈로그 툴팁 — 4종 합, 캐시 제외라고 하지 않음, 응답마다 한 번, 스킬·에이전트가 쓴 토큰 아님', (lang) => {
    const tip = msg(lang, 'ui:meta-docs-view.col-total-tokens-tip') ?? '';
    expect(tip).toMatch(RE[lang].four);
    expect(tip).not.toMatch(RE[lang].excluded);
    expect(tip).toMatch(RE[lang].once);
    expect(tip).toMatch(RE[lang].notUsed);
    expect(tip).toMatch(RE[lang].exact); // 도구 탭과 같이 토큰을 정확히 읽은 호출만(storage DEDUP_TOKEN_SUM)
  });

  it.each(LANGS)('%s: 도구 탭 툴팁 — 4종 합, 캐시 제외라고 하지 않음, 같은 응답은 한 번만', (lang) => {
    const tip = msg(lang, 'ui:tool-stats.col-tokens-title') ?? '';
    expect(tip).toMatch(RE[lang].four);
    expect(tip).not.toMatch(RE[lang].excluded);
    expect(tip).toMatch(RE[lang].once);
    expect(tip).not.toMatch(RE[lang].perRun);
  });

  it.each(LANGS)('%s: 기여도 툴팁은 "응답 토큰" 대신 같은 열 이름을 쓴다', (lang) => {
    const old: Record<string, RegExp> = { ko: /응답 토큰/, en: /response tokens/i, ja: /応答トークン/, zh: /响应 ?token/ };
    expect(msg(lang, 'ui:tool-stats.col-pct-title') ?? '').not.toMatch(old[lang]);
  });

  it.each(LANGS)('%s: 이 열들의 문구에 줄표·가운데점이 없다', (lang) => {
    for (const key of KEYS) expect(msg(lang, key) ?? '', key).not.toMatch(FORBIDDEN);
  });
});
