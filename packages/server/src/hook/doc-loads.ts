/**
 * hook 모듈 — 실린 지침 문서의 판(내용 해시) 남기기 (Migration 090)
 *
 * 책임: InstructionsLoaded 와 Read·Bash·Skill 이 실은 .md 문서의 그때 내용 해시를 doc_loads 에 남긴다. 본문은 저장하지 않는다.
 *
 * 왜 응답 뒤에 하나: 파일 열기가 한 번에 수십 ms 걸리는 맥이 있다(보안 프로그램). 훅 처리 중에 읽으면 그동안 모든 세션의
 *   요청이 멈춘다. 그래서 줄을 세워 비동기로 읽고, 종료할 때는 runtime/in-flight 가 끝나기를 기다린다.
 *
 * 어느 판인지 정하는 규칙 — 읽는 시각이 실린 시각보다 늦으므로, 그사이 바뀌지 않았다는 근거가 있을 때만 해시를 남긴다:
 *  0. 도구가 돌려준 글이 파일과 다르면 무엇보다 먼저 changed 다(훅이 늦게 와서 그사이 파일이 바뀐 것)
 *  1. 파일의 mtime·ctime 이 도구가 시작한 시각(지침은 실린 시각)보다 SAFE_MARGIN_MS 넘게 앞서고, 읽는 동안에도 그대로다.
 *     끝난 시각과 비교하면 안 된다 — 문서를 읽은 뒤 오래 걸리는 명령이 도는 동안 파일이 바뀔 수 있다
 *  2. 아니면 Read 가 돌려준 전체가 파일과 바이트까지 같다. Bash 출력은 다른 글이 섞여 같은지 볼 수 없어 근거로 쓰지 않는다
 *     (끝 줄을 지운 새 판도 옛 출력 안에 들어 있다)
 *  3. 아니면 그 전에 실렸던 판과 해시가 같다(git checkout 은 내용이 같아도 시각이 바뀐다)
 *     한계: 다른 판이 잠깐 실렸다가 처리 전에 옛 판으로 돌아오면 옛 판으로 적는다
 *  Bash 는 출력에 그 문서의 내용이 있을 때만 읽은 것으로 본다. 폴더를 하나로 정할 수 없는 상대 경로는 찾아보지 않는다 —
 *  워크트리마다 같은 이름의 문서가 있어, 다른 폴더의 문서를 읽은 것으로 적게 된다.
 *
 * 외부 노출: recordInstructionLoad(events.ts), recordDocReads(handlers/post-tool-use)
 */
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, posix, resolve } from 'node:path';
import { isSyncPending } from '@spyglass/meta-docs';
import { findSkillFile, insertDocLoads, type DocLoadRow, type DocLoadSource } from '@spyglass/storage';
import { registerInFlight } from '../runtime/in-flight';
import type { ClaudeHookPayload } from './types';

const SAFE_MARGIN_MS = 2_000;
const MAX_BYTES = 1024 * 1024;
const CONCURRENCY = 2;
const MAX_QUEUE = 1_000;
const OPEN_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_000;
/** 거부당한 것만 남았을 때 다시 살피는 간격 — 그사이 새로 온 것을 이만큼 안에 시작한다. */
const POLL_MS = 50;
const HASH_CACHE_MAX = 2_000;
const MAX_COMMAND_CHARS = 20_000;
const MAX_PATHS_PER_COMMAND = 20;
/** Bash 출력과 맞대는 단위 — 이어진 줄 수와 그 최소 글자 수. */
const MATCH_LINES = 3;
const MATCH_CHARS = 40;

interface Load {
  source: DocLoadSource;
  ref_id: string;
  session_id: string;
  agent_id: string | null;
  cwd: string | null;
  loaded_at: number;
  /** 이보다 먼저 읽지는 않았다(도구가 시작한 시각). 모르면 null. */
  started_at: number | null;
  /** 절대 경로. 파일로 풀지 못했으면 null(스킬은 차례가 왔을 때 푼다). */
  path: string | null;
  /** 파일로 풀지 못했을 때 남길 이름. */
  label: string;
  /** 범위를 이미 아는 경우(Bash 는 출력과 맞대어 정한다). */
  part: 'full' | 'partial' | null;
  /** 도구 결과의 본문. */
  output?: string;
  /** Read 가 돌려준 첫 줄 번호(1부터). */
  startLine?: number;
}
type Verdict = Pick<DocLoadRow, 'file_path' | 'content_hash' | 'bytes' | 'status' | 'part'>;
type StatResult = { ok: true; stat: Stats } | { ok: false; code: string };

