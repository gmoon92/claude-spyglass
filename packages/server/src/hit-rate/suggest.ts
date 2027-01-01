/**
 * hit-rate/suggest.ts — 설명에 넣을 말과 반례 (HR3b 5.1, 기획 hitrate-plan 2절)
 *
 * 사람이 판정한 사례만 쓴다 — 판정 없이 후보만으로 넣을 말을 만들지 않는다(2절 마지막 줄). 이 파일은 순수하다.
 *  - 넣을 말: "맞음"(놓침) 프롬프트 ADD_MIN 개 이상에 나오는데 설명에는 없는 말. 많이 나온 순, 최대 WORDS_MAX 개.
 *  - 반례: "아님" 프롬프트 COUNTER_MIN 개 이상에 나오는 말(넣을 말과 겹치면 뺀다). 설명의 "쓰지 않을 때" 문장 후보.
 *  - 복사용 발췌: 맞음 최대 3, 아님 최대 2(판정 최근순). 가리기는 화면이 복사문을 만들 때 적용한다.
 *
 * 말 나누기(wordsOf): 어절 단위 표면형. 한국어는 끝의 조사·어미(SUFFIXES)를 한 번 떼어 "푸시해줘"·"푸시를" 을 "푸시" 로 모은다.
 *   두 글자 조각(match.ts)을 그대로 쓰면 "시해" 같은 말이 제안돼 사람이 읽을 수 없다. 영어는 소문자 낱말.
 *
 * @module server/hit-rate/suggest
 */

import { HIDDEN } from '@spyglass/types';

/** 넣을 말이 되려면 나와야 하는 "맞음" 프롬프트 수. */
export const ADD_MIN = 3;
/** 반례가 되려면 나와야 하는 "아님" 프롬프트 수. */
export const COUNTER_MIN = 2;
export const WORDS_MAX = 5;
export const MISSED_EXCERPTS_MAX = 3;
export const COUNTER_EXCERPTS_MAX = 2;

/** 어절 끝에서 한 번 떼는 조사·어미 — 긴 것부터 맞춘다. 떼고 두 글자 이상 남을 때만. */
const SUFFIXES = [
  '해주세요', '해주고', '해줄래', '주세요', '해줘요', '합니다', '했는데', '하는데', '에서는', '으로는', '에게서', '이라도',
  '해줘', '해봐', '하기', '하고', '해서', '했어', '하자', '해야', '하는', '하면', '해요', '할게', '까지', '부터', '에서',
  '에게', '으로', '처럼', '이랑', '해', '줘', '은', '는', '이', '가', '을', '를', '에', '의', '도', '로', '와', '과', '만', '랑',
];

/** 넣을 말·반례로 내지 않는 흔한 말(떼고 난 뒤 표면형). */
const STOP: ReadonlySet<string> = new Set([
  '이거', '그거', '저거', '이걸', '그걸', '여기', '거기', '지금', '그냥', '이제', '다시', '좀더', '정도', '모두', '전부', '그리고',
  '근데', '그래서', '그럼', '아니', '응', '확인', '진행', '작업',
  'the', 'and', 'for', 'with', 'this', 'that', 'please', 'you', 'can', 'are', 'was', 'not',
]);

const WORD = /[가-힣]+|[A-Za-z][A-Za-z0-9_-]*/g;

/** 원문 → 서로 다른 말들(표면형, 영어는 소문자). */
export function wordsOf(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.replaceAll(HIDDEN, ' ').matchAll(WORD)) {
    let w = m[0];
    if (/^[A-Za-z]/.test(w)) w = w.toLowerCase();
    else {
      for (const s of SUFFIXES) {
        if (w.length - s.length >= 2 && w.endsWith(s)) {
          w = w.slice(0, -s.length);
          break;
        }
      }
    }
    if (w.length >= 2 && !STOP.has(w)) out.add(w);
  }
  return [...out];
}

export interface JudgedText {
  verdict: 'yes' | 'no' | 'unknown';
  /** 그 묶음 프롬프트 발췌(원문 또는 요약). 없으면 null — 말 세기에서 빠진다. */
  text: string | null;
}

export interface Suggest {
  add_words: string[];
  counter_words: string[];
  missed_excerpts: string[];
  counter_excerpts: string[];
}

/** 말마다 나온 프롬프트 수 → 문턱 이상, 많은 순(같으면 먼저 나온 순). */
function frequent(texts: readonly string[], min: number): string[] {
  const count = new Map<string, number>();
  for (const t of texts) for (const w of wordsOf(t)) count.set(w, (count.get(w) ?? 0) + 1);
  return [...count].filter(([, c]) => c >= min).sort((a, b) => b[1] - a[1]).map(([w]) => w);
}

/** 부탁 min 개 이상에 나오는데 설명에는 없는 말(대소문자 무시, 부분 문자열). */
export function wordsToAdd(asks: readonly string[], description: string | null, min: number): string[] {
  const desc = (description ?? '').toLowerCase();
  return frequent(asks, min).filter((w) => !desc.includes(w.toLowerCase())).slice(0, WORDS_MAX);
}

/**
 * @param judged 판정 최근순.
 * @param description 지금 설명 — 이미 들어 있는 말(대소문자 무시, 부분 문자열)은 넣을 말에서 뺀다.
 */
export function buildSuggest(judged: readonly JudgedText[], description: string | null): Suggest {
  const yes = judged.filter((j) => j.verdict === 'yes' && j.text).map((j) => j.text!);
  const no = judged.filter((j) => j.verdict === 'no' && j.text).map((j) => j.text!);
  const add = wordsToAdd(yes, description, ADD_MIN);
  const addSet = new Set(add);
  const counter = frequent(no, COUNTER_MIN).filter((w) => !addSet.has(w)).slice(0, WORDS_MAX);
  return {
    add_words: add,
    counter_words: counter,
    missed_excerpts: yes.slice(0, MISSED_EXCERPTS_MAX),
    counter_excerpts: no.slice(0, COUNTER_EXCERPTS_MAX),
  };
}
