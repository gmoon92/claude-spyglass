/**
 * hit-rate/rules.ts — 사용자 문서에서 "이 일은 스킬로만" 규칙을 뽑고, 실행한 명령에서 서명을 찾는다 (HR2, ADR-009 1·3)
 *
 * 규칙은 사용자 문서에서만 나온다(CON-029). 앱 안에 스킬·명령 이름을 두지 않는다.
 * 한 단위(목록 항목·문단·표 행) 안에 `Skill("이름")` 과 백틱 명령이 함께 있으면 규칙이다.
 * 순수 함수만 둔다 — 파일 읽기·저장소 판정은 hit-rate/service.ts 가 한다.
 *
 * @module server/hit-rate/rules
 */

/** 문서에서 뽑은 규칙 하나 — 같은 스킬이 여러 단위에 나오면 서명을 합친다. */
export interface HitRule {
  /** 스킬 이름(`Skill("이름")` 의 이름). */
  doc: string;
  kind: 'skill';
  /** 손으로 하면 놓침이 되는 명령 앞부분(예: `git commit`). */
  signatures: string[];
  source_file: string;
  /** 규칙이 나온 단위의 글(마크다운 강조를 걷어 낸 한 줄). */
  sentence: string;
  /** 규칙 파일이 속한 저장소 루트 — 이 안에서 실행된 명령만 센다(R3). null 이면 모든 저장소(사용자 전역 문서). */
  repo_root: string | null;
}

/**
 * 서명이 모두 한 단어(예: `curl`)인 규칙 — 손으로 한 다른 일까지 맞아 놓침이 부풀기 쉽다(기획 대장 결정 Q-B1).
 * 이런 규칙은 표지만 붙이고 손볼 문서 수·순위에서 뺀다(docs-health/overview mergeDocsHealth). 수는 그대로 보인다.
 */
export function isBroadRule(signatures: readonly string[]): boolean {
  return signatures.length > 0 && signatures.every((sig) => !/\s/.test(sig.trim()));
}

/**
 * 명령 조각의 대상이 로컬 주소(localhost·127.0.0.1·[::1])인가 — 이런 실행은 서명 판정에서 뺀다(기획 대장 결정 2).
 * 예: 규칙 "웹훅은 `Skill("notify")` 로, `curl` 로 부르지 않는다" 에서 `curl http://127.0.0.1:45277/health` 는 웹훅이 아니다.
 */
export function targetsLocalAddress(segment: string): boolean {
  return /(^|[\s/@'"])(localhost|127\.0\.0\.1)(?=[:/\s'"]|$)|\[::1\]/i.test(segment);
}

export interface ExtractOptions {
  sourceFile: string;
  repoRoot: string | null;
  /** 카탈로그에 있는 스킬·에이전트 이름 — 백틱으로 적혀도 명령이 아니다(사용자 데이터, 하드코딩 아님). */
  knownDocNames?: ReadonlySet<string>;
}

const SKILL_RE = /Skill\(\s*["']([^"'\s)]+)["']\s*\)/g;
const BACKTICK_RE = /`([^`\n]+)`/g;
/**
 * 명령꼴 — 소문자로 시작하는 실행 파일 이름(경로·점·대문자 없음) + 선택 인자.
 * `git commit`·`curl`·`python3 .claude/x.py` 는 명령, `.claude/x.md`·`docs/a.md`·`README.md` 는 아니다.
 */
const COMMAND_RE = /^[a-z][a-z0-9_-]*(\s+\S.*)?$/;
/**
 * 한정·금지 말 — 규칙은 "스킬로만 / 직접 하지 않는다" 꼴이다. 이 말이 없는 단위(절차 설명·배경)는 규칙이 아니다.
 * 스킬·명령 이름이 아니라 언어 표지만 둔다(CON-029).
 */
const RESTRICT_RE = /(로만|으로만|만\s*(씁|쓴|사용)|않습니다|않는다|않고|말고|금지|하지\s*마|\bonly\b|\bnever\b|\bdo not\b|\bdon't\b|\bmust not\b|\binstead of\b)/i;

/** 마크다운을 규칙 판정 단위(목록 항목·문단·표 행)로 자른다. 코드 블록은 버린다. */
function splitUnits(markdown: string): string[] {
  const units: string[] = [];
  let cur: string[] = [];
  let inFence = false;
  const flush = (): void => {
    if (cur.length > 0) units.push(cur.join(' '));
    cur = [];
  };
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (/^\s*(```|~~~)/.test(line)) {
      flush();
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (line.trim() === '' || /^\s*#/.test(line)) {
      flush();
      continue;
    }
    // 목록 항목(들여 쓴 하위 항목 포함)·표 행은 저마다 새 단위다.
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line) || /^\s*\|/.test(line)) {
      flush();
      cur.push(line.trim());
      if (/^\s*\|/.test(line)) flush();
      continue;
    }
    cur.push(line.trim());
  }
  flush();
  return units;
}

function stripMarkdown(unit: string): string {
  return unit
    .replace(/^([-*+]|\d+[.)])\s+/, '')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 한 단위에서 (스킬, 명령들) 짝을 정한다. 정할 수 없으면 빈 배열. */