// =============================================================================
// 받기
// =============================================================================

export function recordInstructionLoad(db: Database, event: { event_id: string; session_id: string; agent_id?: string | null; cwd?: string | null; timestamp: number }, payload: Record<string, unknown>): void {
  const path = payload.file_path;
  if (typeof path !== 'string' || !isAbsolute(path) || !isDoc(path)) return;
  enqueue(db, {
    source: 'instructions', ref_id: event.event_id, session_id: event.session_id, agent_id: event.agent_id ?? null,
    cwd: event.cwd ?? null, loaded_at: event.timestamp, started_at: event.timestamp, path, label: path, part: 'full',
  });
}

/** @param durationMs 도구가 도는 데 걸린 시간. 모르면 0. */
export function recordDocReads(db: Database, raw: ClaudeHookPayload, now: number, durationMs: number): void {
  if (!raw.tool_use_id || !raw.session_id) return;
  const base = { ref_id: raw.tool_use_id, session_id: raw.session_id, agent_id: raw.agent_id ?? null, cwd: raw.cwd ?? null, loaded_at: now, started_at: durationMs > 0 ? now - durationMs : null };
  const input = raw.tool_input ?? {};
  const response = (raw.tool_response ?? {}) as { stdout?: unknown; success?: unknown; file?: Record<string, unknown> };

  if (raw.tool_name === 'Read') {
    const path = input.file_path;
    const file = response.file;
    if (typeof path !== 'string' || !isAbsolute(path) || !isDoc(path) || typeof file?.content !== 'string') return;
    const full = file.startLine === 1 && file.numLines === file.totalLines;
    enqueue(db, { ...base, source: 'read', path, label: path, part: full ? 'full' : 'partial', output: file.content, startLine: Number(file.startLine) });
  } else if (raw.tool_name === 'Bash') {
    if (typeof input.command !== 'string' || typeof response.stdout !== 'string' || !response.stdout) return;
    for (const { word, path } of docPathsInCommand(input.command, raw.cwd ?? '/')) {
      enqueue(db, { ...base, source: 'bash', path, label: word, part: null, output: response.stdout });
    }
  } else if (raw.tool_name === 'Skill') {
    if (typeof input.skill !== 'string' || response.success === false) return;
    enqueue(db, { ...base, source: 'skill', path: null, label: input.skill, part: 'full' });
  }
}

const isDoc = (path: string): boolean => /\.md$/i.test(path);

const expandHome = (path: string): string => (path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path);

// =============================================================================
// Bash 명령에서 문서 경로 뽑기
// =============================================================================

/** 낱말의 글. 변수·명령 치환·와일드카드가 들어 풀 수 없으면 null. */
type Word = string | null;
interface SimpleCommand { words: Word[]; /** 괄호 깊이 — 괄호 안의 cd 는 밖에 남지 않는다. */ depth: number }

/** 셸 낱말 하나. 순서대로 빈칸·주석 / 방향 바꾸기 / 명령 끝 / 낱말(따옴표 포함). */
const TOKEN = /([ \t\r]+|\\\n|#[^\n]*)|((?:&|\d+)?(?:>>?\|?|<<?<?-?)(?:&[\d-]+)?)|(\n|;;?|&&?|\|[|&]?|[()])|((?:"(?:[^"\\]|\\[^])*"|'[^']*'|\\[^\n]|[^\s"'\\;&|()<>])+)/y;
const READERS = new Set<Word>(['cat', 'sed', 'head', 'tail', 'awk', 'nl']);
/** 명령 앞에 올 수 있는 낱말. */
const LEADS = new Set<Word>(['do', 'then', 'else', 'elif', 'if', 'while', 'until', 'time', 'command', '{', '!']);

function parseWord(raw: string): Word {
  if (raw === '{') return raw; // 묶음을 여는 낱말이지 와일드카드가 아니다
  const bare = raw.replace(/\\[^]|'[^']*'/g, '');
  if (/[$`]/.test(bare) || /[*?[{]/.test(bare.replace(/"[^"]*"/g, ''))) return null;
  return raw.replace(/"((?:[^"\\]|\\[^])*)"|'([^']*)'|\\([^])/g, (_, double, single, escaped) => double?.replace(/\\(["\\$`])/g, '$1') ?? single ?? escaped);
}

