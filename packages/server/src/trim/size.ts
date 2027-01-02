/**
 * trim/size.ts — 글의 토큰을 어림하고, 대화를 시작할 때 실린 글에서 문서 하나의 설명을 찾는다.
 *
 * 호출자: trim/docs.ts
 */
import { TOKENS_PER_WORD } from '@spyglass/storage';
import { piecesOf } from '../domain/sent-text';

/** 영어가 아닌 글자 하나의 토큰. 첫 호출의 입력 토큰과 글자 수를 견주면 모델에 따라 1.4 ~ 1.7 이다. */
const TOKENS_PER_FOREIGN = 1.5;
const WORDS = /[A-Za-z]+|\d+|[^\w\s\u0080-\uffff]/g;
const FOREIGN = /[\u0080-\uffff]/g;

export const textTokens = (text: string): number =>
  Math.round((text.match(WORDS)?.length ?? 0) * TOKENS_PER_WORD + (text.match(FOREIGN)?.length ?? 0) * TOKENS_PER_FOREIGN);

/** 스킬과 에이전트의 목록 한 줄의 머리: 「- 이름: 설명」이나 「- 이름」. 설명 안의 「- 글」은 이 꼴이 아니다. */
const ENTRY = /^- ([A-Za-z0-9][\w:.-]*?)(?::[ \t]|[ \t]*$)/gm;
/** 설명이 끝나는 곳. */
const END = /\n[ \t]*\n|\n(?=#|<\/)/;

/** 첫 호출의 본문에 실린 스킬, 에이전트, 명령의 이름 → 그 줄 모두. 설명이 여러 줄이면 함께 든다. */
export function listedDocs(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const piece of piecesOf(JSON.parse(body) as Parameters<typeof piecesOf>[0]).pieces) {
    if (piece.kind !== 'skills' && piece.kind !== 'others' && piece.kind !== 'guide' && piece.kind !== 'tools') continue;
    const text = piece.text();
    const heads = [...text.matchAll(ENTRY)];
    for (const [i, head] of heads.entries()) {
      const whole = text.slice(head.index, heads[i + 1]?.index ?? text.length);
      const end = whole.search(END);
      if (!out.has(head[1]!)) out.set(head[1]!, (end < 0 ? whole : whole.slice(0, end)).trim());
    }
  }
  return out;
}
