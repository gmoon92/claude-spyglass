/**
 * test-support/drawn-pictures.ts — 진짜 테마의 그림을 시험에서 그려 보는 값과 흉내 캔버스. 값은 모두 지어냈다.
 * 모습은 보지 않는다. 끝나는지(drawing-ends)와 글자가 겹치는지(labels-apart)를 본다.
 */
import type { DayHour } from '@spyglass/types';
import { withDone } from '../components/picture/alive';
import type { PictureKind, PictureText } from '../themes/types';

const HOUR = 3_600_000;
const NOW = Date.UTC(2027, 0, 1, 15, 20);
const START = Math.floor(NOW / HOUR) * HOUR;

export const LANGS = ['ko', 'en', 'ja', 'zh'] as const;
export type Lang = (typeof LANGS)[number];
/** 언어 파일(locales/<언어>/ui.json)에서 읽은 글. */
export type Words = Record<string, string>;

export function wordsIn(lang: Lang, words: Words, days: number | null): PictureText {
  const say = (key: string): string => words[`picture.${key}`];
  const on = (options: Intl.DateTimeFormatOptions) => (at: number): string => new Intl.DateTimeFormat(lang, { timeZone: 'UTC', ...options }).format(at);
  const hour = on({ hour: 'numeric', hourCycle: lang === 'en' ? 'h12' : 'h23' });
  return {
    now: say('now'), today: say('today'), yesterday: say('yesterday'), typical: say('typical'), first: say('first'), last: say('last'), full: say('full'), filled: say('filled'),
    fill: say('fill').replace('{{n}}', '{n}'), used: say('used-today'), span: days === null ? undefined : say('span').replace('{{n}}', String(days)),
    hour: (at) => ({ 0: say('midnight'), 12: say('noon') })[new Date(at).getUTCHours()] ?? hour(at),
    clock: on({ hour: 'numeric', minute: '2-digit', hourCycle: lang === 'en' ? 'h12' : 'h23' }),
    day: on(days !== null && days <= 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' }),
  };
}

export interface Drawing { name: string; kind: PictureKind; days: number | null; values: unknown }

export function drawings(lang: Lang, words: Words): Drawing[] {
  const format = (n: number): string => new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n * 1e5);
  const scaleOf = (key: string, more = {}) => ({ max: 90, ticks: [25, 50], word: words[`picture.${key}`], format, ...more });
  const talks = ['a', 'b', 'c'].map((id) => ({ id, name: `아주 길어서 한 줄에 다 들지 않는 대화 이름 ${id}` }));
  const marks = [
    { kind: 'waiting', at: NOW - HOUR, talkId: 'a', text: '명령을 실행해도 되나' }, { kind: 'running', at: NOW, talkId: 'b', text: '파일을 고치는 중' },
    { kind: 'stuck', at: NOW - 11 * HOUR, talkId: 'c', text: '없는 파일' }, ...[2, 3, 4, 9].map((h) => ({ kind: 'clear', id: `w${h}`, at: NOW - h * HOUR, name: '되풀이된 오류' })),
  ];
  const days = (n: number) => Array.from({ length: n }, (_, i) => ({ day_start: START - 15 * HOUR - (n - 1 - i) * 24 * HOUR, weight: (i * 37) % 90, rest: 5, sessions: 2, a: (i * 11) % 30, b: (i * 7) % 20 }));
  const used = Array.from({ length: 24 }, (_, i) => ({ hour_ts: START - (23 - i) * HOUR, a: (i * 13) % 40, b: (i * 5) % 30, c: i % 5, rest: i % 4 }));
  const done = used.flatMap((h, i) => Array.from({ length: i % 8 }, (_, j) => ({ talkId: 'a', at: h.hour_ts + j * HOUR / 60, turnId: `a${i}-${j}`, files: j < i % 3 ? 1 : 0 })));
  /** 화면이 건네는 것과 같은 줄이 되게 앱의 함수를 거친다. 칸이 늘면 시험의 값도 함께 는다. */
  const hours = withDone(used as unknown as DayHour[], { live: [], done, stuck: [] }, NOW);
  const day = { now: NOW, view: 'day', hours, talks, scale: scaleOf('in-hour'), marks, typical: null, low: .6, season: 'winter', live: [{ talkId: 'b', rate: .5 }], sky: [{ from: NOW - 2 * HOUR, to: NOW, count: 5, level: .7, kind: 'rain', open: true, solved: false, talkId: 'b', tool: '찾기', text: '다섯 번 막힘' }] };
  /** 자정을 막 지난 하루. 「지금」이 어제와 오늘의 사이에 붙어 있다. */
  const early = { ...day, now: NOW - 14 * HOUR, hours: hours.map((h) => ({ ...h, hour_ts: h.hour_ts - 14 * HOUR })), marks: marks.map((m) => ({ ...m, at: m.at - 14 * HOUR })), sky: [] };
  const asked = { ...day, marks: [...marks, ...Array.from({ length: 8 }, (_, i) => ({ kind: 'waiting', at: NOW - (i + 2) * HOUR / 4, talkId: 'abc'[i % 3], text: '명령을 실행해도 되나' }))] };
  const many = (n: number, typical: number, ticks = [25, 50]) => ({ now: NOW, view: n > 7 ? 'month' : 'week', days: days(n), talks, scale: scaleOf('in-day', { ticks }), marks: [], typical });
  const talk = (n: number, more = {}) => ({
    one: null, scale: scaleOf('in-turn'), marks: [], ...more,
    cells: Array.from({ length: n }, (_, i) => ({
      at: NOW - (n - i) * HOUR / 2, turnId: `t${i}`, turns: 1, human: 1, weight: 10 + (i * 29) % 80, model: null, peak: i % 5 === 3 ? null : 40_000 + i * 150_000 / n, window_max: 200_000,
      tools: { Edit: i % 3 }, edits: i % 3, failed: i % 6 === 5 ? 2 : 0, compacted: i === 9 ? 1 : 0, rest_before_min: 0,
    })),
  });
  return [
    { name: '하루', kind: 'day', days: null, values: day },
    { name: '물음이 없는 하루', kind: 'day', days: null, values: { ...day, marks: marks.filter((m) => m.kind === 'stuck'), low: 0, sky: [] } },
    { name: '자정을 막 지난 하루', kind: 'day', days: null, values: early },
    { name: '물음이 아홉인 하루', kind: 'day', days: null, values: asked },
    { name: '기록 없는 하루', kind: 'day', days: null, values: { ...day, hours: [], talks: [], marks: [], live: [], sky: [], scale: scaleOf('in-hour', { max: 1, ticks: [] }) } },
    { name: '한 주', kind: 'day', days: 7, values: many(7, 40) },
    { name: '평소가 눈금에 붙은 한 주', kind: 'day', days: 7, values: many(7, 48) },
    { name: '30일', kind: 'day', days: 30, values: many(30, 27, [25, 32]) },
    { name: '요청 하나인 대화', kind: 'talk', days: null, values: talk(1) },
    { name: '대화', kind: 'talk', days: null, values: talk(20) },
    { name: '끝난 긴 대화', kind: 'talk', days: null, values: talk(60, { ended: true }) },
    { name: '작은 그림', kind: 'talkMini', days: null, values: { id: 'a', hour: 15.3, size: 1, did: 'edit', cells: [{ at: NOW - HOUR, calls: 2, weight: 10 }, { at: NOW, calls: 1, weight: 40 }] } },
    { name: '되풀이된 문제', kind: 'path', days: null, values: { id: 'p', kind: 'stuck', hits: Array.from({ length: 30 }, (_, i) => (i % 7 === 0 ? 2 : 0)), door: 24, goal: 42, ahead: 14, top: 2, stopped: false } },
  ];
}

