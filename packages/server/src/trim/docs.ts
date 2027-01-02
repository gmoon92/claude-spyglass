/**
 * trim/docs.ts — 「다듬기」의 문서 쪽.
 *   - trimDocs: 사용되지 않은 문서, 겹친 문장, 규칙과 스킬의 가지. 오래 걸려 「문서」의 셈이 새로 나왔을 때만 돈다
 *   - trimFates: 후보였던 문서의 지금. 화면이 읽을 때마다 돈다. 그래서 이미 다듬은 것은 제자리로 돌아왔는지만 보고, 나머지(이름을 바꿨나, 다시 찾았나)는 trimDocs 가 본다
 *
 * 파일 수백 개를 읽으므로 문서 계산 Worker 에서만 돈다(docs-health/compute-worker op 'trim', 'trim-fates'). DB 도 파일도 고치지 않는다.
 * 문서 목록은 폴더를 맞출 때만 새로워져, 막 옮긴 문서가 그 안에 남아 있다. 그래서 원래 자리의 파일을 직접 본다.
 *
 * 호출 흐름: routes/trim.ts → runner.trimDocs·trimFates → trim/answer.ts
 */
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  copyTest, docDeletedAt, docKey, firstCallsByProject, getRulesAtStart, listDocFiles, listLoadedRulePaths, listRenamedDocs, listTrimSeen, localDay, metaDocCallAlias, reconstructProxyPayloadText, talksByInstruction, tokensAtStart, useWindowStart, wantedAgain,
  type MetaDocType, type TrimSeen,
} from '@spyglass/storage';
import type { TrimLeftOut } from '@spyglass/types';
import { docCopyRules, latestContentHashes } from '../docs-health/doc-copies';
import { canonicalProject } from '../docs-health/doc-effect';
import { docUses, lastDocUses } from '../docs-health/doc-uses';
import type { DocHealthRow, DocsOverview } from '../docs-health/overview';
import { unusedDocs } from '../docs-health/unused-docs';
import { openDocFiles, ruleFileText, withUnread } from '../hit-rate/service';
import { printOf } from './print';
import { QUIET_DAYS, type Fate, type Found } from './seen';
import { sentencesOf } from './sentences';
import { listedDocs, textTokens } from './size';

const DAY_MS = 86_400_000;
/** 대화를 시작할 때 읽는 양은 최근 이만큼의 대화로 잰다. */
const START_MS = 7 * DAY_MS;
/** 원본이 남아 있어 다시 찾았는지 볼 수 있는 동안. */
const RAW_MS = 29 * DAY_MS;
const ARCHIVE_DEPTH = 5;
const ARCHIVE_MAX = 2_000;

export type TrimDocsInput = Pick<DocsOverview, 'docs' | 'ghost'>;

export interface UnusedFound extends Found { kind: 'unused-doc'; doc: { id: number; kind: string }; place: string; talk_days: number; last_used: string | null; old_name: string | null }
export interface RepeatedFound extends Found { kind: 'repeated-rule'; place: string; places: [string, string]; sentences: string[] }
export interface DocTwig { key: string; name: string; days: number | null; days_30: number | null; last: string | null; /** 규칙의 것은 묶을 때 정한다(trim/answer.ts). */ item: string | null }

export interface TrimDocs {
  /** 읽지 못한 글이 있다. 그 글에 이름이 있을 수 있어 unused 는 비고, repeated 는 읽은 글의 것만 있다. */
  unread: boolean;
  unused: UnusedFound[];
  left_out: Record<TrimLeftOut, number>;
  repeated: RepeatedFound[];
  start_tokens: number | null;
  rules: DocTwig[];
  skills: DocTwig[];
  /** 이미 다듬은 것의 key → 없어진 때와, 끝까지 살펴본 지금. */
  later: Record<string, { gone_at: number; fate: Fate }>;
}
/** places: 사용되지 않은 문서의 key → 같은 문서가 있는 자리 모두(placesByKey). */
export interface TrimFatesInput { found: Found[]; places: Record<string, string[]> }

