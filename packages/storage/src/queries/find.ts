/**
 * 찾기 — 찾을 글만 모은 표(find_texts, Migration 098)를 훑는다. 응답의 모양은 @spyglass/types find.ts.
 *
 * 날마다의 수를 함께 주므로 늘 끝까지 훑는다(32MB 에 0.1초 안). 글은 이번 쪽의 것만 읽는다.
 * 기본 범위는 사람이 알아볼 것만이다: 답은 워커(hub_role worker)가 아닌 대화에서 턴의 마지막 것, 파일은 임시 폴더 밖의 것.
 * 나머지는 일하는 중간에 한 말이 대부분이라 늘어놓으면 찾는 답이 묻힌다.
 * 호출자: server routes/find.ts
 */
import { HIDDEN, hideSecrets } from '@spyglass/types';
import type { Database } from 'bun:sqlite';
import type { FindKind, FindResponse, FindRow } from '@spyglass/types';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { FIND_TEXTS_COVERED_KEY } from './find-texts';
import { getMetadata } from './metadata';
import { projectNameIn } from './project-alias';

/** 한 줄에 싣는 글의 길이. 내 말은 그대로 다시 쓰려고 찾으므로 길게 준다. */
const TEXT_MAX: Record<FindKind, number> = { mine: 2_000, answer: 300, decision: 300, file: 4_096 };
/** 찾은 자리 앞에 남기는 글자 수. */
const LEAD = 40;
const WORDS_MAX = 8;

/** 임시 폴더. 암호로 담긴 경로는 푼 뒤에 본다. */
const TEMP_ROOTS = ['/tmp/', '/private/tmp/', '/private/var/folders/', '/var/folders/'];
export const isTemp = (path: string): boolean => TEMP_ROOTS.some((r) => path.startsWith(r)) || path.includes('/.tmp/');
const DEFAULT_SCOPE = `(kind <> 'answer' OR (is_last = 1 AND session_id NOT IN (SELECT id FROM sessions WHERE hub_role = 'worker')))
  AND (kind <> 'file' OR NOT (${TEMP_ROOTS.map((r) => `text LIKE '${r}%'`).join(' OR ')} OR text LIKE '%/.tmp/%'))`;

export interface FindOptions {
  q: string;
  kind?: FindKind;
  /** 이 프로젝트의 대화에서만. 합친 옛 이름이어도 된다. */
  project?: string;
  /** 기본 범위 밖도 준다. */
  all?: boolean;
  /** 앞 쪽의 next, 또는 시각(ms) — 그 앞의 줄부터 준다. */
  before?: string;
  limit: number;
}

type UnnamedRow = Omit<FindRow, 'name' | 'projectAliasNo'>;
export type FindResult = Omit<FindResponse, 'rows' | 'project'> & { rows: UnnamedRow[] };

interface Hit { at: number; id: string; part: number; kind: FindKind; text: string | null }
type Position = Pick<Hit, 'at' | 'id' | 'part'>;

/** LIKE 처럼 영문만 크고 작음을 가리지 않는다. 글자 수가 그대로라 찾은 자리를 원래 글에 쓸 수 있다. */
export const fold = (s: string): string => s.replace(/[A-Z]+/g, (c) => c.toLowerCase());
const byNewest = (a: Position, b: Position): number =>
  b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) || a.part - b.part;

/** 낱말마다 나눈다. 모두 든 글만 찾는다. */
export function wordsOf(q: string): string[] {
  return [...new Set(fold(q.normalize('NFC')).split(/\s+/).filter(Boolean))].slice(0, WORDS_MAX);
}

/** 쪽의 자리를 읽는다. 읽을 수 없으면 null. */
export function parseBefore(raw: string): Position | null {
  const m = /^(\d+)(?:\.(\d+)\.(.+))?$/.exec(raw);
  if (!m) return null;
  // 시각만 주면 그 시각의 줄도 뺀다 — 같은 시각의 줄 가운데 맨 뒤에 선 것으로 본다.
  return m[3] === undefined ? { at: Number(m[1]), id: '', part: Infinity } : { at: Number(m[1]), id: m[3], part: Number(m[2]) };
}

