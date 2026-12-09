/**
 * desktop-text.test.js — 앱 대화상자·알림·메뉴 문구를 시스템 언어(ko·en·ja·zh)로 보인다.
 *
 * 왜: 4.16.0 까지 앱의 업데이트·종료 확인 창과 알림은 한국어로만 적혀 있었고, 앱 메뉴는 영어로만 적혀 있었다.
 *   그래서 영어·일본어·중국어 사용자는 한국어 창을 보고, 한국어 사용자는 영어 메뉴 옆에서 한국어 알림을 봤다.
 *   서버 시작 실패 창(startup-error.js)만 시스템 언어를 따랐다.
 *
 * 단정:
 *   - 4개 언어 표의 키 모양(문자열·함수, 메뉴 표)이 같다.
 *   - 확인 창·메뉴 항목은 고른 언어로 나오고, 세션 수·버전이 들어간다. 모르는 언어는 en.
 *   - src/main 의 코드(주석 제외)에 한글 문자열이 남아 있지 않다. 문구는 desktop-text.js·startup-error.js 표에만 둔다.
 */
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESKTOP_TEXT, desktopText } from '../main/desktop-text.js';
import { quitConfirmOptions, updateConfirmOptions, serverRestartConfirmOptions } from '../main/quit-guard.js';
import { updateMenuLabel, serverUpdateMenuLabel } from '../main/update-offer.js';

const LANGS = ['ko', 'en', 'ja', 'zh'];
const HANGUL = /[가-힣]/;
const shape = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? shape(v) : `${typeof v}/${typeof v === 'function' ? v.length : 0}`]));

describe('DESKTOP_TEXT', () => {
  it('4개 언어 표의 키·모양이 같다', () => {
    const ko = shape(DESKTOP_TEXT.ko);
    for (const lang of LANGS) expect(shape(DESKTOP_TEXT[lang])).toEqual(ko);
  });

  it('ko 밖의 언어에는 한글이 없다', () => {
    const strings = (o) => Object.values(o).flatMap((v) =>
      typeof v === 'object' ? strings(v) : typeof v === 'function' ? [v(7, '9.9.9')] : [v]);
    for (const lang of ['en', 'ja', 'zh']) {
      for (const s of strings(DESKTOP_TEXT[lang])) expect(s).not.toMatch(HANGUL);
    }
  });

  it('시스템 언어 앞부분으로 고르고, 모르는 언어는 en', () => {
    expect(desktopText('ko-KR')).toBe(DESKTOP_TEXT.ko);
    expect(desktopText('ja-JP')).toBe(DESKTOP_TEXT.ja);
    expect(desktopText('zh-Hans-CN')).toBe(DESKTOP_TEXT.zh);
    expect(desktopText('fr')).toBe(DESKTOP_TEXT.en);
    expect(desktopText(undefined)).toBe(DESKTOP_TEXT.en);
  });
});

describe('확인 창은 시스템 언어로', () => {
  it('종료 확인 — 세션 수가 들어가고 기본 버튼은 취소', () => {
    for (const lang of LANGS) {
      const o = quitConfirmOptions(2, lang);
      expect(o.message).toContain('2');
      expect(o.buttons).toEqual([DESKTOP_TEXT[lang].quitConfirm.ok, DESKTOP_TEXT[lang].cancel]);
      expect(o.defaultId).toBe(1);
    }
    expect(quitConfirmOptions(2, 'en-US').message).not.toMatch(HANGUL);
    expect(quitConfirmOptions(2, 'ko-KR').message).toMatch(HANGUL);
  });

  it('업데이트·서버 다시 시작 확인 — 영어 시스템에서 한국어가 나오지 않는다', () => {
    for (const o of [updateConfirmOptions(3, '4.17.0', 'en-US'), serverRestartConfirmOptions(3, '4.15.0', 'en-US')]) {
      expect(`${o.title}${o.message}${o.detail}${o.buttons.join('')}`).not.toMatch(HANGUL);
      expect(o.message).toContain('3');
    }
    expect(updateConfirmOptions(3, '4.17.0', 'ja').title).toContain('4.17.0');
    expect(serverRestartConfirmOptions(3, '4.15.0', 'zh').message).toContain('4.15.0');
  });
});

describe('메뉴 항목은 시스템 언어로', () => {
  it('업데이트 항목에 버전이 들어가고, 제안이 없으면 항목이 없다', () => {
    for (const lang of LANGS) {
      expect(updateMenuLabel({ version: '4.17.0', html_url: '' }, lang)).toContain('4.17.0');
      expect(serverUpdateMenuLabel({ version: '4.15.0', html_url: '' }, lang)).toContain('4.15.0');
      expect(updateMenuLabel(null, lang)).toBeNull();
    }
    expect(updateMenuLabel({ version: '4.17.0', html_url: '' }, 'en')).not.toMatch(HANGUL);
  });
});

describe('src/main 코드에 한글 문자열이 남아 있지 않다', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'main');
  // 문구 표 두 곳만 예외. 주석(블록·줄)은 빼고 본다.
  const TABLES = new Set(['desktop-text.js', 'startup-error.js']);
  const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

  for (const file of readdirSync(dir).filter((f) => f.endsWith('.js') && !TABLES.has(f))) {
    it(file, () => {
      const lines = stripComments(readFileSync(path.join(dir, file), 'utf8')).split('\n').filter((l) => HANGUL.test(l));
      expect(lines).toEqual([]);
    });
  }
});
