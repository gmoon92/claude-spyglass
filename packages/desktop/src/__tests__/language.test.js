/** language.test.js — 앱의 언어: 창에서 고른 것을 적어 두고 다음에 켤 때도 쓴다. */
import { afterAll, beforeEach, expect, it, mock } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'spyglass-language-'));
const file = path.join(dir, 'language.json');
let system = ['ko-KR'];
mock.module('electron', () => ({ app: { getPath: () => dir, getPreferredSystemLanguages: () => system } }));
let launches = 0;
/** 앱을 새로 켠 것처럼 모듈을 다시 읽는다. */
const launch = () => import(`../main/language.js?${launches++}`);

beforeEach(() => { rmSync(file, { force: true }); system = ['ko-KR']; });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('고른 적이 없으면 시스템의 언어이고, 창이 같은 언어를 알려도 적어 두지 않는다', async () => {
  const { appLocale, chooseLanguage } = await launch();
  expect(appLocale()).toBe('ko');
  expect(chooseLanguage('ko')).toBe(false);
  expect(existsSync(file)).toBe(false);
});
it('맥에 고른 언어의 차례에서 아는 첫 말을 쓰고, 하나도 없으면 영어다', async () => {
  const { appLocale } = await launch();
  for (const [order, want] of [[['fr-FR', 'ko-KR'], 'ko'], [['zh-Hans-CN', 'en-US'], 'zh'], [['fr-FR'], 'en'], [[], 'en']]) {
    system = order;
    expect(appLocale()).toBe(want);
  }
});
it('화면에는 앱이 쓰는 말과 고른 것인지를 준다', async () => {
  const { chooseLanguage, languageForPage } = await launch();
  expect(languageForPage()).toEqual({ lang: 'ko', chosen: false });
  chooseLanguage('en');
  expect(languageForPage()).toEqual({ lang: 'en', chosen: true });
  // 시스템과 같은 말로 되돌려도 고른 것이다. 그래야 화면에 남은 앞의 말이 덮이지 않는다
  chooseLanguage('ko');
  expect((await launch()).languageForPage()).toEqual({ lang: 'ko', chosen: true });
});
it('고른 언어가 바로 쓰이고 다음에 켤 때도 남는다', async () => {
  const first = await launch();
  expect(first.chooseLanguage('ja')).toBe(true);
  expect(first.appLocale()).toBe('ja');
  expect(first.chooseLanguage('ja')).toBe(false);
  expect((await launch()).appLocale()).toBe('ja');
});
it('모르는 값과 깨진 파일은 쓰지 않는다', async () => {
  const { chooseLanguage } = await launch();
  for (const lang of ['fr', 'toString', null, 3]) expect(chooseLanguage(lang)).toBe(false);
  writeFileSync(file, '{"lang":"xx"}');
  expect((await launch()).appLocale()).toBe('ko');
});
