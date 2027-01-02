/**
 * trim/sentences.ts — 문서의 글에서 겹쳤는지 견줄 문장을 고른다. 파일도 DB 도 모른다.
 *
 * 제목, 표의 머리, 코드, 주소만 있는 줄은 뺀다. 여러 줄로 접어 쓴 문장은 이어서 본다.
 * 호출자: trim/docs.ts
 */

/** 이보다 길어야 센다. 짧은 문장은 우연히 같다. */
const LONGER_THAN = 30;
/** 코드와 주소를 뺀 글자가 이만큼은 남아야 글이다. */
const LETTERS_MIN = 10;

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const FENCE = /^\s*(?:```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s/;
const TABLE_RULE = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+(?:\s*:?-{2,}:?\s*)?$/;
const TABLE_ROW = /^\s*\|/;
const ITEM = /^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+/;
const NOT_LETTERS = /`[^`]*`|https?:\S+|[~.]{0,2}\/[\w./-]+|[^\p{L}]/gu;

const isSentence = (s: string): boolean => s.length > LONGER_THAN && s.replace(NOT_LETTERS, '').length >= LETTERS_MIN;

/** 나온 차례대로, 같은 문장은 한 번. */
export function sentencesOf(text: string): string[] {
  const found = new Set<string>();
  let part = '';
  const close = (): void => {
    for (const s of part.replace(/\s+/g, ' ').trim().split(/(?<=[.!?。！？])\s+/)) if (isSentence(s)) found.add(s);
    part = '';
  };
  const lines = text.replace(FRONTMATTER, '').split(/\r?\n/);
  let fenced = false;
  for (const [i, line] of lines.entries()) {
    if (FENCE.test(line)) {
      close();
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (line.trim() === '' || HEADING.test(line) || TABLE_RULE.test(line)) {
      close();
      continue;
    }
    if (TABLE_ROW.test(line)) {
      close();
      if (TABLE_RULE.test(lines[i + 1] ?? '')) continue;
      part = line.replaceAll('|', ' ');
      close();
      continue;
    }
    if (ITEM.test(line)) close();
    part += `${line.replace(ITEM, '').replace(/^\s*>\s?/, '')} `;
  }
  close();
  return [...found];
}
