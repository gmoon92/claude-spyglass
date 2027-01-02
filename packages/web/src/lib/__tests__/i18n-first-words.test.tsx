/** i18n-first-words.test.tsx — 첫 글은 고른 언어만 오면 선다. 영어는 그 뒤에 와서 빠진 글만 채운다. */
import { createInstance } from 'i18next';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const KOREAN = { hello: '안녕' };
const ENGLISH = { hello: 'Hello', only: 'Only in English' };
let asked: string[];
let sendEnglish: () => void;
/** 한국어 파일을 붙들어 둘 때만 넣는다. */
let korean: Promise<void> | undefined;
/** 2초 뒤에 하기로 한 일. */
let later: (() => void)[];
let drawn: number;
let broken: string;
let root: Root;

beforeEach(() => {
  vi.resetModules();
  [asked, later, drawn, broken, korean] = [[], [], 0, '', undefined];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const english = new Promise<void>((done) => { sendEnglish = done; });
  localStorage.setItem('spyglass:lang', 'ko');
  const wait = globalThis.setTimeout;
  vi.stubGlobal('setTimeout', (go: () => void, ms?: number) => (ms === 2000 ? later.push(go) : wait(go, ms)));
  // i18next 는 node_modules 라 resetModules 로 새로 생기지 않는다. 앞 시험의 언어와 듣는 이를 물려받지 않게 한다.
  vi.doMock('i18next', () => ({ default: createInstance() }));
  vi.stubGlobal('fetch', async (url: string) => {
    const [, lang, ns] = /locales\/(\w+)\/(\w+)\.json/.exec(url)!;
    asked.push(lang);
    if (lang === broken) return new Response('', { status: 404 });
    if (lang === 'en') await english;
    if (lang === 'ko') await korean;
    return new Response(JSON.stringify(ns !== 'ui' ? {} : ({ ko: KOREAN, en: ENGLISH, ja: { hello: 'こんにちは' } })[lang]));
  });
});
afterEach(() => { act(() => root.unmount()); document.body.replaceChildren(); vi.doUnmock('i18next'); vi.unstubAllGlobals(); localStorage.clear(); });

/** 창을 새로 켠 것처럼 번역부터 다시 읽는다. */
async function open(key: string) {
  const { i18next } = await import('../i18n');
  const { useTranslation } = await import('react-i18next');
  function Word(): ReactElement {
    const { t } = useTranslation();
    drawn += 1;
    return <p>{t(`ui:${key}`)}</p>;
  }
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(<Word />));
  return i18next;
}
const word = (): string | null => document.body.textContent;
const settle = (): Promise<void> => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
const afterTwoSeconds = (): Promise<void> => act(async () => { later.splice(0).forEach((go) => go()); });

it('한국어 창에서 영어가 안 와도 글이 서고, 영어는 2초 뒤에 묻는다', async () => {
  await open('hello');
  await settle();
  expect(word()).toBe('안녕');
  expect(asked).not.toContain('en');
  await afterTwoSeconds();
  expect(asked).toContain('en');
});

it('빠진 글은 영어가 온 뒤 영어로 채운다', async () => {
  await open('only');
  await settle();
  await afterTwoSeconds();
  expect(word()).toBe('only');
  sendEnglish();
  await settle();
  expect(word()).toBe('Only in English');
});

it('한국어가 늦게 와 키 이름으로 먼저 그려졌어도, 빠진 글이 없으면 영어가 왔을 때 다시 그리지 않는다', async () => {
  let sendKorean = (): void => {};
  korean = new Promise((done) => { sendKorean = done; });
  const i18next = await open('hello');
  await settle();
  expect(word()).toBe('hello');
  sendKorean();
  await settle();
  expect(word()).toBe('안녕');
  const before = drawn;
  await afterTwoSeconds();
  sendEnglish();
  await settle();
  expect(i18next.hasResourceBundle('en', 'ui')).toBe(true);
  expect(drawn).toBe(before);
});

it('영어가 오기 전에 언어를 바꿔도 키 이름이 보이지 않는다', async () => {
  const i18next = await open('hello');
  await settle();
  expect(word()).toBe('안녕');
  const seen: string[] = [];
  const watch = new MutationObserver(() => seen.push(word() ?? ''));
  watch.observe(document.body, { subtree: true, characterData: true, childList: true });
  await act(async () => { const turned = i18next.changeLanguage('en'); sendEnglish(); await turned; });
  watch.disconnect();
  expect(seen).toEqual(['Hello']);
});

it('영어를 받는 사이 일본어로 바꾸면 일본어만 기다린다', async () => {
  const i18next = await open('hello');
  await settle();
  expect(word()).toBe('안녕');
  await afterTwoSeconds();
  expect(asked).toContain('en');
  await act(async () => { void i18next.changeLanguage('ja'); });
  await settle();
  expect(word()).toBe('こんにちは');
});

it('고른 언어를 못 받으면 영어를 미루지 않는다', async () => {
  broken = 'ko';
  sendEnglish();
  await open('hello');
  await settle();
  expect(word()).toBe('Hello');
  expect(later).toHaveLength(0);
});
