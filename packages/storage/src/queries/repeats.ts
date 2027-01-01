/**
 * 되풀이한 부탁 — 여러 날에 걸쳐 비슷하게 한 말을 묶고, 그 턴에서 불린 스킬을 붙인다. 응답의 모양은 @spyglass/types repeats.ts.
 *
 * 말은 찾을 글만 모은 표(find_texts, Migration 098)에서 읽는다. 짧은 조각이 얼마나 겹치는지로 비슷함을 재고(드문 조각일수록 무겁게),
 * 비슷한 말이 많은 것부터 차례로 묶는다(「또」의 표도 같은 묶음을 센다, queries/again/said.ts). 어느 말이 어느 묶음에 드는지는 어림이라, 사용자가 「이건 아님」으로 뺄 수 있다.
 * 모든 말을 서로 견주므로 누를 때마다 부르지 않는다 — 마지막 답을 들고 있는 조회(server runtime/answer-cache.ts)로 둔다.
 * 호출자: server routes/repeats.ts (GET /api/repeats), queries/again/said.ts
 */
import type { Database } from 'bun:sqlite';
import { AGAIN_ASK_OPENERS, ORCA_NUDGE_RE, type Repeat } from '@spyglass/types';
import { getActiveKey } from '../runtime/encryption';
import { localDay, openText } from './find';
import { mustSeal } from './find-texts';
import { ASSENT } from './nods';
import { putAwayKeys } from './now-away';
import { matchPrints, printOf } from './repeat-print';

export const SIMILAR = 0.45;
export const MIN_ASKS = 3;
export const MIN_DAYS = 2;
/** 자정을 넘긴 한 번의 일이 이틀로 세어지지 않게, 처음과 마지막이 이만큼은 벌어져야 한다. */
const MIN_SPAN_MS = 24 * 3_600_000;
/** 답이 이 글자 수 안이고 도구도 쓰지 않았으면 일을 시킨 말이 아니다(「네 라고만 답해」). 도구만 보면 글을 받는 부탁까지 빠진다. */
const BARE_ANSWER = 20;
/** 대답에 쓰는 낱말을 뺀 길이. 「추가해줘」처럼 짧으면 무엇을 해 달라는 말인지 알 수 없다. */
const MIN_CHARS = 6;
/** 길면 그 일에만 맞는 설명이라 되풀이가 아니다. */
const MAX_CHARS = 200;
/** 이 안에 똑같이 또 친 것은 한 번 한 말이다. */
const SAME_ASK_MS = 10 * 60_000;
/** 스킬이 이만큼은 불려야 이 부탁에 쓰인 문서로 본다 — 다른 일로 한 번 불린 스킬을 잇지 않게. */
const MIN_CALLED = 1 / 3;

/** 이미 문서를 이름으로 부른 말. */
const SLASH_COMMAND = /^(\/[\w:-]+(\s|$)|<command-)/;
/** 소문자 뒤에 대문자가 두 번 넘게 오는 낱말 — 긴 클래스 이름 하나가 같다고 같은 부탁은 아니다. GitHub, IntelliJ 는 남는다. */
const CODE_NAME = /\b\w*[a-z][A-Z]\w*[a-z][A-Z]\w*/g;
const NOT_WORDS = /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content\b[^>]*>|<[^>]+>|https?:\S+|[/~][\w./-]{6,}|\[image[^\]]*\]/g;
/** 답할 말을 정해 준 것(「네 라고만 답해」). 시험 삼아 한 말이라 문서로 만들 일이 없다. 낱말 사이가 한 칸인 글에 쓴다. */
const ECHO = new RegExp([
  '(다른|딴) 말(은|을)? ?(하지 말고|말고|없이)',
  '(\\S+ )?\\S*라고만 (답|대답|말|응답|출력)(해|하)\\S*( (줘|주세요|봐))?',
  '(^| )(네|넵|예|응|ok|끝) ?만 (답|대답|말|응답)(해|하)\\S*( (줘|주세요|봐))?',
  '(reply|respond|answer|say)( back)?( with)? (only|just|exactly)( with)?( the word)? \\S+$',
  '(only|just) (reply|respond|answer|say)( back)?( with)?( the word)? \\S+$',
  '\\S+ ?とだけ ?(答えて|返して|言って)\\S*', '只(回答|回复|说) ?\\S{1,2}$',
].join('|'), 'g');

