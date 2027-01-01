/**
 * 되풀이한 부탁 — 여러 날에 걸쳐 비슷하게 한 말을 묶고, 그 턴에서 불린 스킬을 붙인다. 응답의 모양은 @spyglass/types repeats.ts.
 *
 * 말은 찾을 글만 모은 표(find_texts, Migration 098)에서 읽는다. 두 글자 조각이 얼마나 겹치는지로 비슷함을 재고(드문 조각일수록 무겁게),
 * 비슷한 말이 많은 것부터 차례로 묶는다. 어느 말이 어느 묶음에 드는지는 어림이라, 사용자가 「이건 아님」으로 뺄 수 있다.
 * 모든 말을 서로 견주므로 누를 때마다 부르지 않는다 — 마지막 답을 들고 있는 조회(server runtime/answer-cache.ts)로 둔다.
 * 호출자: server routes/repeats.ts (GET /api/repeats)
 */
import type { Database } from 'bun:sqlite';
import { ORCA_NUDGE_RE, type Repeat } from '@spyglass/types';
import { getActiveKey } from '../runtime/encryption';
import { localDay, openText } from './find';
import { putAwayKeys } from './now-away';
import { matchPrints, printOf } from './repeat-print';

const SIMILAR = 0.45;
const MIN_ASKS = 3;
const MIN_DAYS = 2;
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
/** 대답에 쓰는 낱말. */
const ASSENT = new RegExp(`^(${[
  '응+|ㅇ+|어+|네+|넵|예|그래|좋아요?|오케이|ㅇㅋ|맞아|그렇게|그대로|이대로|그걸로|이걸로|그거|이거|추천(대로|안|안대로)?|둘|다|모두|전부|바로|일단|계속|이어서|진행',
  '(추천대로|그렇게|그대로|이대로|진행|계속)?(하자|해|해라|해줘|해봐|해놔|해둬|해주세요|하세요|하렴|줘)|진행시켜',
  'y|yes|yep|ok|okay|sure|go|ahead|do|it|that|this|them|both|all|please|continue|proceed|keep|going|sounds|good|great|fine|right|as|you|recommend(ed)?|suggest(ed)?|the|with|and',
  'はい|うん|それで|その(まま|通り)|お願いします|進めて(ください)?|続けて(ください)?|好的?|可以|继续|就这样|按(你的)?推荐(来|做)?|行|是的?',
].join('|')})$`);

interface Ask { at: number; sessionId: string; turnId: string | null; text: string; day: string; pairs: string[] }

export function getRepeats(db: Database): Repeat[] {
  const asks = readAsks(db);
  const key = getActiveKey();
  const away = putAwayKeys(db, 'repeat');
  const groups = groupSimilar(asks);
  const hidden = matchPrints(away, groups.map((g) => g.center.pairs), asks.map((a) => a.pairs), key, SIMILAR);
  return groups.filter((_, i) => !hidden.has(i))
    .map((g) => toRepeat(db, g, printOf(g.center.pairs, key)))
    .sort((a, b) => b.count - a.count || b.asks[0]!.at - a.asks[0]!.at);
}

/** 묶을 말, 옛것부터. */
function readAsks(db: Database): Ask[] {
  const rows = db.query(`SELECT at, session_id, turn_id, text, text_algo FROM find_texts
    WHERE kind = 'mine' AND session_id NOT IN (SELECT id FROM sessions WHERE hub_role = 'worker') ORDER BY at, request_id`)
    .values() as Array<[number, string, string | null, string, string | null]>;
  const key = getActiveKey();
  const scripted = new Map<string, boolean>();
  const lastAt = new Map<string, number>();
  const asks: Ask[] = [];
  for (const [at, sessionId, turnId, raw, algo] of rows) {
    const text = openText(raw, algo, key)?.replace(ORCA_NUDGE_RE, ' ').trim();
    if (!text || SLASH_COMMAND.test(text)) continue;
    const clean = text.normalize('NFC').replace(CODE_NAME, ' ').toLowerCase().replace(NOT_WORDS, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (clean.length > MAX_CHARS || clean.split(' ').filter((w) => !ASSENT.test(w)).join(' ').length < MIN_CHARS) continue;
    if (!scripted.has(sessionId)) scripted.set(sessionId, isScripted(db, sessionId));
    if (scripted.get(sessionId)) continue;
    const before = lastAt.get(clean);
    lastAt.set(clean, at);
    if (before !== undefined && at - before < SAME_ASK_MS) continue;
    asks.push({ at, sessionId, turnId, text, day: localDay(at), pairs: pairsOf(clean) });
  }
  return asks;
}

/** 겹치지 않는 두 글자 조각. */
function pairsOf(clean: string): string[] {
  const s = clean.replaceAll(' ', '');
  const set = new Set<string>();
  for (let i = 0; i + 2 <= s.length; i++) set.add(s.slice(i, i + 2));
  return [...set];
}

/** 스크립트가 `claude -p` 로 넣은 말인가. 훅에는 표시가 없고 API 요청에만 있어, 프록시를 거치지 않은 세션은 사람의 것으로 본다. */
export function isScripted(db: Database, sessionId: string): boolean {
  const r = db.query('SELECT client_user_agent AS ua FROM proxy_requests WHERE session_id = ? ORDER BY timestamp DESC LIMIT 1')
    .get(sessionId) as { ua: string | null } | null;
  return r?.ua?.includes('sdk-cli') ?? false;
}

interface Group { /** 비슷한 말이 가장 많은 것. */ center: Ask; members: Ask[] }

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
