/**
 * labels-apart.test.ts — 그림 안의 글자끼리 겹치지 않고, 셈이 깨진 글이 없다: 테마 × 기간과 대화 × 너비 × 네 언어.
 *
 * 캔버스에 실제로 적힌 글의 네모를 견주므로, 자리를 정하는 함수를 거치지 않고 적은 글도 걸린다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../locales/en/ui.json';
import ja from '../../../locales/ja/ui.json';
import ko from '../../../locales/ko/ui.json';
import zh from '../../../locales/zh/ui.json';
import { contextTexts } from '../../components/picture/context-words';
import { seatLabels } from '../../components/picture/seats';
import { usedName } from '../../components/picture/words';
import { i18next } from '../../lib/i18n';
import { drawings, LANGS, touching, wordsIn, type Written } from '../../test-support/drawn-pictures';
import { openRoom } from '../../test-support/theme-room';
import { folders } from '../folders';
import type { ThemePictures, ThemeValues } from '../types';

const WORDS = { ko, en, ja, zh };
/** 창의 너비와 높이, 왼쪽 메뉴의 너비. */
const WINDOWS = [[720, 600, 84], [960, 700, 200], [1200, 875, 200]] as const;

const written: Written[] = [];
beforeEach(() => { written.length = 0; openRoom(written); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each(Object.keys(folders.pictures).map((path) => [path.split('/')[1], path]))('%s', (theme, path) => {
  it.each(drawings('ko', ko).filter((d) => d.kind === 'day' || d.kind === 'talk').map((d, i) => [d.name, i] as const))('%s', async (name) => {
    await folders.pictures[path]();
    const found: string[] = [];
    for (const lang of LANGS) {
      const { kind, days, values } = drawings(lang, WORDS[lang]).find((d) => d.name === name)!;
      for (const [width, height, menu] of WINDOWS) {
        written.length = 0;
        const room = kind === 'day'
          ? { width, height, inset: { top: 190, right: width > 1000 ? 304 : 12, bottom: 130, left: menu + 16, text: menu + 420, say: menu + 360 } }
          : { width: width - menu - 40, height: Math.round(height * .55) };
        // 문서에 붙은 칸에만 그리는 테마가 있다
        const box = document.body.appendChild(document.createElement('div'));
        (window.SpyTheme![theme][kind] as ThemePictures['day'])(box, values as never, {
          ...room, dark: true, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn(lang, WORDS[lang], days),
        }).destroy();
        box.remove();
        expect(written.length, `${lang} ${width}: 적힌 글`).toBeGreaterThan(0);
        found.push(...touching(written).map((pair) => `${lang} ${width}: ${pair}`));
        found.push(...written.filter((w) => /NaN|undefined|Infinity|\[object/.test(w.text)).map((w) => `${lang} ${width}: 깨진 글 「${w.text}」`));
        const word = (values as ThemeValues['talk']).scale.word;
        expect(written.map((w) => w.text), `${lang} ${width}: 눈금의 이름은 수와 떨어지지 않는다`).not.toContain(word);
        if (kind === 'day' && days === null) {
          const { yesterday, today } = wordsIn(lang, WORDS[lang], days);
          // 시계는 바늘이 오늘이 어디까지인지를 말한다
          expect(written.map((w) => w.text), `${lang} ${width}: 어제와 오늘`).toEqual(expect.arrayContaining(theme === 'clock' ? [yesterday] : [yesterday, today]));
        }
      }
    }
    expect(found).toEqual([]);
  }, 30_000);
});

describe.each(Object.keys(folders.pictures).map((path) => [path.split('/')[1], path]))('%s: 컨텍스트의 기준을 적은 대화', (theme, path) => {
  afterEach(async () => { await i18next.changeLanguage('ko'); });
  it.each([['자동 압축 기준', { max: 400_000, why: 'default' }], ['모델의 한도', { max: 1_000_000, why: 'model' }], ['소수점이 든 모델의 한도', { max: 1_500_000, why: 'model' }]] as const)('%s: 글이 겹치지 않고, 모델의 한도로 나눴으면 그 수가 보인다', async (_, base) => {
    await folders.pictures[path]();
    const found: string[] = [];
    for (const lang of LANGS) {
      await i18next.changeLanguage(lang);
      const say = (key: string, vars: Record<string, unknown> = {}): string => (WORDS[lang] as Record<string, string>)[key.replace(/^ui:/, '')]!.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(vars[name]));
      const text = { ...wordsIn(lang, WORDS[lang], null), ...contextTexts(say, base) };
      for (const { name, values } of drawings(lang, WORDS[lang]).filter((d) => d.kind === 'talk')) {
        for (const share of [.25, .41, .99]) {
          const talk = values as ThemeValues['talk'];
          const cells = talk.cells.map((c, i) => ({ ...c, peak: Math.round(base.max * share * (i + 1) / talk.cells.length), window_max: base.max }));
          for (const [width, height, menu] of WINDOWS) {
            written.length = 0;
            const box = document.body.appendChild(document.createElement('div'));
            (window.SpyTheme![theme] as ThemePictures).talk(box, { ...talk, cells }, { width: width - menu - 40, height: Math.round(height * .55), dark: true, pick: null, motion: false, pace: 'still', seat: seatLabels, text }).destroy();
            box.remove();
            const at = `${lang} ${width} ${name} ${share}`, all = written.map((w) => w.text).join(' ');
            found.push(...touching(written).map((pair) => `${at}: ${pair}`), ...written.filter((w) => w.left < 0 || w.right > width - menu - 40).map((w) => `${at}: 「${w.text}」가 밖으로 나감`));
            // 시계의 가운데 글은 점선(반지름의 30%까지) 안에 든다
            const dots = Math.min(width - menu - 40, Math.round(height * .55)) * .3;
            if (theme === 'clock') found.push(...written.filter((w) => text.filled.includes(w.text) && w.right - w.left > dots).map((w) => `${at}: 「${w.text}」가 점선을 넘음`));
            if (!all.includes(`${Math.round(share * 100)}%`)) found.push(`${at}: 몫이 없음`);
            else if (base.why === 'model' && !all.includes(usedName(base.max))) found.push(`${at}: 무엇으로 나눴는지 없음`);
          }
        }
      }
    }
    expect(found).toEqual([]);
  }, 30_000);
});

it('돌: 낮고 넓은 대화 그림에서 눈금의 글이 왼쪽의 돌 위에 앉지 않는다', async () => {
  await folders.pictures['./stone/pictures.js']();
  const box = document.body.appendChild(document.createElement('div'));
  const [height, n] = [200, 50];
  // 처음 몇 막대만 낮아, 눈금의 글이 설 곳은 그 위뿐이다.
  const cells = Array.from({ length: n }, (_, i) => ({ at: Date.UTC(2027, 0, 1) + i * 600_000, turnId: `t${i}`, turns: 1, human: 1, weight: i < 6 ? 15 : 60 + (i * 37) % 40, model: null, peak: 50, window_max: 100, tools: {}, edits: 0, failed: 0, compacted: 0, rest_before_min: 0 }));
  const values = { view: 'talk', id: 'a', cells, marks: [], ended: true, scale: { max: 100, ticks: [50], word: '요청 1개의 사용량' } };
  (window.SpyTheme!.stone as ThemePictures).talk(box, values as never, { width: 590, height, dark: true, pick: null, motion: false, pace: 'still', seat: seatLabels, text: wordsIn('ko', ko, null) }).destroy();
  box.remove();
  expect(written.length).toBeGreaterThan(0);
  expect(written.filter((w) => w.left < height * .98).map((w) => w.text)).toEqual([]);
});