export interface Ask { at: number; sessionId: string; turnId: string | null; text: string; day: string; pairs: string[]; /** 글을 옮겨 적을 때 암호로 담아야 하는가. */ sealed: boolean }

export function getRepeats(db: Database): Repeat[] {
  const { asks, groups } = groupAsks(db);
  const key = getActiveKey();
  const away = putAwayKeys(db, 'repeat');
  const hidden = matchPrints(away, groups.map((g) => g.center.pairs), asks.map((a) => a.pairs), key, SIMILAR);
  return groups.filter((_, i) => !hidden.has(i))
    .map((g) => toRepeat(db, g, printOf(g.center.pairs, key)))
    .sort((a, b) => b.count - a.count || b.asks[0]!.at - a.asks[0]!.at);
}

/** 묶을 말 모두(옛것부터)와 그 묶음. bare 는 묶였지만 일을 시킨 말이 아니라 뺀 것이다. */
export function groupAsks(db: Database): { asks: Ask[]; groups: Group[]; bare: Group[] } {
  const asks = readAsks(db);
  const all = groupSimilar(asks);
  const bare = all.filter((g) => {
    const known = g.members.map((m) => isBare(db, m)).filter((v) => v !== null);
    return known.filter(Boolean).length * 2 > known.length;
  });
  return { asks, groups: all.filter((g) => !bare.includes(g)), bare };
}

/** 도구 없이 짧게 답하고 만 말인가. 답이 기록에 없으면 모르는 것이라 null 이다. */
function isBare(db: Database, { sessionId, turnId }: Ask): boolean | null {
  if (turnId === null) return null;
  if (db.query("SELECT 1 FROM requests WHERE session_id = ? AND turn_id = ? AND type = 'tool_call' LIMIT 1").get(sessionId, turnId)) return false;
  const answer = db.query('SELECT text, text_algo FROM find_texts WHERE session_id = ? AND turn_id = ? AND is_last = 1')
    .get(sessionId, turnId) as { text: string; text_algo: string | null } | null;
  const text = openText(answer?.text ?? null, answer?.text_algo ?? null, getActiveKey());
  return text === null ? null : [...text.trim()].length <= BARE_ANSWER;
}

/** 내가 친 말. Orca 가 덧붙인 알림은 뺀다. */
export const openAsk = (text: string, algo: string | null): string | null => openText(text, algo, getActiveKey())?.replace(ORCA_NUDGE_RE, ' ').trim() || null;

