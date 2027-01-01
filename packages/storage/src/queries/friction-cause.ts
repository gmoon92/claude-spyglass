/**
 * friction-cause — 도구 실패 오류문에서 흔한 까닭 한 가지를 고른다.
 *
 * 맡은 일: 오류문 → 유형과 그 근거가 된 한 줄. 처방 문구는 화면의 언어리소스에 있다.
 * 확실한 모양만 본다. 어느 것에도 맞지 않으면 null 이고, 그때는 단서(repeatHint — 오류로 보이는 줄, 없으면 명령 설명)를 준다.
 */
import { hideAndCut, hideSecrets } from '@spyglass/types';

/**
 * missing-path: 없는 파일·폴더, no-glob-match: 셸이 별표(*)에 맞는 파일을 못 찾음,
 * unexpected-data: 스크립트가 읽은 데이터에 찾는 항목이 없거나 JSON 이 아님.
 */
export type FrictionCauseKind = 'missing-path' | 'no-glob-match' | 'unexpected-data';

export interface FrictionCause {
  kind: FrictionCauseKind;
  /** 근거가 된 오류 줄. 경로가 섞일 수 있어 화면은 가리기를 따른다. */
  line: string;
}

/** 연속 실패 묶음의 까닭. 한 묶음에 까닭이 섞이므로 몇 번이 그 까닭이었는지를 함께 준다. */
export interface FrictionRepeatCause extends FrictionCause {
  count: number;
}

/** 근거 줄에 싣는 최대 글자 수. */
export const FRICTION_CAUSE_LINE_MAX_CHARS = 200;

/** 끝에서 몇 줄까지 보나. 여러 명령을 한 번에 돌린 출력에서 앞쪽 오류는 실패로 끝난 까닭이 아닌 때가 많다. */
const TAIL_LINES = 4;

/** 한 번뿐인 까닭은 되풀이된 까닭이라고 할 수 없다. */
const REPEAT_CAUSE_MIN = 2;

const GLOB = /^(?:\(eval\)|zsh)(?::\d+)?: no matches found: /;
/** 까닭이 줄 끝에 오는 모양. 앞에 긴 경로가 붙는다. */
const MISSING_AT_END = /: (?:\[Errno 2\] )?No such file or directory$/;
/** 까닭이 줄 앞에 오는 모양. */
const MISSING_AT_START = [
  /^(?:\w*Error: )?(?:\[Errno 2\]|ENOENT:) no such file or directory\b/i,
  /^(?:\(eval\)|zsh|bash)(?::cd)?(?::(?: line )?\d+)?: no such file or directory: /,
  /^File does not exist\./,
];
const TRACEBACK = 'Traceback (most recent call last):';
/** 할 일이 분명한 예외만. AssertionError·TypeError 처럼 까닭이 제각각인 것은 원문만 보인다. */
const DATA_EXCEPTION = /^(?:KeyError|json\.decoder\.JSONDecodeError): /;

/** 오류문의 까닭. 끝쪽에 여럿이면 마지막 것 — 실패로 끝난 자리에 가장 가깝다. */
export function classifyFailure(error: string): FrictionCause | null {
  const lines = error.split('\n').map((l) => l.trimEnd()).filter((l) => l !== '');
  const tailStart = Math.max(0, lines.length - TAIL_LINES);
  for (let i = lines.length - 1; i >= tailStart; i--) {
    const kind = kindOf(lines, i);
    if (kind) return { kind, line: cutLine(hideSecrets(lines[i])) };
  }
  return null;
}

function kindOf(lines: string[], i: number): FrictionCauseKind | null {
  const line = lines[i];
  if (GLOB.test(line)) return 'no-glob-match';
  if (MISSING_AT_END.test(line) || MISSING_AT_START.some((re) => re.test(line))) return 'missing-path';
  return DATA_EXCEPTION.test(line) && endsTraceback(lines, i) ? 'unexpected-data' : null;
}

/** 상한까지 자른다. 앞이 잘린 키는 알아볼 수 없어 가린 줄을 받는다. 까닭이 줄 끝에 있으면 앞을, 아니면 뒤를 줄여 까닭을 남긴다. */
function cutLine(line: string): string {
  if (line.length <= FRICTION_CAUSE_LINE_MAX_CHARS || !MISSING_AT_END.test(line)) return line.slice(0, FRICTION_CAUSE_LINE_MAX_CHARS);
  return `…${line.slice(1 - FRICTION_CAUSE_LINE_MAX_CHARS)}`;
}

