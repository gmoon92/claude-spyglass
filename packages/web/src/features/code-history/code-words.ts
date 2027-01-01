/**
 * features/code-history/code-words.ts — 찾는 글이 코드인지 가리고, 붙여 넣은 글에서 찾을 줄을 고르고, 주소를 짓는다(순수)
 */
import type { CodeChange, CodeEdit, CodeFileResponse, CodeHit } from '@spyglass/types';
import { codeLine, isTellingLine } from '../../../../types/src/code-history';
import { FIND_PATH } from '../../app/browse-route';

/** 말에는 잘 없고 코드에는 흔한 것. 이것이 있을 때만 「이 줄을 추가한 기록이 없습니다」라고 답한다. */
const CODE_MARKS = /[{}[\];=<>$]|\w\(|\/\/|^\s*[@#.*]|^(?:import|const|return|def)\s/;
export const looksLikeCode = (q: string): boolean => CODE_MARKS.test(q);

/** 여러 줄을 붙여 넣으면 가장 알아보기 쉬운 줄 하나로 찾는다. 한 줄이면 null 이고 그대로 둔다. */
export function lineToFind(pasted: string): string | null {
  const lines = pasted.split(/\r?\n/).map(codeLine).filter(Boolean);
  if (lines.length < 2 || !lines.some((l) => looksLikeCode(l) && isTellingLine(l))) return null;
  return lines.reduce((a, b) => (b.length > a.length ? b : a));
}

/** 그 파일을 연 자리. line 은 그 줄의 글, at 은 줄 번호다. 둘 다 있으면 at 이 먼저다. */
export const codePath = (file: string, { line, at }: { line?: string; at?: number } = {}): string =>
  `${FIND_PATH}?${new URLSearchParams({ file, ...(line !== undefined && { line }), ...(at !== undefined && { at: String(at) }) })}`;

/** 처음 고를 줄. 말한 줄이 없으면 가장 새로 추가한 줄이다. */
export function firstLine({ lines, hits }: Pick<CodeFileResponse, 'lines' | 'hits'>, line: string | null, at: number | null): number {
  if (at !== null && at >= 1 && at <= lines.length) return at - 1;
  const named = line === null ? -1 : lines.findIndex((l) => codeLine(l.text) === codeLine(line));
  if (named >= 0) return named;
  const newest = hits.reduce((a, h, i) => (h.kind === 'edit' && (a < 0 || h.at > hits[a]!.at) ? i : a), -1);
  return Math.max(0, lines.findIndex((l) => l.hit !== null && (newest < 0 || l.hit === newest)));
}

export const DAYS = 30;

/** 오늘에서 세어 며칠째 칸인가. 29 가 오늘이고, 30일보다 앞이면 음수다. */
export function dayCell(at: number, now: number): number {
  const day = (ms: number): number => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000; };
  return DAYS - 1 - (day(now) - day(at));
}

/** 30일의 날마다 이 파일을 고친 요청의 수. 한 요청이 여러 번 고쳐도 하나다. */
export function daysOf(edits: readonly CodeEdit[], now: number): { hits: number[]; talks: number; requests: number } {
  const days = Array.from({ length: DAYS }, () => new Set<string>());
  const talks = new Set<string>();
  const requests = new Set<string>();
  for (const e of edits) {
    const turn = `${e.sessionId} ${e.turnId ?? e.id}`;
    const cell = days[dayCell(e.at, now)];
    if (!cell) continue;
    cell.add(turn);
    talks.add(e.sessionId);
    requests.add(turn);
  }
  return { hits: days.map((d) => d.size), talks: talks.size, requests: requests.size };
}

const TINTS = 5;
/** 대화마다의 색, 먼저 나온 것부터. 다섯을 넘으면 색을 주지 않는다. 같은 색이 두 대화를 가리키지 않게 한다. */
export function tintsOf(lines: CodeFileResponse['lines'], hits: readonly CodeHit[]): Map<string, string> {
  const talks = [...new Set(lines.flatMap((l) => (l.hit === null ? [] : [hits[l.hit]!.sessionId])))];
  return new Map(talks.slice(0, TINTS).map((id, i) => [id, `var(--t${i + 1})`]));
}

/** 복사할 글. 명령은 바뀐 줄의 표시가 없으므로 글 그대로다. */
export const diffText = ({ diff }: Pick<CodeChange, 'diff'>): string => {
  const plain = diff.every((l) => l.mark === ' ');
  return diff.map((l) => (plain ? l.text : `${l.mark}${l.text}`)).join('\n');
};
