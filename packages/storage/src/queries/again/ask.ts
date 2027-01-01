/**
 * 부탁할 글의 재료 — 막힌 줄, 그때 쓴 것의 둘레, 바로 다음에 통한 것. 본문은 화면의 언어 파일에 있고 여기서는 채울 것만 고른다.
 *
 * 기록을 그대로 부으면 앞선 명령의 출력과 상관없는 명령이 섞여 까닭을 헷갈리게 한다. 막힌 곳 둘레만 남긴다.
 * 호출자: queries/again/one.ts
 */
import { basename } from 'node:path';
import { hideFields, hideSecrets, type AgainAsk, type AgainHit } from '@spyglass/types';
import { localDay } from '../find';
import { isErrorLine } from './wall-line';
import type { Wall } from './walls';

export interface Case extends Wall { sessionId: string; turnId: string | null; next: AgainHit['next']; worked: AgainHit['next'] }

const MAX_CASES = 3;
const LINE_MAX = 500;
const WIDTH = 240;
/** 막힌 곳을 못 찾으면 보이는 줄 수. */
const HEAD_LINES = 6;
/** 통한 것이 막힌 것과 이만큼은 같아야 같은 일을 다시 한 것으로 본다. */
const ALIKE = 0.5;
const COMPARE_CHARS = 1_500;

/** 한 일을 글로. 명령이면 명령 그대로, 파일을 다루는 도구면 경로, 나머지는 준 것 모두. 비밀번호와 키는 가린다. */
export function didOf(tool: string, input: Record<string, unknown>): string | null {
  const only = tool === 'Bash' ? input.command : input.file_path ?? input.notebook_path ?? input.text;
  if (typeof only === 'string') return hideSecrets(only);
  // 글로 이어 붙인 뒤에는 어디까지가 값인지 모른다.
  const lines = Object.entries(hideFields(input)).filter(([k]) => k !== 'tabId')
    .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
  return lines.length > 0 ? lines.join('\n') : null;
}

/** 서로 다른 대화의 새것 셋으로 만든다 — 한 대화에서 이어 난 것 셋이면 까닭이 하나로 보인다. cases 는 새것부터다. */
export function askOf(cases: Case[]): AgainAsk | null {
  const talks = new Set<string>();
  const picked = cases.filter(({ sessionId }) => !talks.has(sessionId) && talks.add(sessionId)).slice(0, MAX_CASES);
  if (picked.length === 0) return null;
  const made = picked.map((c) => {
    const error = hideSecrets(c.failure.error);
    const words = wordsOf(error, hideSecrets(c.line.raw));
    const did = didOf(c.failure.tool, c.failure.input);
    return {
      day: localDay(c.at),
      line: blockedLines(error, hideSecrets(c.line.raw)).slice(0, LINE_MAX),
      did: did === null ? '' : nearby(did, words),
      worked: did !== null && c.worked?.did && isAlike(did, c.worked.did, c.failure.input) ? nearby(c.worked.did, words) : null,
    };
  });
  const result = {
    cases: made.map(({ day, line, did }) => ({ day, line, did })),
    worked: made.flatMap(({ worked }, i) => (worked === null ? [] : [{ n: i + 1, did: worked }])),
  };
  const ticks = [...result.cases.flatMap((c) => [c.line, c.did]), ...result.worked.map((w) => w.did)].flatMap((t) => t.match(/`+/g) ?? []);
  return { ...result, fence: '`'.repeat(Math.max(3, ...ticks.map((t) => t.length + 1))) };
}

/** 묶인 줄과, 같은 막힘을 말하는 바로 옆 줄. */
function blockedLines(error: string, raw: string): string {
  const lines = error.split('\n').map((l) => l.trim());
  const at = lines.findIndex((l) => l.includes(raw));
  if (at < 0) return raw;
  return [at - 1, at, at + 1].filter((i) => i === at || (lines[i] !== undefined && isErrorLine(lines[i]!))).map((i) => lines[i]).join('\n');
}

const NOT_NAMES = /^(?:\(eval\)|zsh|bash|sh|error|fatal|line|\d+)$/i;
/** 오류에 나온 이름 — 따옴표 안, 경로, 선택값, 맨 앞의 프로그램 차례. */
function wordsOf(error: string, raw: string): string[] {
  const quoted = [...raw.matchAll(/["'`‘“]([^"'`’”]{2,200})["'`’”]/g)].map((m) => m[1]!);
  const paths = raw.match(/[^\s:'"`,()]*[/.][^\s:'"`,)]{2,}/g) ?? [];
  const options = raw.match(/(?<=\s)--?[\w-]+/g) ?? [];
  const program = raw.split(':').map((s) => s.trim()).filter((s) => /^[\w.-]+$/.test(s));
  return [...new Set([...quoted, ...paths, ...options, ...program])].filter((w) => w.length > 1 && !NOT_NAMES.test(w) && error.includes(w));
}

/** 그 낱말이 든 줄과 앞뒤 한 줄. 없으면 첫 여섯 줄. */
function nearby(did: string, words: string[]): string {
  const lines = did.split('\n');
  for (const word of words) {
    const at = lines.findIndex((l) => hasWord(l, word));
    if (at >= 0) return lines.slice(Math.max(0, at - 1), at + 2).map((l) => centered(l, word)).join('\n');
  }
  return lines.slice(0, HEAD_LINES).map((l) => centered(l)).join('\n');
}

/** 짧은 이름은 다른 낱말 안에서도 나오므로 홀로 선 것만 본다. */
const hasWord = (line: string, word: string): boolean => (word.length > 3 ? line.includes(word)
  : new RegExp(`(?<![\\w-])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(line));

function centered(line: string, word = ''): string {
  if (line.length <= WIDTH) return line;
  const at = line.indexOf(word);
  const start = word === '' || at < 0 ? 0 : Math.min(Math.max(0, at + Math.floor(word.length / 2) - WIDTH / 2), line.length - WIDTH);
  return `${start > 0 ? '…' : ''}${line.slice(start, start + WIDTH)}${start + WIDTH < line.length ? '…' : ''}`;
}

/** 파일을 여는 도구는 파일 이름이 같을 때만. */
function isAlike(before: string, after: string, input: Record<string, unknown>): boolean {
  if (typeof input.file_path === 'string' && basename(before) !== basename(after)) return false;
  const [a, b] = [before, after].map((t) => pairs(t.slice(0, COMPARE_CHARS))) as [Map<string, number>, Map<string, number>];
  let both = 0;
  for (const [p, n] of a) both += Math.min(n, b.get(p) ?? 0);
  const size = (m: Map<string, number>): number => [...m.values()].reduce((x, y) => x + y, 0);
  return both * 2 >= ALIKE * (size(a) + size(b));
}

function pairs(text: string): Map<string, number> {
  const count = new Map<string, number>();
  for (let i = 0; i + 2 <= text.length; i++) count.set(text.slice(i, i + 2), (count.get(text.slice(i, i + 2)) ?? 0) + 1);
  return count;
}
