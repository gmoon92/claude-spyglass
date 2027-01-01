/**
 * 답의 첫 문장과 그 뒤의 글 — 화면마다 먼저 읽힐 한 문장이 같게 한 곳에 둔다.
 *
 * 호출자: queries/now.ts, queries/talks.ts
 */
import { hideSecrets } from '@spyglass/types';

const FIRST_MAX = 200;
const REST_MAX = 300;

/** 꾸밈 기호를 걷은 줄들. 표와 코드는 한 줄로 이으면 읽을 수 없어 뺀다. */
function linesOf(text: string): string[] {
  return text.replace(/^\s*(```|~~~)[\s\S]*?(^\s*\1|(?![\s\S]))/gm, '').split('\n').filter((l) => !/^\s*(\||[-=]{3,}\s*$)/.test(l))
    .map((l) => l.replace(/^[\s#>*+-]+/, '').replace(/\*\*|`/g, '').trim()).filter((l) => l !== '');
}

const sentence = (line: string): string => line.match(/^.*?[.!?。](?=\s|$)/)?.[0] ?? line;

export function firstSentence(text: string): string | null {
  return answerParts(text).first;
}

/**
 * rest 는 첫 문장 뒤의 글을 한 줄로 이은 것이고, 길면 문장 끝에서 자른다. 없으면 null.
 * 키는 나누기 전에 가린다. 나눈 뒤에는 여러 줄에 걸친 키의 머리와 몸이 떨어져 알아볼 수 없다.
 */
export function answerParts(text: string): { first: string | null; rest: string | null } {
  const [line, ...others] = linesOf(hideSecrets(text));
  if (line === undefined) return { first: null, rest: null };
  const first = sentence(line);
  const rest = [line.slice(first.length).trim(), ...others].filter((l) => l !== '').join(' ');
  return { first: first.slice(0, FIRST_MAX), rest: cut(rest) || null };
}

function cut(rest: string): string {
  if (rest.length <= REST_MAX) return rest;
  const head = rest.slice(0, REST_MAX);
  const end = Math.max(...['. ', '! ', '? ', '。'].map((e) => head.lastIndexOf(e)));
  return end > 0 ? head.slice(0, end + 1) : `${head.trimEnd()}…`;
}
