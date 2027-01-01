/**
 * lib/hidden-word.ts — 서버가 비밀번호와 키를 가린 자리의 표식을 화면의 언어로 바꾼다
 *
 * 서버는 화면의 언어를 모르고, 표식은 기록과 견줄 때도 쓰인다. 그래서 표식은 그대로 두고 답을 읽는 입구에서 바꾼다.
 * 보이는 글, 복사하는 글, 내보내는 글이 모두 같은 값에서 나온다.
 *
 * 의존성: types 의 HIDDEN. 호출 흐름: stores/show-hidden-word.ts(답) · schema/sse-schema.ts(실시간 글) → inWords
 */
import { HIDDEN } from '../../../types/src/hide-secrets';

let word = HIDDEN;
/** 이 창이 가린 자리를 받은 적이 있나. 없으면 언어를 바꿔도 다시 읽을 것이 없다. */
let met = false;

export const hasHidden = (text: string): boolean => text.includes(HIDDEN);

/** 서버가 보낸 글(JSON 그대로)의 표식을 지금 언어의 말로 바꾼다. */
export function inWords(text: string): string {
  if (!hasHidden(text)) return text;
  met = true;
  return word === HIDDEN ? text : text.replaceAll(HIDDEN, word);
}

/** 쓸 말을 정한다. null 은 아직 모르는 것이다. 들고 있는 값을 바꿔야 하면 앞의 말과 새 말을 준다. */
export function setHiddenWord(next: string | null): { was: string; now: string } | null {
  const was = word;
  word = next ?? HIDDEN;
  return word !== was && met ? { was, now: word } : null;
}

/** 받아 둔 값 안의 말을 바꾼다. 바뀐 것이 없으면 받은 것을 그대로 준다. */
export function reword<T>(value: T, was: string, now: string): T {
  if (typeof value === 'string') return value.replaceAll(was, now) as T;
  if (value === null || typeof value !== 'object' || !(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)) return value;
  let copy: Record<string, unknown> | null = null;
  for (const [key, old] of Object.entries(value)) {
    const next = reword(old, was, now);
    if (next === old) continue;
    copy ??= (Array.isArray(value) ? value.slice() : { ...value }) as Record<string, unknown>;
    copy[key] = next;
  }
  return (copy ?? value) as T;
}