/** 명령을 셸 낱말로 잘라 단순 명령들로 나눈다. heredoc 본문은 버리고, 읽을 수 없는 글(닫지 않은 따옴표)을 만나면 거기서 멈춘다. */
function splitCommands(command: string): SimpleCommand[] {
  const out: SimpleCommand[] = [];
  const heredocs: string[] = [];
  let words: Word[] = [];
  let depth = 0;
  let redirect: string | null = null;
  const close = (): void => {
    const first = words.findIndex((w) => !LEADS.has(w) && !(w !== null && /^\w+\+?=/.test(w)));
    if (first >= 0) out.push({ words: words.slice(first), depth });
    words = [];
    redirect = null;
  };
  for (TOKEN.lastIndex = 0; TOKEN.lastIndex < command.length;) {
    const m = TOKEN.exec(command);
    if (!m) return out;
    if (m[2]) redirect = m[2].includes('&') && !m[2].startsWith('&') ? null : m[2];
    else if (m[4]) {
      const word = parseWord(m[4]);
      if (redirect === '<<' || redirect === '<<-') heredocs.push(word ?? m[4]);
      else if (redirect === null || redirect === '<') words.push(word);
      redirect = null;
    } else if (m[3]) {
      close();
      if (m[3] === '(') depth++;
      else if (m[3] === ')') depth = Math.max(0, depth - 1);
      else if (m[3] === '\n') {
        for (let end = heredocs.shift(); end !== undefined; end = heredocs.shift()) {
          for (let line: string | null = null; line !== end;) {
            const from = TOKEN.lastIndex;
            const newline = command.indexOf('\n', from);
            if (newline < 0) return out;
            line = command.slice(from, newline).trim();
            TOKEN.lastIndex = newline + 1;
          }
        }
      }
    }
  }
  close();
  return out;
}

/**
 * 명령에서 읽기 명령(cat·sed·head·tail·awk·nl)에 준 .md 경로. 변수·와일드카드가 든 것은 뺀다.
 * 그때 어느 폴더였는지 하나로 정할 수 없는 상대 경로는 path 가 null 이다.
 *
 * cwd(훅이 준 폴더)는 명령이 끝난 뒤의 폴더일 때도 있고 시작한 폴더일 때도 있다(실측 773 대 150). 그래서 괄호 밖에 cd 가 있으면
 * 시작 폴더를 모르는 것으로 보고, `cd sub` 뒤의 폴더만 cwd 의 끝이 sub 인지로 가른다.
 */
export function docPathsInCommand(command: string, cwd: string): Array<{ word: string; path: string | null }> {
  const commands = splitCommands(command.slice(0, MAX_COMMAND_CHARS));
  const moves = (c: SimpleCommand): boolean => c.words[0] === 'cd' || c.words[0] === 'pushd' || c.words[0] === 'popd';
  /** 폴더. undefined 는 시작 폴더(아직 모름), null 은 알 수 없음. */
  type Dir = string | null | undefined;
  const dirs: Dir[] = [commands.some((c) => c.depth === 0 && moves(c)) ? undefined : cwd];

  const enter = (dir: Dir, words: Word[]): Dir => {
    const target = words[1] === '--' ? words[2] : words[1];
    if (words[0] !== 'cd' || target === null || target?.startsWith('-')) return null;
    const to = expandHome(target ?? '~');
    if (isAbsolute(to)) return resolve(to);
    if (dir !== undefined) return dir && resolve(dir, to);
    const sub = posix.normalize(to).replace(/\/$/, '');
    if (sub.startsWith('.')) return /^\.\.?(\/|$)/.test(sub) ? null : resolve(cwd, sub);
    return cwd.endsWith(`/${sub}`) ? cwd : resolve(cwd, sub);
  };

  const found = new Map<string, { word: string; path: string | null }>();
  for (const c of commands) {
    while (dirs.length <= c.depth) dirs.push(dirs[dirs.length - 1]);
    dirs.length = c.depth + 1;
    if (moves(c)) {
      dirs[c.depth] = enter(dirs[c.depth], c.words);
      continue;
    }
    if (!READERS.has(c.words[0])) continue;
    for (const word of c.words.slice(1)) {
      if (word === null || !isDoc(word)) continue;
      const to = expandHome(word);
      const dir = dirs[c.depth];
      const path = isAbsolute(to) ? resolve(to) : dir ? resolve(dir, to) : null;
      if (found.size < MAX_PATHS_PER_COMMAND) found.set(path ?? word, { word, path });
    }
  }
  return [...found.values()];
}