/** i 번째 줄이 호출 자취의 끝(예외 줄)인가. 자취는 들여쓰고 예외 줄만 맨 앞에서 시작한다. */
function endsTraceback(lines: string[], i: number): boolean {
  let j = i - 1;
  while (j >= 0 && /^\s/.test(lines[j])) j--;
  return j >= 0 && lines[j] === TRACEBACK;
}

/** 묶음 안에서 가장 많이 되풀이된 까닭(같은 수면 나중 것). 근거 줄은 그 까닭의 마지막 오류다. */
export function repeatCause(errors: string[]): FrictionRepeatCause | null {
  const byKind = new Map<FrictionCauseKind, FrictionRepeatCause>();
  let top: FrictionRepeatCause | null = null;
  for (const error of errors) {
    const cause = classifyFailure(error);
    if (!cause) continue;
    const seen = { ...cause, count: (byKind.get(cause.kind)?.count ?? 0) + 1 };
    byKind.set(cause.kind, seen);
    if (!top || seen.count >= top.count) top = seen;
  }
  return top && top.count >= REPEAT_CAUSE_MIN ? top : null;
}

/**
 * 아는 까닭이 없을 때의 단서. error: 오류로 보이는 줄, description: 그 명령을 부르며 적은 설명.
 * 낱말로 고른 줄이라 까닭이라고 단정하지 않는다. 경로와 업무 글이 섞이므로 화면은 가리기를 켜면 숨긴다.
 */
export interface FrictionHint {
  from: 'error' | 'description';
  text: string;
}

const EXIT_CODE = /^Exit code \d+$/;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;
const ERROR_WORDS = /error|exception|fail|not found|no such|denied|cannot|can't|unable|invalid|unknown|missing|refused|timed? ?out|fatal|unexpected|exceeded|does not|no matches/i;
/** 오류 낱말이 들어도 오류가 아닌 것 — 경로·파일 이름(콜론이 붙으면 예외 이름)과 「FAIL 0」·「0 errors」 같은 요약. */
const NOT_ERROR = /\S*\/\S*|\S+\.[a-z]\w{0,4}\b(?!:\s)|\b(?:fail\w*|errors?)\s*[:=]?\s*0\b|\b0 (?:fail\w*|errors?)\b/gi;

/** 긴 줄은 앞뒤를 남긴다 — 앞에는 「error:」, 긴 경로가 낀 줄의 뒤에는 까닭이 온다. */
const keepEnds = (line: string, head: number, tail: number): string =>
  line.length <= head + tail + 1 ? line : `${line.slice(0, head)}…${line.slice(-tail)}`;

// 빈칸 없는 아주 긴 줄에서 NOT_ERROR 는 글자 수의 제곱만큼 걸린다.
const looksLikeError = (line: string): boolean => ERROR_WORDS.test(keepEnds(line, 300, 300).replace(NOT_ERROR, ' '));

function errorLine(error: string): string | null {
  const lines = error.replace(ANSI, '').split('\n').map((l) => l.trim()).filter((l) => l !== '' && l !== TRACEBACK);
  const first = lines[0];
  if (first === undefined) return null;
  // 첫 줄이 종료 번호뿐이면 그 뒤는 명령의 출력이라 끝에 가까운 줄이 까닭에 가깝다. 아니면 도구가 적은 오류문이다.
  const message = EXIT_CODE.test(first) ? null : first;
  if (message && looksLikeError(message)) return message;
  return lines.findLast(looksLikeError) ?? message;
}

/** 묶음에서 마지막 실패에 가장 가까운 오류 줄, 없으면 마지막 명령의 설명. */
export function repeatHint(failures: Array<{ error: string; description?: string }>): FrictionHint | null {
  for (let i = failures.length - 1; i >= 0; i--) {
    const line = errorLine(failures[i].error);
    if (line) return { from: 'error', text: keepEnds(hideSecrets(line), 60, FRICTION_CAUSE_LINE_MAX_CHARS - 61) };
  }
  const description = failures.at(-1)?.description?.trim();
  return description ? { from: 'description', text: hideAndCut(description, FRICTION_CAUSE_LINE_MAX_CHARS) } : null;
}
