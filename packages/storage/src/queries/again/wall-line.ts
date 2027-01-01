/**
 * 막힘의 글에서 묶을 한 줄을 고른다 — 같은 까닭으로 막힌 것이 한 줄로 모이게.
 *
 * 셸의 오류 글은 첫 줄이 「Exit code 1」이고 그 뒤에 여러 명령의 출력이 섞인다. 첫 줄로 묶으면 모두 하나가 되므로 오류의 모양을 한 줄을 찾는다.
 * 여기를 고치면 이미 센 날의 열쇠와 달라진다 — explain.ts 의 RULES_VERSION 을 올린다.
 * 호출자: queries/again/walls.ts, queries/again/ask.ts
 */
import { hideSecrets } from '@spyglass/types';

/** wall: 세울 것, path: 없는 파일을 열려 함, script: 한 번 쓰고 버리는 스크립트의 오류. 뒤의 둘은 늘 나지만 바로 넘어간다. */
export type WallSort = 'wall' | 'path' | 'script';
export interface WallLine { /** 경로와 숫자를 지운 한 줄. */ text: string; sort: WallSort; /** 고른 줄 그대로. */ raw: string }

const READ_LINES = 400;
const TEXT_MAX = 160;
/** 글자가 이보다 적게 남으면 무엇이 막혔는지 알 수 없다. */
const MIN_LETTERS = 8;
/** 셸 밖의 도구가 여러 일을 한 번에 하면 앞에 「[navigate] …」처럼 한 일이 먼저 온다. */
const STEP_LINE = /^\[/;

const EXIT_ONLY = /^Exit code \d+$/;
const ANSI = /\x1b\[[0-9;]*m/g;
/** 프로그램이 오류를 알릴 때의 모양. */
const ERROR_SHAPE = new RegExp([
  String.raw`^(?:\S+: )*(?:(?:fatal|error|ERROR|Error|panic|FAIL|FAILED|usage)\b[:\s]|[\w.]*(?:Error|Exception)\b)`,
  ': (?:command not found|No such file or directory|Permission denied|not a directory|Is a directory|Illegal byte sequence)',
  String.raw`: (?:illegal|invalid|unknown|unrecognized|unexpected) \w+`,
  String.raw`no such file or directory|no matches found|parse error|syntax error|\bnot found$|\btimed out\b|Connection refused|unable to |can(?:'|no)t `,
].join('|'));
/** 명령이 찍은 문서의 줄(목록, 표, 줄 번호) — 오류라는 낱말이 들어 있어도 오류가 아니다. */
const PRINTED = /^[-*#>|]|^\d+[:.\t]/;
const EXCEPTION = /^(?:[\w.]+\.)?\w*(?:Error|Exception|Exit|Interrupt)\b/;
const TRACEBACK = 'Traceback (most recent call last)';
const MISSING_FILE = /no such file or directory|File does not exist|ENOENT|Is a directory/i;
/** 명령을 통째로 한 낱말로 불렀다(변수에 담은 명령을 셸이 나누지 않음). 없는 파일이 아니라 부르는 법이 틀린 것이다. 빈칸이 든 경로는 아니다. */
const WHOLE_COMMAND = /(no such file or directory: )(?:(?:python3?|bash|sh|zsh|node|npm|npx|bun|git|ls|grep|env) \S|\S+ -{1,2}\w).*$/;
const HOOK_BLOCKED = /^\S*(?:PreToolUse|PostToolUse)\S* hook\b|\bhook (?:error|blocked|denied)\b/;

/** 오류를 알리는 줄인가. */
export const isErrorLine = (line: string): boolean => ERROR_SHAPE.test(line) && !PRINTED.test(line);

function chosenLine(tool: string, lines: string[]): string | null {
  if (tool !== 'Bash') {
    const inner = STEP_LINE.test(lines[0]!) ? lines.find((l) => !STEP_LINE.test(l) || /error|fail/i.test(l)) : undefined;
    return inner ?? lines[0]!;
  }
  const trace = lines.findIndex((l) => l.startsWith(TRACEBACK));
  const said = (trace < 0 ? lines : lines.slice(0, trace)).find(isErrorLine);
  if (said) return said;
  const thrown = trace < 0 ? undefined : lines.slice(trace + 1).find((l) => EXCEPTION.test(l));
  return thrown ?? (lines.length <= 6 ? lines[0]! : null);
}

function sortOf(tool: string, line: string): WallSort {
  if (MISSING_FILE.test(line) && !WHOLE_COMMAND.test(line)) return 'path';
  // 깔리지 않은 모듈은 깔거나 다른 것을 쓰라고 적어 두면 막힌다.
  return tool === 'Bash' && EXCEPTION.test(line) && !line.startsWith('ModuleNotFoundError') ? 'script' : 'wall';
}

function withoutNames(line: string): string {
  return line.normalize('NFC')
    .replace(WHOLE_COMMAND, '$1<command>')
    .replace(/(no matches found: )(--?[\w-]+=)?.*$/, '$1$2…')
    .replace(/^Tab \d+ is not in .*/, "Tab # is not in Claude's tab group")
    .replace(/^(\S+: )?.*(: No such file or directory)$/, '$1…$2')
    .replace(/https?:\/\/\S+/g, '…')
    .replace(/(["'`])(?:(?!\1).){1,200}\1/g, (m) => (/[/\\.\d]/.test(m) || m.length > 40 ? '…' : m))
    .replace(/[^\s:'"`,()=]*\/[^\s:'"`,)]+/g, '…')
    .replace(/\b(?=\w*\d)[0-9a-f]{7,}\b/gi, '#')
    .replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, TEXT_MAX);
}

/** 묶을 줄이 없으면 null — 말없이 끝났거나, 오류로 보이는 줄이 없거나, 훅이 막은 것(규칙이 이미 일했다). */
export function wallLine(tool: string, error: string): WallLine | null {
  const lines = error.split('\n').map((l) => l.replace(ANSI, '').trim()).filter((l) => l !== '' && !EXIT_ONLY.test(l)).slice(0, READ_LINES);
  if (lines.length === 0 || HOOK_BLOCKED.test(lines[0]!)) return null;
  const line = chosenLine(tool, lines);
  if (line === null) return null;
  // 숫자를 지우면 키를 알아볼 수 없다.
  const text = withoutNames(hideSecrets(line));
  return (text.match(/\p{L}/gu)?.length ?? 0) < MIN_LETTERS ? null : { text, sort: sortOf(tool, line), raw: line };
}
