/**
 * meta-docs 모듈 — Behavior Definitions 디스크 스캐너
 *
 * 책임:
 *  - 주어진 디렉토리(`<root>/.claude/{agents,skills,commands}`)를 훑어
 *    .md 파일을 찾고 frontmatter를 파싱하여 카탈로그 후보(MetaDocCandidate) 배열을 만든다.
 *  - claude-code의 markdownConfigLoader와 동일한 디렉토리 규칙을 따르되,
 *    spyglass는 카탈로그 표기만 필요하므로 plugin / mcp 처리는 생략 (phase 2).
 *
 * 입력 디렉토리 규약 (claude-code 호환):
 *  - agents:   `<root>/.claude/agents/<name>.md`
 *  - skills:   `<root>/.claude/skills/<name>/SKILL.md` (단일 파일은 무시 — claude-code가 거부)
 *  - commands: `<root>/.claude/commands/<name>.md` (legacy)
 *  - 프로젝트는 바로 아래 폴더의 `<root>/<폴더>/.claude/{agents,skills,commands}` 도 같은 규칙으로 읽는다(scanProjectRoot).
 *
 * frontmatter:
 *  - `name`, `description` 을 쓰고, 그 외 필드는 frontmatter_json 으로 그대로 보존.
 *  - 표준 YAML(Bun.YAML)로 먼저 읽고, 엄격한 YAML 이 아니면 관대한 줄 단위 파서로 읽는다
 *    (Claude Code 도 따옴표 없는 ': ' 같은 frontmatter 를 받아들인다). 아래 "frontmatter 파서" 절.
 *
 * 외부 노출:
 *  - scanRoot(rootDir, source): MetaDocCandidate[]
 *  - scanProjectRoot(rootDir): MetaDocCandidate[] (루트 + 바로 아래 폴더)
 *  - scanGlobalUserDir(): MetaDocCandidate[] (~/.claude 스캔)
 *  - scanProjectRootInBackground(rootDir)·scanGlobalUserDirInBackground(): 위와 같은 결과를 이벤트 루프를 막지 않고 낸다
 *
 * 비용(2026-12-27 실측, 문서 71개): 파일 읽기 356ms, 폴더 목록 9ms, stat 2ms. 파일 하나 여는 데 2.5ms 가 든다.
 *  그래서 크기·수정 시각이 그대로인 파일은 다시 열지 않고(docCache), 뒤에서 돌 때는 읽기를 비동기로 한다.
 *
 * 호출자: synchronizer.ts
 *
 * 의존성: 표준 fs/path/os, Bun.YAML. claude-code 코드에 의존 안 함.
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, type Stats } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import type { MetaDocSource, MetaDocType } from '@spyglass/storage';

/** 스캐너가 발견한 한 정의. synchronizer가 그대로 upsert에 넘긴다. */
export interface MetaDocCandidate {
  type: MetaDocType;
  name: string;
  source: MetaDocSource;
  /** project=git root realpath, user=~/.claude 절대경로, built-in=null */
  source_root: string | null;
  file_path: string;
  description: string | null;
  user_invocable: boolean;
  /** frontmatter 원본 (간이 파서 결과) — JSON 직렬화 형태로 보존. */
  frontmatter_json: string | null;
  /** 파일 전체(frontmatter + 본문) sha256 hex — 내용 이력(Migration 079)의 키. */
  content_hash: string;
}

/**
 * 스캔 한 걸음. 문자열이면 "이 파일을 읽어 달라"(답으로 내용, 못 읽으면 그 오류), null 이면 쉬어도 되는 자리다.
 * 읽는 방법을 실행기에 맡겨 동기(runScan)와 비동기(runScanInBackground)가 같은 규칙을 쓴다.
 */
type Scan<T> = Generator<string | null, T, Buffer | Error | null>;

/** 오류가 "그런 파일이 없다" 는 뜻인가. 권한·열린 파일 수 같은 다른 오류는 있는지 없는지 모르는 것이다. */
export const isMissing = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '');

/** 경로가 없어졌는가. 확인하지 못하면 있는 것으로 본다. */
export function isGone(path: string): boolean {
  try { statSync(path); return false; } catch (e) { return isMissing(e); }
}