export function findTexts(db: Database, { q, kind, project, all = false, before, limit }: FindOptions): FindResult {
  const { from, filling } = foundSpan(db);
  const words = wordsOf(q);
  const kinds: FindResult['kinds'] = { mine: 0, answer: 0, decision: 0, file: 0 };
  if (words.length === 0) return { from, filling, rows: [], next: null, days: [], kinds };

  const found = onePerFile(search(db, words, { project, all }).sort(byNewest));
  for (const h of found) kinds[h.kind]++;
  const hits = kind ? found.filter((h) => h.kind === kind) : found;
  const days = new Map<string, number>();
  for (const { at } of hits) {
    const day = localDay(at);
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  const start = before === undefined ? null : parseBefore(before);
  // 시각의 차례에서 빼 둔다 — 그 자리에서 쪽이 바뀌어도 다음 쪽에 다시 나오지 않게.
  const named = hits.find((h) => h.kind === 'file' && isNamed(h.text!, q));
  const rest = hits.filter((h) => h !== named && (!start || byNewest(start, h) < 0));
  const page = rest.slice(0, limit);
  const last = page.at(-1);
  return {
    from, filling, rows: [...(named && !start ? [named] : []), ...page].map((h) => rowOf(db, h, words[0]!)),
    next: last && rest.length > page.length ? `${last.at}.${last.part}.${last.id}` : null,
    days: [...days].map(([day, n]) => ({ day, n })), kinds,
  };
}

/** 파일 이름이나 경로의 끝을 그대로 쳤는가. */
function isNamed(path: string, q: string): boolean {
  const name = fold(q.normalize('NFC').trim());
  return `/${fold(path)}`.endsWith(name.startsWith('/') ? name : `/${name}`);
}

function search(db: Database, words: string[], { project, all }: Required<Pick<FindOptions, 'all'>> & Pick<FindOptions, 'project'>): Hit[] {
  const named = project === undefined ? null : projectNameIn(db, 'project_name', project);
  const where = [named ? `session_id IN (SELECT id FROM sessions WHERE ${named.sql})` : '1', all ? '1' : DEFAULT_SCOPE];
  // 암호문은 SQL 로 못 찾으므로 모두 읽어 풀어 본다.
  const like = words.map(() => `text LIKE ? ESCAPE '\\'`).join(' AND ');
  const rows = db.query(`SELECT at, request_id, part, kind, CASE WHEN kind = 'file' OR text_algo IS NOT NULL THEN text END, text_algo
    FROM find_texts WHERE ${where.join(' AND ')} AND (text_algo IS NOT NULL OR (${like}))`)
    .values(...(named?.params ?? []), ...words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`)) as Array<[number, string, number, FindKind, string | null, string | null]>;
  const key = getActiveKey();
  const hits: Hit[] = [];
  for (const [at, id, part, k, raw, algo] of rows) {
    const text = algo === null ? raw : openText(raw, algo, key) ?? '';
    if (algo !== null) {
      const folded = fold(text!);
      if (!words.every((w) => folded.includes(w)) || (k === 'file' && !all && isTemp(text!))) continue;
    }
    hits.push({ at, id, part, kind: k, text: k === 'file' ? text : null });
  }
  return hits;
}

/** 키가 없거나 깨졌으면 null — 한 줄 때문에 찾기 전체가 실패하지 않게 한다. */
export function openText(text: string | null, algo: string | null, key: Buffer | null): string | null {
  try {
    return decodeText(text, algo, key);
  } catch {
    return null;
  }
}

/** 같은 파일을 고칠 때마다 한 줄이면 다른 파일이 밀려난다 — 마지막으로 고친 것만 남긴다. hits 는 새것부터다. */
function onePerFile(hits: Hit[]): Hit[] {
  const seen = new Set<string>();
  return hits.filter(({ text }) => {
    if (text === null) return true;
    if (seen.has(text)) return false;
    seen.add(text);
    return true;
  });
}

function rowOf(db: Database, { id, part, kind, at }: Hit, word: string): UnnamedRow {
  const r = db.query(`SELECT f.session_id AS sessionId, f.turn_id AS turnId, s.project_name AS project, f.text, f.text_algo AS algo
    FROM find_texts f LEFT JOIN sessions s ON s.id = f.session_id WHERE f.request_id = ? AND f.part = ?`)
    .get(id, part) as { sessionId: string; turnId: string | null; project: string | null; text: string; algo: string | null };
  // 가리면 길이가 달라지므로 가린 글에서 자리를 잰다. 찾은 말이 가려졌으면 가린 자리를 가리킨다.
  const full = hideSecrets(openText(r.text, r.algo, getActiveKey()) ?? '');
  const seen = fold(full).indexOf(word);
  const [found, length] = seen < 0 && full.includes(HIDDEN) ? [full.indexOf(HIDDEN), HIDDEN.length] : [seen, word.length];
  const text = around(full, found, TEXT_MAX[kind]);
  return {
    kind, id: part === 0 ? id : `${id}.${part}`, at, sessionId: r.sessionId, turnId: r.turnId, project: r.project,
    text: text.text, cut: text.text.length < full.length, mark: [found - text.start, length], path: kind === 'file' ? full : null,
  };
}

/** 찾은 자리가 들도록 max 자를 자른다. 앞은 문장이나 낱말이 시작하는 데서 자르고, 그림 글자(두 칸짜리)의 가운데는 자르지 않는다. */
function around(full: string, found: number, max: number): { text: string; start: number } {
  if (full.length <= max) return { text: full, start: 0 };
  const inPair = (i: number): boolean => i > 0 && i < full.length && /[\uDC00-\uDFFF]/.test(full[i]!) && /[\uD800-\uDBFF]/.test(full[i - 1]!);
  let start = found < max - LEAD ? 0 : Math.min(found - LEAD, full.length - max);
  if (start > 0) start += headOf(full.slice(start, found));
  if (inPair(start)) start--;
  let end = Math.min(full.length, start + max);
  if (inPair(end)) end--;
  return { text: full.slice(start, end), start };
}

/** 찾은 자리 앞의 글에서 읽기 시작할 곳 — 마지막 문장의 처음, 없으면 첫 낱말의 처음. 띄어 쓰지 않는 글이면 그대로 둔다. */
function headOf(lead: string): number {
  const ends = [...lead.matchAll(/[.!?…]+\s+|[。！？\n]\s*/g)];
  const end = ends.at(-1) ?? /\s+(?:[^\p{L}\p{N}\s]+\s+)*/u.exec(lead);
  return end ? end.index + end[0].length : 0;
}

/** 담아 둔 기간. */
export function foundSpan(db: Database): Pick<FindResponse, 'from' | 'filling'> {
  const covered = getMetadata(db, FIND_TEXTS_COVERED_KEY);
  if (covered !== '0') return { from: covered === null ? null : Number(covered), filling: true };
  return { from: (db.query('SELECT MIN(at) AS t FROM find_texts').get() as { t: number | null }).t, filling: false };
}

/** 그 시각이 든 날의 처음과 다음 날의 처음. after 만큼 뒤의 날로 옮긴다. */
export function dayBounds(at: number, after = 0): [from: number, to: number] {
  const d = new Date(at);
  const start = (days: number): number => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
  return [start(after), start(after + 1)];
}

/** 이 Mac 의 날짜. */
export function localDay(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
