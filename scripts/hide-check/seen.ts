/** seen.ts — 지어낸 값 가운데 이 조각이 맡은 것을 만들고, 답에 남은 것을 찾는다. */
import { GRAM, isWhole, KINDS, longestLeft, make, type Made } from '../../packages/types/src/__tests__/random-keys';

export const COUNT = 200;
const part = Number(process.env.HIDE_CHECK_PART ?? 0), parts = Number(process.env.HIDE_CHECK_PARTS ?? 1);
/** 맡은 종류와 값. extra 는 every-route.ts 의 기록에 넣는 하나다. */
export const MINE = KINDS.flatMap(([kind], at) => {
  if (at % parts !== part) return [];
  const list = make(at, COUNT + 1);
  return [{ at, kind, values: list.slice(0, COUNT), extra: list[COUNT]! }];
});

/** 시각과 번호와 지문에 우연히 들어 있는 글자, 그리고 OpenAI 의 키마다 똑같은 가운데 글자는 값으로 보지 않는다. */
const COMMON = /^[0-9a-f-]+$|^t3blbkfj$/;
/** 여덟 글자 → 그것이 든 값. 찾기와 묶기는 소문자로 바꾼 글을 쓰므로 소문자로 견준다. */
const grams = new Map<string, Made>();
for (const { values, extra } of MINE) for (const made of [...values, extra]) {
  const low = made.secret.toLowerCase();
  for (let i = 0; i + GRAM <= low.length; i++) if (!COMMON.test(low.slice(i, i + GRAM))) grams.set(low.slice(i, i + GRAM), made);
}

export interface Left { kind: string; /** 가장 길게 이어져 남은 글자. */ chars: number; whole: boolean }
/** 글에 남은 값마다 하나. */
export function leftIn(text: string): Left[] {
  const low = text.toLowerCase();
  const found = new Set<Made>();
  for (const { 0: run } of low.matchAll(/[\w+/=.~!#%^*$-]{8,}/g)) for (let i = 0; i + GRAM <= run.length; i++) {
    const made = grams.get(run.slice(i, i + GRAM));
    if (made) found.add(made);
  }
  return [...found].map(({ kind, secret }) => {
    const chars = longestLeft(secret.toLowerCase(), low);
    return { kind, chars, whole: isWhole(chars, secret) };
  });
}

/** 한 조각의 결과. 자리마다 몇 번 물었고 무엇이 남았나. */
export interface Result { where: Record<string, { asked: number; hid: number; left: Left[] }>; silent: string[] }
export const emptyResult = (): Result => ({ where: {}, silent: [] });
export function note(result: Result, where: string, text: string): void {
  const one = (result.where[where] ??= { asked: 0, hid: 0, left: [] });
  one.asked++;
  one.hid += text.split('[가림]').length - 1;
  one.left.push(...leftIn(text));
}