/** 묶을 말, 옛것부터. */
function readAsks(db: Database): Ask[] {
  const rows = db.query(`SELECT at, session_id, turn_id, text, text_algo FROM find_texts
    WHERE kind = 'mine' AND session_id NOT IN (SELECT id FROM sessions WHERE hub_role = 'worker') ORDER BY at, request_id`)
    .values() as Array<[number, string, string | null, string, string | null]>;
  const scripted = new Map<string, boolean>();
  const lastAt = new Map<string, number>();
  const asks: Ask[] = [];
  for (const [at, sessionId, turnId, raw, algo] of rows) {
    const text = openAsk(raw, algo);
    if (!text || SLASH_COMMAND.test(text) || AGAIN_ASK_OPENERS.some((o) => text.includes(o))) continue;
    const clean = text.normalize('NFC').replace(CODE_NAME, ' ').toLowerCase().replace(NOT_WORDS, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (clean.length > MAX_CHARS || clean.replace(ECHO, ' ').split(' ').filter((w) => w !== '' && !ASSENT.test(w)).join(' ').length < MIN_CHARS) continue;
    if (!scripted.has(sessionId)) scripted.set(sessionId, isScripted(db, sessionId));
    if (scripted.get(sessionId)) continue;
    const before = lastAt.get(clean);
    lastAt.set(clean, at);
    if (before !== undefined && at - before < SAME_ASK_MS) continue;
    asks.push({ at, sessionId, turnId, text, day: localDay(at), pairs: pairsOf(clean), sealed: mustSeal(algo) });
  }
  return asks;
}

const SYLLABLES = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * 겹치지 않는 조각. 한글과 한자, 가나는 두 글자로 뜻이 갈린다. 로마자는 두 글자가 어느 말에나 있어 다른 부탁까지 닮아 보이므로,
 * 낱말의 처음과 끝을 지키는 네 글자로 나눈다(짧은 낱말은 통째로).
 */
function pairsOf(clean: string): string[] {
  const [texts, size] = SYLLABLES.test(clean) ? [[clean.replaceAll(' ', '')], 2] as const : [clean.split(' ').map((w) => ` ${w} `), 4] as const;
  const set = new Set<string>();
  for (const s of texts) {
    if (size === 4 && s.length < size) set.add(s);
    for (let i = 0; i + size <= s.length; i++) set.add(s.slice(i, i + size));
  }
  return [...set];
}

/** 스크립트가 `claude -p` 로 넣은 말인가. 훅에는 표시가 없고 API 요청에만 있어, 프록시를 거치지 않은 세션은 사람의 것으로 본다. */
export function isScripted(db: Database, sessionId: string): boolean {
  const r = db.query('SELECT client_user_agent AS ua FROM proxy_requests WHERE session_id = ? ORDER BY timestamp DESC LIMIT 1')
    .get(sessionId) as { ua: string | null } | null;
  return r?.ua?.includes('sdk-cli') ?? false;
}

export interface Group { /** 비슷한 말이 가장 많은 것. */ center: Ask; members: Ask[] }

function groupSimilar(asks: Ask[]): Group[] {
  const near = neighbors(asks.map((a) => a.pairs));
  const order = asks.map((_, i) => i).sort((a, b) => near[b]!.length - near[a]!.length || b - a);
  const used = new Set<number>();
  const groups: Group[] = [];
  for (const i of order) {
    if (used.has(i)) continue;
    const free = near[i]!.filter((j) => !used.has(j));
    const members = free.map((j) => asks[j]!);
    if (members.length < MIN_ASKS || new Set(members.map((m) => m.day)).size < MIN_DAYS) continue;
    if (Math.max(...members.map((m) => m.at)) - Math.min(...members.map((m) => m.at)) < MIN_SPAN_MS) continue;
    for (const j of free) used.add(j);
    groups.push({ center: asks[i]!, members });
  }
  return groups;
}

/** 글마다 비슷한 글의 번호(자기도 든다). */
function neighbors(pairs: string[][]): number[][] {
  /** 조각 → 그 조각이 든 글의 번호. */
  const found = new Map<string, number[]>();
  pairs.forEach((set, i) => {
    for (const p of set) {
      const list = found.get(p);
      if (list) list.push(i);
      else found.set(p, [i]);
    }
  });
  // 1 을 더한다 — 기록이 적을 때는 되풀이한 말의 조각이 거의 모든 글에 있어, 그냥 두면 무게가 0 이 된다.
  const weight = (p: string): number => Math.log(1 + pairs.length / found.get(p)!.length);
  const norm = pairs.map((set) => Math.sqrt(set.reduce((sum, p) => sum + weight(p) ** 2, 0)));
  const score = new Float64Array(pairs.length);
  return pairs.map((set, i) => {
    const touched: number[] = [];
    for (const p of set) {
      const w = weight(p) ** 2;
      for (const j of found.get(p)!) {
        if (score[j] === 0) touched.push(j);
        score[j]! += w;
      }
    }
    const near = touched.filter((j) => score[j]! >= SIMILAR * norm[i]! * norm[j]!);
    for (const j of touched) score[j] = 0;
    return near;
  });
}

function toRepeat(db: Database, { members }: Group, key: string): Repeat {
  const skills = members.map((m) => skillsOf(db, m));
  const calls = new Map<string, number>();
  for (const names of skills) for (const n of names) calls.set(n, (calls.get(n) ?? 0) + 1);
  const [name, called] = [...calls].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? ['', 0];
  const doc = called > 0 && called >= members.length * MIN_CALLED ? { kind: 'skill' as const, name } : null;
  return {
    key,
    count: members.length,
    days: new Set(members.map((m) => m.day)).size,
    asks: members.map(({ at, sessionId, turnId, text }, i) => ({ at, sessionId, turnId, text, called: doc !== null && skills[i]!.includes(name) }))
      .sort((a, b) => b.at - a.at),
    doc,
    missed: doc ? members.length - called : 0,
  };
}

function skillsOf(db: Database, { sessionId, turnId }: Ask): string[] {
  if (turnId === null) return [];
  return db.query(`SELECT DISTINCT tool_detail FROM requests WHERE session_id = ? AND turn_id = ? AND tool_name = 'Skill' AND tool_detail <> ''`)
    .values(sessionId, turnId).map(([name]) => name as string);
}
