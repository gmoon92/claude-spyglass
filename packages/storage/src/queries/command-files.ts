/**
 * 명령의 글에서 어느 파일을 다루는 줄인지 가른다(K25, 순수)
 *
 * 경로를 끝까지 풀어 같은 파일일 때만 그 파일의 줄이라고 한다. 이름만 같거나 풀 수 없는 변수가 든 것은 버린다.
 * 놓치는 것이 다른 파일의 명령을 대는 것보다 낫다.
 *
 * 글은 부분으로 나눈다. `cat > a <<E` 의 몸은 a 에 들어갈 글이라 그 안에 나온 다른 파일의 이름은 세지 않는다.
 * `python3 - <<E` 의 몸은 코드라 그 안에 적힌 경로를 본다. 나머지 셸 줄은 모두 한 부분이다.
 * 호출 흐름: code-history.ts → linesForFile()
 */
import { basename, isAbsolute, resolve } from 'node:path';

const RUNS_CODE = /^(?:python[\d.]*|node|bun|bunx|deno|ruby|perl|bash|sh|zsh|time-limit\.py)$/;
const HEREDOC = /(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g;
const CD = /(^|[;&|(]|\bdo\b|\bthen\b)\s*cd\s+(?:"([^"]*)"|'([^']*)'|([^\s;&|()<>]+))/g;
const SETS = /(?<![\w.$-])([A-Za-z_]\w*)(\s*)=(?!=)(\s*)(?:[rfbu]?'([^'\n]*)'|[rfbu]?"([^"\n]*)"|([^\s;&|()'"`]*))/g;
/** 경로 하나에 이어지는 글자. */
const PATH_TAIL = /[^\s'"`;|&()<>=,:]*$/;

interface Part { lines: string[]; paths: Set<string> }
/** 아는 변수. null 은 값을 모르는 것이다. */
type Vars = Map<string, string | null>;

function fill(text: string, vars: Vars): string | null {
  let known = true;
  const filled = text.replace(/\$\{(\w+)\}|\$(\w+)|\{(\w+)\}/g, (_, a?: string, b?: string, c?: string) => {
    const value = vars.get((a ?? b ?? c)!);
    if (value == null) known = false;
    return value ?? '';
  });
  return known && !/[$~`{}*?]/.test(filled) ? filled : null;
}

function setsIn(text: string): Array<{ at: number; name: string; value: string | null }> {
  return [...text.matchAll(SETS)].map((m) => {
    const quoted = m[4] ?? m[5];
    // 이어 붙이거나 함께 나눠 담은 값은 여기서 알 수 없다.
    const joined = /^\s*[+.%,[]/.test(text.slice(m.index + m[0].length));
    const spaced = m[2] !== '' || m[3] !== '';
    return { at: m.index, name: m[1]!, value: joined || (quoted === undefined && spaced) ? null : quoted ?? m[6] ?? null };
  });
}

/** 그 자리에서 파일의 이름이 가리키는 경로. 풀 수 없으면 null. */
function pathAt(text: string, at: number, name: string, base: string | null, vars: Vars): string | null {
  const left = PATH_TAIL.exec(text.slice(0, at))![0];
  const before = text.slice(0, at - left.length);
  if (left !== '' && !left.endsWith('/')) return null;
  let path = fill(left + name, vars);
  const joined = /(?:([A-Za-z_]\w*)|\S)\s*\+\s*[rfbu]?['"`]$/.exec(before);
  if (joined) {
    const head = joined[1] === undefined ? null : vars.get(joined[1]) ?? null;
    path = path === null || head === null ? null : head + path;
  } else if (/(?:join|resolve|Path)\([^()\n]*,\s*[rfbu]?['"`]$|\/\s*[rfbu]?['"`]$|[)}\]]$/.test(before)) return null;
  if (path === null) return null;
  return isAbsolute(path) ? resolve(path) : base && resolve(base, path);
}

/** 글에 나온 그 이름의 파일들. 변수와 작업 폴더는 그 자리의 앞에서 마지막으로 정한 것을 쓴다. */
function readPaths(text: string, name: string, vars: Vars, base: string | null, cds: ReadonlyArray<{ at: number; base: string | null }>, into: Set<string>): void {
  const sets = setsIn(text);
  let next = 0;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    for (; next < sets.length && sets[next]!.at < at; next++) put(vars, sets[next]!);
    if (/^(?:[\w-]|\.\w|\/)/.test(text.slice(at + name.length))) continue;
    const path = pathAt(text, at, name, cds.findLast((c) => c.at < at)?.base ?? (cds.some((c) => c.at < at) ? null : base), vars);
    if (path) into.add(path);
  }
  for (; next < sets.length; next++) put(vars, sets[next]!);
}
const put = (vars: Vars, { name, value }: { name: string; value: string | null }): void => { vars.set(name, value === null ? null : fill(value, vars)); };

/** 이 명령에서 그 파일을 다루는 줄. cwd 는 명령을 부른 폴더다. */
export function linesForFile(command: string, cwd: string | null, file: { path: string; isSame: (path: string) => boolean }): string[] {
  const name = basename(file.path);
  if (!command.includes(name)) return [];
  const shell: Part = { lines: [], paths: new Set() };
  const parts: Part[] = [shell];
  const vars: Vars = new Map([['PWD', cwd]]);
  const lines = command.split('\n');
  let base = cwd;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    shell.lines.push(line);
    let here = base;
    let kept = base;
    const cds = [...line.matchAll(CD)].map((m) => {
      const to = fill(m[2] ?? m[3] ?? m[4]!, vars);
      here = to === null ? null : isAbsolute(to) ? to : here && resolve(here, to);
      // 괄호 안에서 옮긴 것은 그 줄에서 끝난다.
      if (m[1] !== '(') kept = here;
      return { at: m.index, base: here };
    });
    readPaths(line, name, vars, base, cds, shell.paths);
    for (const m of line.matchAll(HEREDOC)) {
      const start = Math.max(...[';', '&', '|', '('].map((c) => line.lastIndexOf(c, m.index))) + 1;
      const end = line.slice(m.index).search(/[;&|)]/);
      const words = line.slice(start, m.index).trim().split(/\s+/).filter((w) => !/^\w+=/.test(w));
      const isCode = RUNS_CODE.test(basename(words[0] ?? ''));
      const part: Part = { lines: [], paths: new Set() };
      const opener = line.slice(start, end < 0 ? undefined : m.index + end);
      const from = cds.findLast((c) => c.at < m.index);
      const at = from ? from.base : base;
      readPaths(opener, name, new Map(vars), at, [], part.paths);
      const body: string[] = [];
      for (i++; i < lines.length && lines[i]!.trim() !== m[2]; i++) body.push(lines[i]!);
      part.lines = body;
      if (isCode) readPaths(body.join('\n'), name, new Map(vars), at, [], part.paths);
      parts.push(part);
    }
    base = kept;
  }
  return parts.flatMap((p) => ([...p.paths].some(file.isSame) ? p.lines : []));
}