// =============================================================================
// 줄 세우기
// =============================================================================

interface Job { db: Database; load: Load; stat: Promise<StatResult> | null; attempts: number; /** 이 시각 뒤에 연다(열기를 거부당한 것). */ notBefore: number }
const queue: Job[] = [];
let done: Array<{ db: Database; row: DocLoadRow }> = [];
let running = 0;

function enqueue(db: Database, load: Load): void {
  if (queue.length >= MAX_QUEUE) {
    done.push({ db, row: toRow(load, unknown(load, 'skipped')) });
    return;
  }
  // stat 은 받자마자 한다 — 줄을 서는 동안 바뀐 것을 알아보려고.
  queue.push({ db, load, stat: load.path === null ? null : statOf(load.path), attempts: 0, notBefore: 0 });
  if (running < CONCURRENCY) {
    running++;
    registerInFlight(work());
  }
}

/** 지금 열 수 있는 첫 일. 거부당한 것만 남았으면 잠깐씩 기다린다. 없으면 null. */
async function nextJob(): Promise<Job | null> {
  while (queue.length > 0) {
    const i = queue.findIndex((job) => job.notBefore <= Date.now());
    if (i >= 0) return queue.splice(i, 1)[0];
    flush();
    await new Promise((ok) => setTimeout(ok, POLL_MS));
  }
  return null;
}

async function work(): Promise<void> {
  for (let job = await nextJob(); job; job = await nextJob()) {
    let verdict: Verdict | 'denied' | 'waiting';
    try {
      verdict = await judge(job);
    } catch (err) {
      console.warn('[doc-loads] judge failed:', err);
      verdict = unknown(job.load, 'unreadable');
    }
    if (verdict === 'waiting') {
      queue.push({ ...job, notBefore: Date.now() + RETRY_DELAY_MS });
      continue;
    }
    // 바쁠 때 보안 프로그램이 열기를 잠깐 거부하는 일이 있다. 뒤에 선 것을 막지 않게 줄 맨 뒤로 보낸다.
    if (verdict === 'denied' && ++job.attempts < OPEN_ATTEMPTS) {
      queue.push({ ...job, notBefore: Date.now() + RETRY_DELAY_MS });
      continue;
    }
    done.push({ db: job.db, row: toRow(job.load, verdict === 'denied' ? unknown(job.load, 'unreadable') : verdict) });
    if (queue.length === 0 || done.length >= 50) flush();
  }
  running--;
}

function flush(): void {
  const rows = done;
  done = [];
  for (const db of new Set(rows.map((r) => r.db))) {
    try {
      insertDocLoads(db, rows.filter((r) => r.db === db).map((r) => r.row));
    } catch (err) {
      console.warn('[doc-loads] insert skipped:', err);
    }
  }
}

const toRow = ({ source, ref_id, session_id, agent_id, cwd, loaded_at }: Load, verdict: Verdict): DocLoadRow =>
  ({ source, ref_id, session_id, agent_id, cwd, loaded_at, ...verdict });

const unknown = (load: Load, status: DocLoadRow['status'], path = load.path ?? load.label): Verdict =>
  ({ file_path: path, content_hash: null, bytes: null, status, part: load.part });

// =============================================================================
// 판정
// =============================================================================

interface Version { sig: string; hash: string; /** 줄바꿈 방식·끝 빈칸을 뺀 글의 해시. */ loose: string; bytes: number; /** 실린 적이 확인된 판. */ known: string | null }
/** 경로 → 마지막으로 읽은 판. 시각·크기가 같으면 다시 열지 않는다. */
const hashes = new Map<string, Version>();

const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');
const looseText = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trimEnd();

async function judge({ db, load, stat: early }: Job): Promise<Verdict | 'denied' | 'waiting'> {
  let path = load.path;
  if (load.source === 'skill') {
    const cwd = load.cwd ?? '/';
    const realCwd = await realpath(cwd).catch(() => cwd);
    path = findSkillFile(db, load.label, realCwd);
    if (path === null && isSyncPending(cwd)) return 'waiting'; // 카탈로그가 아직 채워지는 중이다
  }
  if (path === null) return unknown(load, 'unresolved');
  const before = await (early ?? statOf(path));
  if (!before.ok) return unknown(load, isGone(before.code) ? 'missing' : 'unreadable', path);
  return judgeFile(load, path, before.stat);
}