/** 문서 목록의 내용 해시와 같은 셈(meta-docs scanner). */
const contentHash = (path: string): string | null => {
  try {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
};
/** 볼 수 없으면 null. 없다고 말하지 않는다. */
function isThere(path: string): boolean | null {
  try {
    return statSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return null;
  }
}
/** 디스크를 뺐거나 폴더의 이름을 바꾸면 그 안의 문서가 모두 없어 보인다. */
const folderStands = (path: string): boolean => {
  const at = path.lastIndexOf('/.claude/');
  return existsSync(at < 0 ? dirname(path) : path.slice(0, at));
};
export const docItemKey = (kind: string, name: string): string => `unused-doc:${kind}:${name}`;

const placesOf = (doc: DocHealthRow): string[] => doc.locations.flatMap((l) => (l.work_copy || l.file_path === null ? [] : [l.file_path]));
export const placesByKey = (docs: readonly DocHealthRow[], keys: ReadonlySet<string>): Record<string, string[]> =>
  Object.fromEntries(docs.flatMap((d) => { const key = docItemKey(d.kind, d.name); return keys.has(key) ? [[key, placesOf(d)]] : []; }));

/** @param opened 파일을 하나 열 때마다. */
export async function trimDocs(db: Database, input: TrimDocsInput, now: number, opened = (): void => {}): Promise<TrimDocs> {
  const from = useWindowStart(now);
  // 볼 수 없는 것은 있다고 본다. 모든 자리에서 없어진 것만 뺀다.
  const docs = input.docs.filter((d) => { const places = placesOf(d); return places.length === 0 || places.some((p) => isThere(p) !== false); });
  const list = { docs, ghost: input.ghost };
  const uses = lastDocUses(db, now) ?? docUses(db, list, now);
  const unused = await unusedDocs(db, list, uses, now, opened);
  const sizeOf = sizer(db, now);

  const found = unused.docs.flatMap(({ doc, last_used, old_name, talk_days }): UnusedFound[] => {
    const place = placesOf(doc).find((p) => isThere(p));
    if (place === undefined) return [];
    return [{
      key: docItemKey(doc.kind, doc.name), kind: 'unused-doc', name: doc.name, doc: { id: doc.id, kind: doc.kind }, place, prints: ruleFileText(place)?.hash ?? null, tokens: sizeOf(doc),
      talk_days, last_used, old_name,
    }];
  });
  const repeated = await repeatedRules(db, from, opened);

  const first = new Date(from).toLocaleDateString('en-CA');
  const useOf = new Map(uses.docs.map((u) => [docKey(u.kind, u.name), u.days]));
  const items = new Set(found.map((f) => f.key));
  return {
    unread: unused.texts_unread || repeated.unread, unused: found, repeated: repeated.found, start_tokens: tokensAtStart(db, now - START_MS, now + 1),
    left_out: unused.left_out,
    rules: getRulesAtStart(db, { from, to: now }).filter((r) => isThere(r.path)).map((r): DocTwig => ({
      key: `rule:${printOf(r.path)}`, name: basename(r.path), days: null, days_30: null, last: null, item: null,
    })),
    skills: docs.map((d): DocTwig => {
      const days = useOf.get(docKey(d.kind, d.name)) ?? [];
      const key = docItemKey(d.kind, d.name);
      return { key: `${d.kind}:${d.name}`, name: d.name, days: days.length, days_30: days.filter((day) => day >= first).length, last: days.at(-1) ?? null, item: items.has(key) ? key : null };
    }),
    later: laterOf(db, docs, now),
  };
}

/** 문서의 이름과 설명이 대화를 시작할 때 차지하는 토큰. 그 문서가 걸리는 프로젝트마다 첫 호출에 실린 줄의 가운데 값이고, 가운데가 둘이면 작은 쪽이다. 스킬이 많은 곳에서는 이름만 실려 프로젝트마다 크게 다르다. 실린 것을 못 보면 null. */
function sizer(db: Database, now: number): (doc: DocHealthRow) => number | null {
  let lists: Map<string, Map<string, string>> | null = null;
  const read = (): Map<string, Map<string, string>> => new Map([...firstCallsByProject(db, now - START_MS)].flatMap(([project, row]) => {
    try {
      const { text } = reconstructProxyPayloadText(db, row);
      return text ? [[project, listedDocs(text)] as const] : [];
    } catch {
      return [];
    }
  }));
  return ({ kind, name, locations }) => {
    lists ??= read();
    const own = locations.filter((l) => !l.work_copy);
    const anywhere = own.some((l) => l.source !== 'projectSettings' || l.project === null);
    const projects = anywhere ? [...lists.keys()] : own.map((l) => canonicalProject(db, l.project!));
    const names = [name, ...own.map((l) => metaDocCallAlias(kind as MetaDocType, l.file_path))];
    const sizes = [...new Set(projects)].flatMap((project) => {
      const line = names.map((n) => (n === null ? undefined : lists!.get(project)?.get(n))).find((l) => l !== undefined);
      return line === undefined ? [] : [textTokens(line)];
    }).sort((a, b) => a - b);
    return sizes.length === 0 ? null : sizes[(sizes.length - 1) >> 1]!;
  };
}

const pairKey = (a: string, b: string): string => `repeated-rule:${printOf(`${a}\n${b}`)}`;
const sentencesIn = (path: string): string[] | null => {
  const file = ruleFileText(path);
  return file && sentencesOf(file.text);
};

/** 30일에 한 대화에 함께 실린 두 문서에 똑같이 있는 문장. 같은 파일의 사본과 작업 복사본은 보지 않는다. */
async function repeatedRules(db: Database, from: number, opened: () => void): Promise<{ found: RepeatedFound[]; unread: boolean }> {
  const isCopy = copyTest(db);
  const talks = talksByInstruction(db, from);
  const files = new Map<string, string[]>();
  const known = new Set<string>();
  // 내용이 같으면 경로가 짧은 것이 원본이다. 저장소 옆에 만든 작업 복사본은 이름 차례로는 원본보다 앞에 선다.
  const paths = [...talks.keys()].filter((p) => !isCopy(p));
  await openDocFiles(paths, opened);
  const { unread } = withUnread(() => {
    for (const path of paths.sort((x, y) => x.length - y.length || (x < y ? -1 : 1))) {
      const file = ruleFileText(path);
      // 링크로 이어진 같은 파일도 내용이 같아 여기서 빠진다.
      if (!file?.hash || known.has(file.hash)) continue;
      const sentences = sentencesOf(file.text);
      if (sentences.length === 0) continue;
      known.add(file.hash);
      files.set(path, sentences);
    }
  });
  const holders = new Map<string, string[]>();
  for (const [path, sentences] of [...files].sort(([x], [y]) => (x < y ? -1 : 1))) for (const s of sentences) holders.set(s, [...(holders.get(s) ?? []), path]);
  const pairs = new Map<string, RepeatedFound>();
  for (const [sentence, paths] of holders) {
    for (const [i, a] of paths.entries()) for (const b of paths.slice(i + 1)) {
      const key = pairKey(a, b);
      const pair = pairs.get(key);
      if (pair) pair.sentences.push(sentence);
      else if (![...talks.get(a)!].some((t) => talks.get(b)!.has(t))) continue;
      else pairs.set(key, { key, kind: 'repeated-rule', name: basename(b), place: b, places: [a, b], sentences: [sentence], prints: null, tokens: null });
    }
  }
  const found = [...pairs.values()].map((p) => ({ ...p, tokens: textTokens(p.sentences.join('\n')), prints: JSON.stringify({ places: p.places, sentences: p.sentences.map(printOf) }) }));
  return { found, unread };
}

// ── 후보였던 것의 지금 ──────────────────────────────────────────────────────

/** 「문서」의 셈이 나온 뒤에 옮긴 것도 알아채도록, 남긴 줄과 지금의 후보를 모두 본다. */
export function trimFates(db: Database, { found, places }: TrimFatesInput, now: number): Record<string, Fate> {
  const seen = listTrimSeen(db).filter((r) => r.kind !== 'unused-tool');
  const kept = new Set(seen.map((r) => r.key));
  const rows = [...seen, ...found.filter((f) => !kept.has(f.key)).map((f): TrimSeen => ({
    ...f, start_tokens: null, seen_day: localDay(now), gone_at: null, moved_to: null, wanted_at: null, wanted_talks: 0,
  }))];
  const fateOf = fatesIn(db, rows, places, now);
  return Object.fromEntries(rows.map((r) => [r.key, fateOf(r, r.gone_at === null)]));
}

function laterOf(db: Database, docs: readonly DocHealthRow[], now: number): TrimDocs['later'] {
  const rows = listTrimSeen(db).filter((r) => r.kind !== 'unused-tool');
  const fateOf = fatesIn(db, rows, placesByKey(docs, new Set(rows.map((r) => r.key))), now);
  return Object.fromEntries(rows.flatMap((r) => (r.gone_at === null ? [] : [[r.key, { gone_at: r.gone_at, fate: fateOf(r, true) }]])));
}

interface Pair { places: [string, string]; sentences: string[] }
interface Look { read: () => Set<string>; hashOf: (path: string) => string | null; renamed: () => Map<string, string>; printsIn: (path: string) => Set<string> | null; pairs: readonly Pair[] }

/** 셈 한 번 동안 쓴다. full 이 아니면 제자리로 돌아왔는지만 본다. */
function fatesIn(db: Database, rows: readonly TrimSeen[], places: Record<string, string[]>, now: number): (r: TrimSeen, full: boolean) => Fate {
  const known = new Map<string, string | null>();
  // 줄마다 같은 폴더를 뒤지므로 한 번 읽은 파일은 다시 읽지 않는다.
  const hashOf = (path: string): string | null => {
    if (!known.has(path)) known.set(path, contentHash(path));
    return known.get(path)!;
  };
  const printsOf = new Map<string, Set<string> | null>();
  const printsIn = (path: string): Set<string> | null => {
    if (!printsOf.has(path)) { const own = sentencesIn(path); printsOf.set(path, own && new Set(own.map(printOf))); }
    return printsOf.get(path)!;
  };
  let names: Map<string, string> | null = null;
  const look: Look = { read: liveHashes(db), hashOf, renamed: () => (names ??= listRenamedDocs(db)), printsIn, pairs: rows.flatMap((r) => (r.kind === 'repeated-rule' ? [JSON.parse(r.prints!) as Pair] : [])) };
  return (r, full) => (r.kind === 'repeated-rule' ? ruleFate(db, r, look, full, now) : docFate(db, r, places[r.key] ?? [], look, full, now));
}

const stillGone = (r: TrimSeen): Fate => ({ now: 'gone', at: r.gone_at!, to: r.moved_to, wanted: null });

/**
 * 한쪽에서 그 문장이 모두 사라지고 다른 쪽에 모두 남아 있을 때만 다듬은 것이다.
 * 사라진 문장이 모두 든 다른 파일이 있으면 이름을 바꿨거나 떼어 낸 것이라 줄지 않았다. 전부터 있던 파일은 떼어 낸 곳이 아니라 보지 않는다.
 * 그 문장의 짝이던 것과, 마지막으로 후보였던 날보다 먼저 바뀐 것이다. 저장소 옆에 만든 작업 복사본에는 줄이기 전의 글이 남아 있다.
 */
function ruleFate(db: Database, r: TrimSeen, { pairs, printsIn }: Look, full: boolean, now: number): Fate {
  const { places: [a, b], sentences } = JSON.parse(r.prints!) as Pair;
  const prints = [a, b].map((path) => {
    const there = isThere(path);
    if (there === null || (!there && !folderStands(path))) return null;
    return there ? printsIn(path) : new Set<string>();
  });
  const [inA, inB] = prints;
  if (!inA || !inB) return { now: 'unknown' };
  if (sentences.some((s) => inA.has(s) && inB.has(s))) return { now: 'here' };
  const cut = sentences.every((s) => inA.has(s)) ? b : sentences.every((s) => inB.has(s)) ? a : null;
  if (cut === null) return { now: 'mixed' };
  if (!full) return stillGone(r);
  const since = new Date(`${r.seen_day}T00:00:00`).getTime();
  const before = new Set([a, b, ...pairs.filter((p) => sentences.every((s) => p.sentences.includes(s))).flatMap((p) => p.places)]);
  for (const path of new Set([...filesUnder(dirname(cut), 2), ...listLoadedRulePaths(db, useWindowStart(now))])) {
    // 이름만 바꾸면 mtime 은 그대로다. 볼 수 없는 폴더에서는 statSync 가 던지므로 읽히는 파일만 잰다.
    if (!before.has(path) && sentences.every((s) => printsIn(path)?.has(s)) && (statSync(path, { throwIfNoEntry: false })?.ctimeMs ?? 0) >= since) return { now: 'moved_name' };
  }
  return { now: 'gone', at: statSync(cut, { throwIfNoEntry: false })?.mtimeMs ?? now, place: cut, name: basename(cut), to: null, wanted: null };
}

/** 내용의 해시 → 지금 읽히는 자리. 작업 복사본의 것은 아니다. 이름을 바꾼 것을 가르는 데 쓴다. */
function liveHashes(db: Database): () => Set<string> {
  let hashes: Set<string> | null = null;
  return () => {
    if (hashes) return hashes;
    const { isWorkCopy } = docCopyRules(db);
    const byId = latestContentHashes(db);
    hashes = new Set(listDocFiles(db).flatMap((d) => (byId.has(d.id) && !isWorkCopy(d) && existsSync(d.file_path) ? [byId.get(d.id)!] : [])));
    return hashes;
  };
}

function docFate(db: Database, r: TrimSeen, places: readonly string[], { read, hashOf, renamed }: Look, full: boolean, now: number): Fate {
  const [, kind, ...rest] = r.key.split(':');
  const name = rest.join(':');
  const place = r.place!;
  const there = isThere(place);
  if (there || places.some((p) => isThere(p))) return { now: 'here' };
  if (there === null || !folderStands(place)) return { now: 'unknown' };
  if (!full) return stillGone(r);
  // 목록이 아직 모르는 새 이름은 같은 종류의 폴더에서 바로 찾는다. 목록의 이름을 모두 견주는 것은 오래 걸려 맨 뒤에 본다.
  const unit = basename(place) === 'SKILL.md' ? dirname(place) : place;
  if ((r.prints !== null && (read().has(r.prints) || filesUnder(dirname(unit), 2).some((f) => hashOf(f) === r.prints))) || renamed().has(docKey(kind!, name))) return { now: 'moved_name' };

  const at = place.lastIndexOf('/.claude/');
  const moved = r.moved_to !== null && isThere(r.moved_to) ? r.moved_to
    : r.prints === null || at < 0 ? null : filesUnder(join(place.slice(0, at), '.claude/archive'), ARCHIVE_DEPTH).find((f) => hashOf(f) === r.prints) ?? null;
  // 폴더째 옮기면 안의 파일은 그대로라, 폴더의 바뀐 때가 옮긴 때다.
  const leftAt = moved === null ? docDeletedAt(db, place) : Math.round(statSync(basename(moved) === 'SKILL.md' ? dirname(moved) : moved).ctimeMs);
  // 마지막으로 후보였던 날보다 앞이면 다른 사본의 때다.
  const gone = r.gone_at ?? (leftAt === null || leftAt > now || localDay(leftAt) < r.seen_day ? now : leftAt);
  const names = [name, metaDocCallAlias(kind as MetaDocType, place)].filter((n) => n !== null);
  return { now: 'gone', at: gone, to: moved, wanted: now - gone > RAW_MS ? null : wantedAgain(db, gone, QUIET_DAYS, { names, place }) };
}

/** 그 폴더 아래의 .md. 숨은 폴더는 보지 않고, 너무 많으면 거기까지만. */
function filesUnder(folder: string, depth: number): string[] {
  const out: string[] = [];
  const walk = (dir: string, left: number): void => {
    let entries: ReturnType<typeof list>;
    try {
      entries = list(dir);
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= ARCHIVE_MAX) return;
      if (e.isDirectory() && left > 1 && !e.name.startsWith('.') && e.name !== 'node_modules') walk(join(dir, e.name), left - 1);
      else if (e.isFile() && e.name.endsWith('.md')) out.push(join(dir, e.name));
    }
  };
  const list = (dir: string) => readdirSync(dir, { withFileTypes: true });
  walk(folder, depth);
  return out;
}
