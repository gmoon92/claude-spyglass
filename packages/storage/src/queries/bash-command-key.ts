/**
 * bash-command-key — Bash 명령 원문을 집계용 이름 하나로 줄인다(순수 함수, 원문은 남기지 않는다).
 *
 * 규칙(허브 실측 팀과 정한 것):
 *  - `&&`·`||`·`;`·줄바꿈으로 나눈 조각에서 준비 명령(cd·set·export·echo·printf·mkdir·sleep)·주석·환경변수 대입을
 *    건너뛴 첫 명령을 쓴다. 글자 그대로 첫 단어를 쓰면 40% 가 cd 다. 모두 준비 명령이면 그 첫 이름을 쓴다.
 *  - `timeout 100 <명령>`·`nohup <명령>` 은 감싼 명령을 쓴다.
 *  - 셸·파이썬은 스크립트 파일 이름, git·gh·orca 는 하위 명령까지(`git log`, `orca orchestration`).
 *  - 경로는 마지막 이름만. 이름 글자가 아닌 값은 `(other)` 로 묶어 원문이 새지 않게 한다.
 *
 * 외부 노출: bashCommandKey
 * 호출자: queries/hub-measure.ts
 */

const SETUP = new Set(['cd', 'set', 'export', 'echo', 'printf', 'mkdir', 'sleep']);
const INTERPRETERS = new Set(['bash', 'sh', 'zsh', 'python', 'python3']);
const WITH_SUBCOMMAND = new Set(['git', 'gh', 'orca']);
/** 하위 명령 앞에 값을 따로 받는 옵션(`git -C <경로> log`). */
const VALUE_OPTIONS = new Set(['-C', '-c', '-R', '--repo', '--git-dir', '--work-tree']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const NAME = /^[A-Za-z0-9_.+-]{1,60}$/;

/** 따옴표·`$( )`·역따옴표 ·배열 대입 안은 나누지 않고 조각별 단어 목록으로 자른다. 파이프 뒤는 같은 조각에 둔다. */
function* segments(command: string): Generator<string[]> {
  let words: string[] = [];
  let word = '';
  let quote = '';
  let depth = 0;
  const endWord = (): void => {
    if (word) words.push(word);
    word = '';
  };
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === '\\' && quote !== "'") {
      if (command[i + 1] !== '\n') word += ch + (command[i + 1] ?? '');
      i++;
    } else if (quote) {
      word += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      word += ch;
    } else if (ch === '(' && (depth > 0 || word.endsWith('$') || word.endsWith('='))) {
      depth++;
      word += ch;
    } else if (depth > 0) {
      if (ch === ')') depth--;
      word += ch;
    } else if (ch === '#' && !word) {
      while (i + 1 < command.length && command[i + 1] !== '\n') i++;
    } else if (ch === '\n' || ch === ';' || ((ch === '&' || ch === '|') && command[i + 1] === ch)) {
      endWord();
      if (words.length) yield words;
      words = [];
      if (ch === '&' || ch === '|') i++;
    } else if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '(' || ch === ')') {
      endWord();
    } else {
      word += ch;
    }
  }
  endWord();
  if (words.length) yield words;
}

function nameOf(word: string): string {
  const base = word.replace(/^(["'])(.*)\1$/, '$2').split('/').pop() ?? '';
  return NAME.test(base) ? base : '(other)';
}

function keyOf(words: string[]): string {
  const head = nameOf(words[0]);
  if (head === 'timeout' || head === 'nohup') {
    const inner = words.findIndex((w, i) => i > 0 && !w.startsWith('-') && !/^\d+(\.\d+)?[smhd]?$/.test(w));
    return inner < 0 ? head : keyOf(words.slice(inner));
  }
  if (INTERPRETERS.has(head)) {
    const arg = words.slice(1).find((w) => !w.startsWith('-') || w === '-' || w === '-c' || w === '-m');
    return !arg || arg.startsWith('-') || arg.startsWith('<') ? head : nameOf(arg);
  }
  if (WITH_SUBCOMMAND.has(head)) {
    for (let i = 1; i < words.length; i++) {
      if (VALUE_OPTIONS.has(words[i])) i++;
      else if (!words[i].startsWith('-')) return `${head} ${nameOf(words[i])}`;
    }
  }
  return head;
}

/** Bash 명령 하나의 집계 이름. 명령이 없으면(빈 값·주석·대입만) `(none)`. */
export function bashCommandKey(command: string): string {
  let setup: string | null = null;
  for (const raw of segments(command)) {
    const start = raw.findIndex((w) => !ASSIGNMENT.test(w) && w !== '{' && w !== '!');
    if (start < 0) continue;
    const words = raw.slice(start);
    const head = nameOf(words[0]);
    if (!SETUP.has(head)) return keyOf(words);
    setup ??= head;
  }
  return setup ?? '(none)';
}
