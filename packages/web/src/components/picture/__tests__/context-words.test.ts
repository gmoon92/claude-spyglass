import { afterEach, describe, expect, it } from 'vitest';
import { i18next } from '../../../lib/i18n';
import { loadLocale, type Lang } from '../../../test-support/locales';
import { autoLine, contextName, contextText, contextTexts } from '../context-words';

const AUTO = { max: 400_000, why: 'default' } as const, MODEL = { max: 1_000_000, why: 'model' } as const;
const say = (lang: Lang) => (key: string, vars: Record<string, unknown> = {}): string => loadLocale(lang, 'ui')[key.replace(/^ui:/, '')]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));
afterEach(async () => { await i18next.changeLanguage('ko'); });

describe('컨텍스트가 찬 정도의 글', () => {
  it.each([
    ['ko', '컨텍스트 99% 사용', '모델 한도 100만 중 41%', '모델 한도 100만 중', '자동 압축 기준 40만', '컨텍스트 한도'],
    ['en', 'Context 99% used', '41% of the model’s 1M limit', 'of the model’s 1M limit', 'Auto-compact at 400K', 'Context limit'],
    ['ja', 'コンテキスト 99% 使用', 'モデル上限100万の41%', 'モデル上限100万のうち', '自動圧縮の基準 40万', 'コンテキストの上限'],
    ['zh', '上下文已用 99%', '占模型上限100万的41%', '占模型上限（100万）', '自动压缩基准 40万', '上下文上限'],
  ] as const)('%s: 모델의 한도로 나눴으면 무엇으로 나눴는지 적는다', async (lang, auto, model, name, line, limit) => {
    await i18next.changeLanguage(lang);
    const t = say(lang);
    expect([contextText(t, 99, AUTO), contextText(t, 41, MODEL), contextName(t, MODEL), contextTexts(t, AUTO).full, contextTexts(t, MODEL).full]).toEqual([auto, model, name, line, limit]);
  });
  it('내가 정한 기준은 기본과 같게, 모르는 것은 모델의 한도와 같게 적는다', () => {
    const t = say('ko');
    expect(contextText(t, 30, { max: 200_000, why: 'set' })).toBe('컨텍스트 30% 사용');
    expect(contextText(t, 30, { max: 200_000, why: 'unknown' })).toBe('모델 한도 20만 중 30%');
  });
  it('그림에는 모델의 한도로 나눴을 때만 그 이름을 따로 준다', () => {
    const t = say('ko');
    expect([contextTexts(t, AUTO).of, contextTexts(t, MODEL).of, contextTexts(t, MODEL).fill]).toEqual([undefined, '모델 한도 100만 중', '모델 한도 100만 중 {n}%']);
  });
  it('기준이 없는 지난 알림은 몫만 적는다', () => {
    const t = (key: string): string => key;
    expect([contextText(t, 30, null), contextName(t, null), autoLine(t, null)]).toEqual(['ui:mac.full', 'ui:talks.fact.full', null]);
  });
});