/** 뒤에서 도는 작업이 이벤트 루프를 한 번에 잡는 최대 시간. */
export const SLICE_MS = 8;

/** 이벤트 루프에 차례를 넘긴다 — 밀린 요청을 먼저 처리하게 한다. */
export const nextTurn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

function runScan<T>(scan: Scan<T>): T {
  let step = scan.next();
  while (!step.done) step = scan.next(step.value === null ? null : readOrError(step.value));
  return step.value;
}

async function runScanInBackground<T>(scan: Scan<T>): Promise<T> {
  let since = performance.now();
  let step = scan.next();
  while (!step.done) {
    let content: Buffer | Error | null = null;
    if (step.value !== null) {
      content = await readFile(step.value).catch((e: Error) => e);
      since = performance.now();
    } else if (performance.now() - since >= SLICE_MS) {
      await nextTurn();
      since = performance.now();
    }
    step = scan.next(content);
  }
  return step.value;
}

function readOrError(filePath: string): Buffer | Error {
  try { return readFileSync(filePath); } catch (e) { return e as Error; }
}

const SUBDIRS: Array<{ sub: 'agents' | 'skills' | 'commands'; type: MetaDocType }> = [
  { sub: 'agents',   type: 'agent' },
  { sub: 'skills',   type: 'skill' },
  { sub: 'commands', type: 'command' },
];

/**
 * `<root>/.claude/{agents,skills,commands}` 세 디렉토리를 모두 훑어 후보를 모은다.
 *
 * @param root        스캔의 루트 (project면 git root, user면 `~/.claude`의 부모인 `~/`).
 *                    내부에서 `<root>/.claude/<sub>` 형태로 펼친다.
 * @param source      이 root가 속하는 source 종류 (DB의 source 컬럼에 들어감).
 * @param source_root DB에 저장될 source_root 값. project면 root realpath, user면 ~/.claude 절대경로.
 *                    호출자가 이미 realpath 정규화한 값을 넘긴다고 가정.
 * @param unread      읽지 못해 있는지 없는지 모르는 파일·폴더의 경로를 여기에 담는다. 그 아래 문서는 없어진 것이 아니다.
 */
export function scanRoot(
  root: string,
  source: MetaDocSource,
  source_root: string | null,
  unread: string[] = [],
): MetaDocCandidate[] {
  return runScan(rootScan(root, source, source_root, unread));
}

function* rootScan(root: string, source: MetaDocSource, source_root: string | null, unread: string[]): Scan<MetaDocCandidate[]> {
  const out: MetaDocCandidate[] = [];
  for (const { sub, type } of SUBDIRS) {
    const dir = join(root, '.claude', sub);
    if (!statOrNull(dir, unread)?.isDirectory()) continue;
    out.push(...yield* subdirScan(dir, type, source, source_root, unread));
  }
  return out;
}

/**
 * 프로젝트 하나를 스캔한다 — 루트의 `.claude` 와 바로 아래 폴더의 `.claude`.
 *
 * source_root 는 어디서 찾았든 프로젝트 루트다. 카탈로그 행의 키가 (type, name, source, source_root) 라,
 * 문서가 루트와 폴더 사이에서 자리만 옮기면 같은 행에 이력이 이어진다.
 * 같은 키가 둘이면 한 행을 번갈아 덮어쓰므로 하나만 남긴다: 루트가 먼저, 폴더끼리는 이름순.
 *
 * @param root   프로젝트 루트 realpath.
 * @param unread scanRoot 와 같다.
 */
export function scanProjectRoot(root: string, unread: string[] = []): MetaDocCandidate[] {
  return runScan(projectRootScan(root, unread));
}

/** scanProjectRoot 와 같은 결과 — 읽기는 비동기, 나머지는 SLICE_MS 마다 이벤트 루프에 차례를 넘긴다. */
export function scanProjectRootInBackground(root: string, unread: string[] = []): Promise<MetaDocCandidate[]> {
  return runScanInBackground(projectRootScan(root, unread));
}

