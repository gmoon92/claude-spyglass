/**
 * i18n-flat-keys.test.ts — 평평한 언어리소스 키를 i18next 가 그대로 해석하는지 지킨다
 *
 * 언어리소스는 한 줄에 키 하나("meta-docs-view.flow.node-turns": "turns")이고, 앱은 keySeparator:false 로
 *   키 안의 '.' 을 경로로 쪼개지 않는다(lib/i18n.ts I18N_KEY_OPTIONS). 여기서는 vitest.setup 의 t 스텁을
 *   거치지 않는 별도 인스턴스에 실제 locales 를 실어 확인한다:
 *   - ns 구분자 ':' 와 평평한 키
 *   - 복수형 접미사 _one / (없으면) 기본 키 폴백
 *   - {{var}} 치환
 *   - 로더가 중첩 JSON 을 받아도 같은 키로 펴서 싣는지(flattenLocale)
 */
import { describe, it, expect } from 'vitest';
import { createInstance, type i18n as I18n } from 'i18next';
import { I18N_KEY_OPTIONS } from '../i18n';
import { flattenLocale } from '../locale-flat';
import { LANGS, loadLocale } from '../../test-support/locales';

const NS = ['common', 'request', 'badges', 'session', 'ui'] as const;

async function instance(lng: string, resources?: Record<string, Record<string, Record<string, string>>>): Promise<I18n> {
  const res = resources ?? Object.fromEntries(
    LANGS.map((l) => [l, Object.fromEntries(NS.map((ns) => [ns, loadLocale(l, ns)]))]),
  );
  const inst = createInstance();
  await inst.init({ ...I18N_KEY_OPTIONS, lng, resources: res });
  return inst;
}

describe('평평한 키 해석', () => {
  it('ns:키 — 점이 들어간 키 이름을 하나로 찾는다', async () => {
    const i = await instance('ko');
    expect(i.t('ui:status-line.today-sessions', { count: 6 })).toBe(loadLocale('ko', 'ui')['status-line.today-sessions'].replace('{{count}}', '6'));
    expect(i.t('session:rows.prompt-tokens-tip')).toBe(loadLocale('ko', 'session')['rows.prompt-tokens-tip']);
  });

  it('defaultNS(ui) 는 ns 없이도 찾는다', async () => {
    const i = await instance('en');
    expect(i.t('status-line.gap', { range: '09:05~11:42' })).toContain('09:05~11:42');
  });

  it('복수형 — _one 이 있으면 count 1 에 쓰고, 그 밖에는 기본 키로 폴백한다', async () => {
    const i = await instance('en');
    expect(i.t('ui:meta-docs-view.flow.node-turns', { count: 1 })).toBe('turn');
    expect(i.t('ui:meta-docs-view.flow.node-turns', { count: 3 })).toBe('turns');
  });

  it('{{var}} 여러 개를 치환한다', async () => {
    const i = await instance('en');
    const out = i.t('ui:usage-insights.day-tip', { date: 'Dec 4', weight: '63.4M' });
    expect(out).toContain('Dec 4');
    expect(out).toContain('63.4M');
    expect(out).not.toContain('{{');
  });

  it('없는 키는 키 문자열을 그대로 돌려준다(중간 경로가 묶음이어도 객체를 내지 않는다)', async () => {
    const i = await instance('ko');
    expect(i.t('ui:status-line')).toBe('status-line');
    expect(i.t('ui:no.such.key')).toBe('no.such.key');
  });

  it('없는 언어 문구는 ko 로 폴백한다', async () => {
    const res = { ko: { ui: { 'a.b': '가' } }, en: { ui: {} } };
    const i = await instance('en', res);
    expect(i.t('ui:a.b')).toBe('가');
  });
});

describe('flattenLocale — 로더가 싣는 모양', () => {
  it('중첩 JSON 을 등장 순서대로 평평한 키로 편다', () => {
    const flat = flattenLocale({ a: { b: '1', c: { d: '2' } }, e: '3' });
    expect(flat).toEqual({ 'a.b': '1', 'a.c.d': '2', e: '3' });
    expect(Object.keys(flat)).toEqual(['a.b', 'a.c.d', 'e']);
  });

  it('이미 평평하면 그대로다(멱등)', () => {
    const flat = { 'a.b': '1', 'a.c.d': '2', e: '3' };
    expect(flattenLocale(flat)).toEqual(flat);
    expect(flattenLocale(flattenLocale({ a: { b: '1' } }))).toEqual({ 'a.b': '1' });
  });

  it('중첩으로 실어도 평평한 파일과 같은 문구를 낸다', async () => {
    const nested = { ko: { ui: flattenLocale({ x: { y: { z: '{{n}}개' } } }) } };
    const i = await instance('ko', nested);
    expect(i.t('ui:x.y.z', { n: 3 })).toBe('3개');
  });
});
