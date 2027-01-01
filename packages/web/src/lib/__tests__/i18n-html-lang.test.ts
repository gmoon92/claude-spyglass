/** i18n-html-lang.test.ts — 앱 안에서 언어를 바꾸면 html 의 lang 도 바뀐다(글꼴이 :lang() 으로 갈린다) */
import { expect, it } from 'vitest';
import i18next from '../i18n';

it('바꾼 언어가 html 의 lang 이 된다', async () => {
  for (const lang of ['ja', 'zh', 'ko']) {
    await i18next.changeLanguage(lang);
    expect(document.documentElement.lang).toBe(lang);
  }
});