function pairUnit(skills: string[], commands: string[]): Array<{ doc: string; signatures: string[] }> {
  if (skills.length === 0 || commands.length === 0) return [];
  if (skills.length === 1) return [{ doc: skills[0], signatures: commands }];
  if (skills.length === commands.length) return skills.map((doc, i) => ({ doc, signatures: [commands[i]] }));
  // 수가 다르면 명령에 스킬 이름이 들어 있을 때만 붙인다(추측하지 않는다).
  return skills
    .map((doc) => ({ doc, signatures: commands.filter((c) => c.split(/[\s:]+/).includes(doc)) }))
    .filter((p) => p.signatures.length > 0);
}

/**
 * 마크다운 한 파일에서 규칙을 뽑는다. 같은 스킬은 한 규칙으로 합치고(서명 합집합, 첫 단위의 글),
 * 문서 순서를 지킨다.
 */
export function extractRules(markdown: string, opts: ExtractOptions): HitRule[] {
  const byDoc = new Map<string, HitRule>();
  for (const unit of splitUnits(markdown)) {
    const skills = [...new Set([...unit.matchAll(SKILL_RE)].map((m) => m[1]))];
    if (skills.length === 0 || !RESTRICT_RE.test(unit)) continue;
    const commands = [
      ...new Set(
        [...unit.matchAll(BACKTICK_RE)]
          .map((m) => m[1].trim())
          .filter((c) => !c.includes('Skill(') && COMMAND_RE.test(c) && !opts.knownDocNames?.has(c)),
      ),
    ];
    for (const { doc, signatures } of pairUnit(skills, commands)) {
      const prev = byDoc.get(doc);
      if (prev) {
        for (const s of signatures) if (!prev.signatures.includes(s)) prev.signatures.push(s);
        continue;
      }
      byDoc.set(doc, {
        doc,
        kind: 'skill',
        signatures: [...signatures],
        source_file: opts.sourceFile,
        sentence: stripMarkdown(unit),
        repo_root: opts.repoRoot,
      });
    }
  }
  return [...byDoc.values()];
}

/** 셸 명령을 &&·||·;·|·줄바꿈으로 자른다(따옴표 안은 자르지 않는다). */
function splitSegments(command: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quote: string | null = null;
  const cut = (end: number): void => {
    const segment = command.slice(start, end).trim();
    if (segment.length > 0) out.push(segment);
  };
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === '\\' && quote === '"') i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if ((ch === '&' || ch === '|') && command[i + 1] === ch) {
      cut(i);
      i += 1;
      start = i + 1;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n') {
      cut(i);
      start = i + 1;
    }
  }
  cut(command.length);
  return out;
}

const ENV_PREFIX_RE = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)*/;

function unquote(s: string): string {
  return s.replace(/^(["'])(.*)\1$/, '$2');
}

/** 실행한 명령에서 찾은 서명 — 맞은 조각과, 그 앞 `cd` 들을 합친 경로(없으면 null). */
export interface SignatureMatch {
  segment: string;
  cdPath: string | null;
}

/** 명령 하나에서 서명들을 찾는 함수 — 맞은 서명만 담은 지도(없으면 null). */
export type SignatureMatcher = (command: string) => ReadonlyMap<string, SignatureMatch> | null;

/**
 * 서명 목록 → 매처. 이어 붙인 명령 조각 중 하나가 (환경변수 접두를 빼고) 서명 단어들로 시작하면 맞고, 서명마다 처음 맞은 조각을 준다.
 * 서명 앞에 나온 `cd 경로` 는 차례로 합쳐 돌려준다(실행 저장소 판정용, 상대 경로는 그대로 이어 붙임).
 * 명령은 한 번만 자르고 서명은 첫 단어로 찾는다 — 서명마다 명령을 다시 자르면 30일 계산이 서명 수만큼 느려진다.
 */
export function makeSignatureMatcher(signatures: Iterable<string>): SignatureMatcher {
  const byFirstWord = new Map<string, Array<{ signature: string; words: string[] }>>();
  let maxWords = 0;
  for (const signature of new Set(signatures)) {
    const words = signature.trim().split(/\s+/);
    maxWords = Math.max(maxWords, words.length);
    const list = byFirstWord.get(words[0]);
    if (list) list.push({ signature, words });
    else byFirstWord.set(words[0], [{ signature, words }]);
  }
  return (command) => {
    if (maxWords === 0) return null;
    let found: Map<string, SignatureMatch> | null = null;
    let cdPath: string | null = null;
    for (const segment of splitSegments(command)) {
      const body = segment.replace(ENV_PREFIX_RE, '');
      const first = /^\S*/.exec(body)![0];
      if (first === 'cd' && body.length > first.length) {
        const target = unquote(body.split(/\s+/).slice(1).join(' '));
        cdPath = target.startsWith('/') || target.startsWith('~') || cdPath === null ? target : `${cdPath.replace(/\/$/, '')}/${target}`;
        continue;
      }
      const candidates = byFirstWord.get(first);
      if (!candidates) continue;
      const words = body.split(/\s+/, maxWords);
      for (const c of candidates) {
        if (found?.has(c.signature) || !c.words.every((w, i) => words[i] === w)) continue;
        (found ??= new Map()).set(c.signature, { segment, cdPath });
      }
    }
    return found;
  };
}