function* projectRootScan(root: string, unread: string[]): Scan<MetaDocCandidate[]> {
  const out = yield* rootScan(root, 'projectSettings', root, unread);
  const taken = new Set(out.map(docKey));
  for (const folder of listModuleFolders(root, unread)) {
    yield null;
    for (const c of yield* rootScan(join(root, folder), 'projectSettings', root, unread)) {
      if (taken.has(docKey(c))) continue;
      taken.add(docKey(c));
      out.push(c);
    }
  }
  return out;
}

/**
 * 글로벌 `~/.claude/{agents,skills,commands}` 스캔.
 * 데몬 부팅 시 1회 + lazy resolve 시 재호출됨 (synchronizer가 throttle).
 */
export function scanGlobalUserDir(unread: string[] = []): MetaDocCandidate[] {
  return runScan(globalUserScan(unread));
}

/** scanGlobalUserDir 와 같은 결과를 이벤트 루프를 막지 않고 낸다. */
export function scanGlobalUserDirInBackground(unread: string[] = []): Promise<MetaDocCandidate[]> {
  return runScanInBackground(globalUserScan(unread));
}

function* globalUserScan(unread: string[]): Scan<MetaDocCandidate[]> {
  const root = homedir();
  const userClaude = join(root, '.claude');
  if (!isDirectory(userClaude)) return [];
  // user는 root가 ~/이지만 source_root는 ~/.claude 자체로 저장 (project와의 충돌 방지)
  return yield* rootScan(root, 'userSettings', userClaude, unread);
}

// =============================================================================
// 내부 — 서브디렉토리별 파싱
// =============================================================================

function docKey(c: MetaDocCandidate): string {
  return `${c.type}:${c.name}`;
}

/**
 * 프로젝트에 속한 바로 아래 폴더 이름(이름순). 다른 프로젝트의 문서가 섞이지 않게
 * 심볼릭 링크, 자체 `.git`(저장소 폴더·워크트리 파일)이 있는 폴더, 점 폴더, node_modules 는 뺀다.
 */
function listModuleFolders(root: string, unread: string[]): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
      .map((e) => e.name)
      .filter((name) => !existsSync(join(root, name, '.git')))
      .sort();
  } catch (e) {
    if (!isMissing(e)) unread.push(root);
    return [];
  }
}

