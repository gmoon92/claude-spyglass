/**
 * 변수 보간 placeholder 일치 회귀 방지.
 *
 * 시나리오:
 *   - ko: "{n}분 전" / en: "{count} mins ago"  → 호출에서 {n} 전달 시 en은 보간 실패
 *   - ko: "{fail}건 실패, {warn}건 경고" / ja: "{fail}件失敗"  (warn 누락)
 *     → ja 사용자에게 경고 개수 raw 미노출, 정보 손실
 *
 * 검증:
 *   같은 키의 4언어 값에서 추출된 `{var}` 집합이 동일해야 함.
 *   단수형(`_one`)은 언어끼리 견주지 않는다 — 영어에만 있거나 수를 글로 적는다("Once").
 *   같은 언어의 짝 글(`_other`, 없으면 `_one` 을 뗀 키)에 있는 변수만 썼는지 본다.
 */

import { describe, it, expect } from 'bun:test';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';

const PROJECT_ROOT = resolve(__dirname, '../../../..');
const LANGS = ['ko', 'en', 'ja', 'zh'] as const;

function flatten(obj: unknown, prefix: string, out: Map<string, string>) {
  if (obj === null || typeof obj !== 'object') return;
  for (const k of Object.keys(obj as Record<string, unknown>)) {
    const p = prefix ? `${prefix}.${k}` : k;
    const v = (obj as Record<string, unknown>)[k];
    if (typeof v === 'string') out.set(p, v);
    else if (typeof v === 'object') flatten(v, p, out);
  }
}

function extractVars(s: string): Set<string> {
  const out = new Set<string>();
  for (const m of s.matchAll(/\{(\w+)\}/g)) out.add(m[1]);
  return out;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

function loadFlat(file: string): Map<string, string> {
  const out = new Map<string, string>();
  try { flatten(JSON.parse(readFileSync(file, 'utf-8')), '', out); } catch {}
  return out;
}

interface MismatchEntry {
  context: string;
  key: string;
  perLang: Record<string, string[]>;
}

const ONE = /_one$/;
/** 단수형과 함께 쓰는 글. 없으면 undefined. */
const pairOf = (texts: Map<string, string>, key: string): string | undefined =>
  texts.get(key.replace(ONE, '_other')) ?? texts.get(key.replace(ONE, ''));

function auditByLang(getFile: (lang: string) => string, context: string): MismatchEntry[] {
  const byLang: Record<string, Map<string, string>> = {};
  for (const lang of LANGS) byLang[lang] = loadFlat(getFile(lang));
  return audit(byLang, context);
}

function audit(byLang: Record<string, Map<string, string>>, context: string): MismatchEntry[] {
  const allKeys = new Set<string>();
  for (const m of Object.values(byLang)) for (const k of m.keys()) allKeys.add(k);

  const out: MismatchEntry[] = [];
  for (const key of allKeys) {
    const vars: Record<string, Set<string>> = {} as Record<string, Set<string>>;
    for (const lang of LANGS) vars[lang] = extractVars(byLang[lang].get(key) ?? '');
    const plural = ONE.test(key) && LANGS.some((lang) => pairOf(byLang[lang], key) !== undefined);
    const fits = (lang: string): boolean => {
      if (!plural) return setsEqual(vars[lang], vars['ko']);
      const given = extractVars(pairOf(byLang[lang], key) ?? '');
      return [...vars[lang]].every((v) => given.has(v));
    };
    if (!LANGS.every(fits)) {
      out.push({
        context,
        key,
        perLang: {
          ko: [...vars.ko],
          en: [...vars.en],
          ja: [...vars.ja],
          zh: [...vars.zh],
        },
      });
    }
  }
  return out;
}

describe('i18n 변수 보간 placeholder 일치', () => {
  const wrongKeys = (en: Record<string, string>, rest: Record<string, string>): string[] =>
    audit(Object.fromEntries(LANGS.map((lang) => [lang, new Map(Object.entries(lang === 'en' ? en : rest))])), '지어낸 글').map((m) => m.key);

  it('단수형은 영어에만 있거나 수를 글로 적어도 된다', () => {
    expect(wrongKeys({ 'a': '{{n}} times', 'a_one': 'Once', 'b_other': '{{n}} talks', 'b_one': '{{n}} talk' }, { 'a': '{{n}}번', 'b_other': '대화 {{n}}개' })).toEqual([]);
  });

  it('단수형이 짝 글에 없는 변수를 쓰면 잡는다', () => {
    expect(wrongKeys({ 'a': '{{n}} times', 'a_one': '{{count}} time' }, { 'a': '{{n}}번' })).toEqual(['a_one']);
  });

  it('단수형이 아닌 글은 언어마다 변수가 같아야 한다', () => {
    expect(wrongKeys({ 'a': '{{count}} times', 'pick_one': 'Pick {{n}}' }, { 'a': '{{n}}번', 'pick_one': '하나 고르기' })).toEqual(['a', 'pick_one']);
  });

  it('server/locales: 4언어 {var} 집합이 동일해야 한다', () => {
    const mm = auditByLang((lang) => join(PROJECT_ROOT, 'packages/server/locales', `${lang}.json`), 'server');
    if (mm.length > 0) {
      // eslint-disable-next-line no-console
      console.error(formatReport(mm));
    }
    expect(mm).toEqual([]);
  });

  it('web/locales: 4언어 {var} 집합이 모든 namespace에서 동일해야 한다', () => {
    const all: MismatchEntry[] = [];
    for (const ns of ['common', 'request', 'badges', 'session', 'ui']) {
      const mm = auditByLang(
        (lang) => join(PROJECT_ROOT, 'packages/web/locales', lang, `${ns}.json`),
        `web/${ns}`,
      );
      all.push(...mm);
    }
    if (all.length > 0) {
      // eslint-disable-next-line no-console
      console.error(formatReport(all));
    }
    expect(all).toEqual([]);
  });

  it('tui/locales: 4언어 {var} 집합이 모든 namespace에서 동일해야 한다', () => {
    const all: MismatchEntry[] = [];
    for (const ns of ['common', 'request', 'badges', 'session', 'ui']) {
      const mm = auditByLang(
        (lang) => join(PROJECT_ROOT, 'packages/tui/locales', lang, `${ns}.json`),
        `tui/${ns}`,
      );
      all.push(...mm);
    }
    if (all.length > 0) {
      // eslint-disable-next-line no-console
      console.error(formatReport(all));
    }
    expect(all).toEqual([]);
  });
});

function formatReport(entries: MismatchEntry[]): string {
  return (
    `\n[i18n-vars] ${entries.length}건 변수 보간 mismatch:\n` +
    entries
      .slice(0, 15)
      .map((e) =>
        `  ${e.context}/${e.key}\n` +
        `    ko=[${e.perLang.ko.join(',') || '∅'}]  en=[${e.perLang.en.join(',') || '∅'}]  ` +
        `ja=[${e.perLang.ja.join(',') || '∅'}]  zh=[${e.perLang.zh.join(',') || '∅'}]`
      )
      .join('\n') +
    `\n→ 누락된 {var}를 해당 lang JSON 값에 추가. 의미가 안 맞으면 키 자체 수정.\n`
  );
}
