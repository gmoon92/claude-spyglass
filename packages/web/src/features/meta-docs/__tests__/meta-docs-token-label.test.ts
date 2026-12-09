/**
 * 메타 문서 토큰 열 — '응답 토큰' 으로 도구 탭과 같은 이름·뜻 (4.16.1)
 *
 * 예전 이름 '호출 생성 토큰' 은 도구 탭 '응답 토큰' 과 같은 값인데 이름이 달랐다. 툴팁도 캐시 제외를 말하지 않았다.
 * 병렬 호출의 같은 응답 토큰을 한 번만 더하게 바뀌었으므로(storage response-key), 도구 탭 툴팁의
 * '실행마다 들어간다' 문장도 맞지 않게 됐다.
 */
import { describe, it, expect } from 'vitest';
import { LANGS, msg } from '../../../test-support/locales';

const RE: Record<string, { cache: RegExp; once: RegExp; notUsed: RegExp; perRun: RegExp; exact: RegExp }> = {
  ko: { cache: /캐시 쓰기·읽기/, once: /한 번만/, notUsed: /스킬·에이전트가 실행되며 쓴 토큰이 아닙니다/, perRun: /실행마다/, exact: /정확히 읽은/ },
  en: { cache: /[Cc]ache write and cache read/, once: /only once/, notUsed: /[Nn]ot the tokens the skill or agent used/, perRun: /once per run/, exact: /read exactly/ },
  ja: { cache: /キャッシュ書き込み・キャッシュ読み取り/, once: /1 回だけ/, notUsed: /スキル・エージェントが実行中に使ったトークンではありません/, perRun: /実行ごと/, exact: /正確に読めた/ },
  zh: { cache: /缓存写入和缓存读取/, once: /只计一次/, notUsed: /不是技能或代理运行时使用的词元/, perRun: /按每次运行/, exact: /读取准确/ },
};

describe('메타 문서 토큰 열 이름·툴팁', () => {
  it.each(LANGS)('%s: 이름은 도구 탭과 같은 응답 토큰', (lang) => {
    expect(msg(lang, 'ui:meta-docs-view.col-total-tokens')).toBe(msg(lang, 'ui:tool-stats.col-tokens'));
  });
  it.each(LANGS)('%s: 툴팁 — 입력+출력, 캐시 제외, 응답마다 한 번, 스킬·에이전트가 쓴 토큰 아님', (lang) => {
    const tip = msg(lang, 'ui:meta-docs-view.col-total-tokens-tip') ?? '';
    expect(tip).toMatch(RE[lang].cache);
    expect(tip).toMatch(RE[lang].once);
    expect(tip).toMatch(RE[lang].notUsed);
    expect(tip).toMatch(RE[lang].exact); // 도구 탭과 같이 토큰을 정확히 읽은 호출만(storage DEDUP_TOKEN_SUM)
  });
  it.each(LANGS)('%s: 도구 탭 툴팁도 같은 응답은 한 번만 — 실행마다 들어간다는 문장이 없다', (lang) => {
    const tip = msg(lang, 'ui:tool-stats.col-tokens-title') ?? '';
    expect(tip).toMatch(RE[lang].once);
    expect(tip).not.toMatch(RE[lang].perRun);
  });
});