async function judgeFile(load: Load, path: string, before: Stats): Promise<Verdict | 'denied'> {
  if (!before.isFile() || before.size > MAX_BYTES) return unknown(load, 'skipped', path);
  const sig = signature(before);
  const untouched = load.started_at !== null && Math.max(before.mtimeMs, before.ctimeMs) < load.started_at - SAFE_MARGIN_MS;
  const cached = hashes.get(path);
  const ok = (v: Pick<Version, 'hash' | 'bytes'>, part: Verdict['part']): Verdict => ({ file_path: path, content_hash: v.hash, bytes: v.bytes, status: 'ok', part });
  // 실리기 전부터 그대로이고 돌려준 글도 같은 파일은 다시 열지 않는다. 일부만 읽은 것은 그 줄을 보려고 연다.
  if (cached?.sig === sig && untouched && (load.output === undefined || (load.source === 'read' && load.part === 'full' && sha256(looseText(load.output)) === cached.loose))) {
    cached.known = cached.hash;
    return ok(cached, load.part);
  }

  let content: Buffer;
  try {
    content = await readFile(path);
  } catch (err) {
    return isGone((err as NodeJS.ErrnoException).code) ? unknown(load, 'missing', path) : 'denied';
  }
  const after = await statOf(path);
  const steady = after.ok && signature(after.stat) === sig;
  const text = content.toString('utf8');
  const version: Version = { sig, hash: sha256(content), loose: sha256(looseText(text)), bytes: content.byteLength, known: cached?.known ?? null };
  if (steady) remember(path, version);

  const shown = shownPart(load, text);
  if (shown === null) return unknown(load, load.source === 'bash' && untouched && steady ? 'unmatched' : 'changed', path);
  const same = load.source === 'read' && shown === 'full' && sha256(load.output!) === version.hash;
  if (!(untouched && steady) && !same && version.known !== version.hash) return unknown({ ...load, part: shown }, 'changed', path);
  version.known = version.hash;
  return ok(version, shown);
}

/** 도구가 돌려준 글이 이 파일의 글이면 그 범위, 아니면 null. 돌려준 글이 없는 길(지침·스킬)은 파일 전체로 본다. */
function shownPart(load: Load, text: string): Verdict['part'] {
  if (load.output === undefined) return load.part;
  if (load.source === 'bash') return matchOutput(text, load.output);
  const start = (load.startLine || 1) - 1;
  const own = load.part === 'full' ? text : text.split('\n').slice(start, start + load.output.split('\n').length).join('\n');
  return looseText(own) === looseText(load.output) ? load.part : null;
}

function remember(path: string, entry: Version): void {
  hashes.delete(path);
  if (hashes.size >= HASH_CACHE_MAX) hashes.delete(hashes.keys().next().value as string);
  hashes.set(path, entry);
}

const signature = (s: Stats): string => `${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;

const statOf = (path: string): Promise<StatResult> =>
  stat(path).then((s) => ({ ok: true as const, stat: s }), (err: NodeJS.ErrnoException) => ({ ok: false as const, code: err.code ?? '' }));

const isGone = (code: string | undefined): boolean => code === 'ENOENT' || code === 'ENOTDIR';

/** Bash 출력에 문서 전체가 있으면 full, 이어진 몇 줄이 있으면 partial, 없으면 null. */
export function matchOutput(document: string, output: string): 'full' | 'partial' | null {
  const text = looseText(document);
  const shown = output.replace(/\r\n/g, '\n');
  if (!text) return null;
  if (`\n${shown}\n`.includes(`\n${text}\n`)) return 'full';
  const chunks = (s: string): string[] => {
    const lines = s.split('\n');
    return lines.slice(0, Math.max(0, lines.length - MATCH_LINES + 1)).map((_, i) => lines.slice(i, i + MATCH_LINES).join('\n'));
  };
  const seen = new Set(chunks(shown));
  return chunks(text).some((c) => c.trim().length >= MATCH_CHARS && seen.has(c)) ? 'partial' : null;
}