/** 캔버스에 적힌 글 하나. 자리는 화면의 px 이다. */
export interface Written { text: string; left: number; top: number; right: number; bottom: number }

/** 한글과 한자는 글자 크기만큼, 나머지는 그 절반 남짓. 맥의 글꼴보다 조금 넓게 잡는다. */
const wide = (text: string, size: number): number => Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e80 ? .95 : ch === ' ' ? .3 : .6), 0) * size;

export interface Point { x: number; y: number }

/** 아무것도 그리지 않는 2D 캔버스. 글이 적힌 자리는 written 에, 칠한 세모의 세 점은 triangles 에 남긴다. 그림은 모두 두 배로 그린다(devicePixelRatio 2). */
export function paper(written: Written[] = [], triangles: Point[][] = []): unknown {
  const kept: Record<string | symbol, unknown> = { font: '12px x', textAlign: 'left', textBaseline: 'alphabetic' };
  let at = { x: 0, y: 0, a: 1, d: 1 };
  const saved: (typeof at)[] = [];
  const sizeNow = (): number => Number(/([\d.]+)px/.exec(String(kept.font))?.[1] ?? 12);
  let path: Point[] = [], straight = true;
  const go = (x: number, y: number): void => { path.push({ x: (at.x + x * at.a) / 2, y: (at.y + y * at.d) / 2 }); };
  const bent = (): void => { straight = false; };
  const nothing = () => ({ addColorStop() {}, setTransform() {} });
  const image = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) });
  const known: Record<string | symbol, unknown> = {
    save: () => { saved.push({ ...at }); }, restore: () => { at = saved.pop() ?? at; },
    setTransform: (a: number, _b: number, _c: number, d: number, x: number, y: number) => { at = { a, d, x, y }; },
    translate: (x: number, y: number) => { at = { ...at, x: at.x + x * at.a, y: at.y + y * at.d }; },
    scale: (x: number, y: number) => { at = { ...at, a: at.a * x, d: at.d * y }; },
    getTransform: () => ({ a: at.a, b: 0, c: 0, d: at.d, e: at.x, f: at.y }),
    measureText: (text: string) => ({ width: wide(String(text), sizeNow()), actualBoundingBoxAscent: 9, actualBoundingBoxDescent: 3 }),
    fillText: (text: string, x: number, y: number) => {
      const size = sizeNow(), w = wide(String(text), size), left = kept.textAlign === 'center' ? x - w / 2 : ['right', 'end'].includes(String(kept.textAlign)) ? x - w : x;
      const mid = kept.textBaseline === 'middle' ? y : y - size * .35;
      written.push({ text: String(text), left: (at.x + left * at.a) / 2, right: (at.x + (left + w) * at.a) / 2, top: (at.y + (mid - size * .5) * at.d) / 2, bottom: (at.y + (mid + size * .5) * at.d) / 2 });
    },
    beginPath: () => { path = []; straight = true; }, moveTo: go, lineTo: go, quadraticCurveTo: bent, bezierCurveTo: bent, arc: bent, ellipse: bent,
    fill: () => { if (straight && path.length === 3) triangles.push(path); },
    createImageData: image, getImageData: (_x: number, _y: number, w: number, h: number) => image(w, h),
    createLinearGradient: nothing, createRadialGradient: nothing, createConicGradient: nothing, createPattern: nothing,
  };
  // 시험이 바꿔 끼운 것이 먼저다
  return new Proxy(kept, { get: (_, key) => kept[key] ?? known[key] ?? (() => undefined), set: (_, key, value) => { kept[key] = value; return true; } });
}

/** 겹친 글의 짝. 같은 자리에 같은 글을 다시 그린 것은 하나로 본다. 글이 좌우 1px 도 떨어지지 않으면 겹친 것이다. */
export function touching(written: Written[]): string[] {
  const once = [...new Map(written.map((w) => [`${w.text}|${Math.round(w.left)}|${Math.round(w.top)}`, w])).values()].filter((w) => w.text);
  return once.flatMap((a, i) => once.slice(i + 1).filter((b) => a.left < b.right + 1 && a.right > b.left - 1 && a.top < b.bottom && a.bottom > b.top).map((b) => `「${a.text}」와 「${b.text}」`));
}