function* subdirScan(
  dir: string,
  type: MetaDocType,
  source: MetaDocSource,
  source_root: string | null,
  unread: string[],
): Scan<MetaDocCandidate[]> {
  const out: MetaDocCandidate[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (e) {
    if (!isMissing(e)) unread.push(dir);
    return out;
  }

  for (const entry of entries) {
    yield null;
    const full = join(dir, entry);
    const st = statOrNull(full, unread);
    if (!st) continue;

    // skills는 SKILL.md를 가진 디렉토리만 인정 (claude-code 규칙)
    if (type === 'skill') {
      if (!st.isDirectory()) continue;
      const skillFile = join(full, 'SKILL.md');
      const skillStat = statOrNull(skillFile, unread);
      if (!skillStat?.isFile()) continue;
      const cand = yield* fileScan(skillFile, skillStat, type, source, source_root, entry, unread);
      if (cand) out.push(cand);
      continue;
    }

    // agents/commands는 단일 .md 파일
    if (!st.isFile() || !entry.endsWith('.md')) continue;
    const nameFromFile = entry.replace(/\.md$/, '');
    const cand = yield* fileScan(full, st, type, source, source_root, nameFromFile, unread);
    if (cand) out.push(cand);
  }
  return out;
}

/** 파일 내용에서 뽑은 것 — 위치(type·source)에 따라 달라지지 않는 값만 담아 캐시한다. */
interface ParsedDoc {
  name: string | null;
  description: string | null;
  userInvocable: boolean;
  frontmatterJson: string | null;
  hash: string;
}

/** 읽은 파일의 결과. 크기·수정 시각·상태 변경 시각·inode 가 모두 그대로면 다시 열지 않는다. 오래 안 쓴 것부터 버린다. */
const docCache = new Map<string, { stamp: string; doc: ParsedDoc }>();
const DOC_CACHE_MAX = 2_000;

const stampOf = (st: Stats): string => `${st.size}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}`;

function* fileScan(
  filePath: string,
  st: Stats,
  type: MetaDocType,
  source: MetaDocSource,
  source_root: string | null,
  fallbackName: string,
  unread: string[],
): Scan<MetaDocCandidate | null> {
  const stamp = stampOf(st);
  const cached = docCache.get(filePath);
  let doc = cached?.stamp === stamp ? cached.doc : null;
  if (!doc) {
    const content: Buffer | Error | null = yield filePath;
    if (!Buffer.isBuffer(content)) {
      if (!isMissing(content)) unread.push(filePath);
      return null;
    }
    doc = parseDoc(content);
  }
  docCache.delete(filePath); // 다시 넣어 가장 최근에 쓴 것으로 만든다
  docCache.set(filePath, { stamp, doc });
  if (docCache.size > DOC_CACHE_MAX) docCache.delete(docCache.keys().next().value!);

  return {
    type,
    name: doc.name ?? fallbackName.trim(),
    source,
    source_root,
    file_path: filePath,
    description: doc.description,
    user_invocable: type === 'command' || doc.userInvocable,
    frontmatter_json: doc.frontmatterJson,
    content_hash: doc.hash,
  };
}

function parseDoc(content: Buffer): ParsedDoc {
  const { frontmatter, body } = splitFrontmatter(content.toString('utf8'));
  return {
    name: (typeof frontmatter.name === 'string' && frontmatter.name.trim()) || null,
    description: (typeof frontmatter.description === 'string' && frontmatter.description.trim())
      || extractFirstHeading(body),
    userInvocable: frontmatter['user-invocable'] === true || frontmatter['user-invocable'] === 'true',
    frontmatterJson: Object.keys(frontmatter).length ? safeStringify(frontmatter) : null,
    hash: createHash('sha256').update(content).digest('hex'),
  };
}

// =============================================================================
// frontmatter 파서
// =============================================================================
// 1) 표준 YAML(Bun.YAML) 로 먼저 읽는다 — 실제 SKILL.md 는 대부분 `description: |` 같은 여러 줄 블록이다.
// 2) 엄격한 YAML 이 거부하면(예: 따옴표 없는 `when: Use when: …`) 관대한 줄 단위 파서로 읽는다.
//    Claude Code 도 이런 frontmatter 를 받아들이므로, 카탈로그가 통째로 비면 안 된다.
//    관대한 파서도 블록 스칼라(| >)·이어지는 줄·여러 줄 따옴표 값을 읽는다.

function splitFrontmatter(text: string): { frontmatter: Record<string, unknown>; body: string } {
  const trimmed = text.replace(/^\uFEFF/, '');
  if (!trimmed.startsWith('---')) {
    return { frontmatter: {}, body: trimmed };
  }
  const end = trimmed.indexOf('\n---', 3);
  if (end < 0) return { frontmatter: {}, body: trimmed };
  const fmText = trimmed.slice(3, end).replace(/^\r?\n/, '');
  const body = trimmed.slice(end + 4).replace(/^\r?\n/, '');
  return { frontmatter: parseFrontmatterYaml(fmText), body };
}

function parseFrontmatterYaml(text: string): Record<string, unknown> {
  try {
    const doc = Bun.YAML.parse(text) as unknown;
    if (doc && typeof doc === 'object' && !Array.isArray(doc)) return doc as Record<string, unknown>;
  } catch {
    // 엄격한 YAML 이 아니다 — 아래 관대한 파서로 읽는다.
  }
  return parseLenientYaml(text);
}

const TOP_KEY = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:(?:\s+(.*)|\s*)$/;
const BLOCK_HEADER = /^([|>])([+-]?)\d*$/;

/**
 * 줄 단위 관대한 파서. 최상위 `key: value` 만 key 로 보고, 들여쓴 줄은 바로 위 key 의 값에 붙인다.
 * 라인 분할은 CRLF(\r\n)·CR(\r)·LF(\n)를 모두 종료자로 취급한다
 * (split(/\r?\n/)은 닫는 fence 직전 마지막 라인의 trailing '\r'을 남겨 마지막 key 를 누락시켰다).
 */
function parseLenientYaml(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const lines = text.split(/\r\n|\r|\n/);
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(TOP_KEY);
    i++;
    if (!m) continue;
    const key = m[1];
    const val = (m[2] ?? '').trim();

    // 이 key 에 딸린 들여쓴 줄(빈 줄 포함)을 모은다. 끝의 빈 줄은 값이 아니다.
    const cont: string[] = [];
    while (i < lines.length && (lines[i].trim() === '' || /^[ \t]/.test(lines[i]))) cont.push(lines[i++]);
    while (cont.length && cont[cont.length - 1].trim() === '') cont.pop();

    const block = val.match(BLOCK_HEADER);
    if (block) { out[key] = readBlockScalar(cont, block[1] as '|' | '>', block[2]); continue; }

    if (cont.length) {
      // 들여쓴 줄이 목록·하위 key 면 중첩 구조다 — 관대한 파서는 읽지 않는다(예전 동작 그대로 null).
      const first = cont.find((l) => l.trim() !== '')!.trim();
      if (val === '' && (first.startsWith('- ') || first === '-' || TOP_KEY.test(first))) { out[key] = null; continue; }
      // 따옴표 없이·따옴표 안에서 다음 줄로 이어진 값 — YAML 처럼 공백으로 이어 붙인다.
      const joined = [val, ...cont.map((l) => l.trim())].filter((s) => s !== '').join(' ');
      out[key] = stripQuotes(joined);
      continue;
    }
    out[key] = scalarOf(val);
  }
  return out;
}

