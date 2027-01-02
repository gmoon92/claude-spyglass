import { beforeAll, expect, it } from 'vitest';
import { i18next } from '../../../lib/i18n';
import { loadLocale } from '../../../test-support/locales';
import { fullLines } from '../talks-words';

const words = loadLocale('ko', 'ui');
const t = (key: string, vars: Record<string, unknown> = {}): string => words[key.replace(/^ui:/, '')]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(vars[name]));

beforeAll(async () => { await i18next.changeLanguage('ko'); });

it('99% 다음이 41% 여도 칸마다 무엇으로 나눴는지 보인다', () => {
  expect(fullLines(t, { peak: 396_000, window_max: 400_000, window_why: 'default' })).toEqual(['컨텍스트 99% 사용', '자동 압축 기준 40만']);
  expect(fullLines(t, { peak: 410_000, window_max: 1_000_000, window_why: 'model' })).toEqual(['모델 한도 100만 중 41%']);
  expect(fullLines(t, { peak: null, window_max: 400_000, window_why: 'default' })).toEqual([]);
});