/** 블록 스칼라 본문. `|` 는 줄바꿈을 살리고 `>` 는 이어진 줄을 공백으로 접는다. chomping '+' 는 끝 줄바꿈 하나를 남긴다. */
function readBlockScalar(cont: string[], style: '|' | '>', chomp: string): string {
  const indent = Math.min(...cont.filter((l) => l.trim() !== '').map((l) => l.match(/^[ \t]*/)![0].length));
  const body = cont.map((l) => (l.trim() === '' ? '' : l.slice(indent)));
  let text: string;
  if (style === '|') {
    text = body.join('\n');
  } else {
    // 빈 줄은 문단 구분(줄바꿈), 더 들여쓴 줄은 접지 않고 줄 그대로 둔다.
    text = '';
    for (let k = 0; k < body.length; k++) {
      const line = body[k];
      if (k === 0) { text = line; continue; }
      const prev = body[k - 1];
      if (line === '') text += '\n';
      else if (prev === '' || /^[ \t]/.test(line) || /^[ \t]/.test(prev)) text += (prev === '' ? '' : '\n') + line;
      else text += ' ' + line;
    }
  }
  return chomp === '+' ? `${text}\n` : text;
}

/** 한 줄 값 — 인라인 배열·bool·null·정수·따옴표를 예전 미니 파서와 같게 읽는다. */
function scalarOf(val: string): unknown {
  if (val.startsWith('[') && val.endsWith(']')) {
    const inner = val.slice(1, -1).trim();
    return inner.length ? inner.split(',').map((s) => stripQuotes(s.trim())) : [];
  }
  if (val === 'true') return true;
  if (val === 'false') return false;
  if (val === 'null' || val === '~' || val === '') return null;
  if (/^-?\d+$/.test(val)) return parseInt(val, 10);
  return stripQuotes(val);
}

function stripQuotes(s: string): string {
  if (s.length >= 2) {
    const q = s[0];
    if ((q === '"' || q === "'") && s[s.length - 1] === q) {
      return s.slice(1, -1);
    }
  }
  return s;
}

function extractFirstHeading(body: string): string | null {
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^#+\s+(.+)$/);
    if (h) return h[1].trim().slice(0, 200);
    return line.slice(0, 200);
  }
  return null;
}

function safeStringify(o: unknown): string {
  try {
    return JSON.stringify(o);
  } catch {
    return '{}';
  }
}

// =============================================================================
// 파일시스템 헬퍼
// =============================================================================

function isDirectory(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

function statOrNull(p: string, unread: string[]): Stats | null {
  try { return statSync(p); } catch (e) { if (!isMissing(e)) unread.push(p); return null; }
}

// 외부에서 basename이 필요한 경우 대비 re-export (synchronizer가 사용할 수 있음)
export { basename };
