/**
 * 내가 또 한 말을 「또」의 표(Migration 101)에 센다 — 되풀이한 부탁의 묶음(queries/repeats.ts)을 묶음 × 날 × 대화로.
 *
 * 모든 말을 서로 견주는 식이라 새 말 하나로 묶음이 바뀐다. 들어올 때마다 세지 않고 한 시간에 한 번까지 통째로 다시 묶은 뒤,
 * 지문(repeat-print.ts)으로 저장된 묶음과 잇는다. 가운데 말이 바뀌거나 옛 말이 지워져도 같은 줄로 남는다.
 * 호출 흐름: server runtime/usage-sync.ts(쓰기 Worker) → countSaid
 */
import type { Database } from 'bun:sqlite';
import { encodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { foundSpan, localDay } from '../find';
import { getMetadata, setMetadata } from '../metadata';
import { bestOf, printOf, scorePrints } from '../repeat-print';
import { groupAsks, SIMILAR, type Ask } from '../repeats';
import { putTimes } from './walls';

/** 마지막으로 묶은 때와 그때의 말. */
export const AGAIN_SAID_KEY = 'again_said';
const EVERY_MS = 3_600_000;

/** 이때까지는 볼 것이 없다. */
const restUntil = new WeakMap<Database, number>();

/** 새로 한 말이 있으면 다시 묶는다. 할 일이 남지 않았으면 true. 찾을 글을 다 담기 전에는 true 를 주고 기다린다. */
export function countSaid(db: Database, now = Date.now()): boolean {
  if (now < (restUntil.get(db) ?? 0)) return true;
  if (foundSpan(db).filling) return true;
  const [last, seen] = (getMetadata(db, AGAIN_SAID_KEY) ?? '0 ').split(' ');
  const next = Number(last) + EVERY_MS;
  // 시계를 뒤로 돌렸으면 기다리지 않는다.
  if (now < next && Number(last) <= now) {
    restUntil.set(db, next);
    return true;
  }
  const state = stateOf(db);
  if (state !== seen) regroup(db, `${now} ${state}`);
  restUntil.set(db, now + EVERY_MS);
  return true;
}

/** 말과 뺀 것이 그대로면 묶음도 그대로다. */
function stateOf(db: Database): string {
  const mine = db.query("SELECT COUNT(*), COALESCE(MAX(at), 0), COALESCE(MIN(at), 0) FROM find_texts WHERE kind = 'mine'").values()[0]!;
  const away = db.query("SELECT COUNT(*), COALESCE(MAX(at), 0) FROM put_away WHERE kind = 'repeat'").values()[0]!;
  return [...mine, ...away].join('.');
}

interface Saved { id: number; key: string }

function regroup(db: Database, state: string): void {
  const secret = getActiveKey();
  const { asks, groups, bare } = groupAsks(db);
  const saved = db.query("SELECT id, key FROM again_groups WHERE kind = 'said' ORDER BY first_at, id").all() as Saved[];
  const texts = asks.map((a) => a.pairs);

  // 묶음마다 저장된 것을 하나 잇는다 — 둘이 걸리면 먼저 생긴 것.
  const heir = new Map<number, Saved>();
  scorePrints(saved.map((s) => s.key), groups.map((g) => g.center.pairs), texts, secret).forEach((scores, i) => {
    const g = bestOf(scores, SIMILAR);
    if (g >= 0 && !heir.has(g)) heir.set(g, saved[i]!);
  });
  const counted: Array<{ key: string; asks: Ask[]; center: Ask | null }> =
    groups.map((g, i) => ({ key: heir.get(i)?.key ?? printOf(g.center.pairs, secret), asks: g.members, center: g.center }));

  // 옛 말이 지워져 지금은 셋이 안 되는 묶음 — 어디에도 안 든 말 가운데 비슷한 것을 붙인다. 고친 뒤 한 번 더 한 말을 놓치지 않게.
  const taken = new Set([...groups, ...bare].flatMap((g) => g.members));
  const loose = asks.filter((a) => !taken.has(a));
  const resting = saved.filter((s) => ![...heir.values()].includes(s));
  const scores = scorePrints(resting.map((s) => s.key), loose.map((a) => a.pairs), texts, secret);
  const joined = resting.map((): Ask[] => []);
  loose.forEach((ask, i) => {
    const r = bestOf(scores.map((s) => s[i]!), SIMILAR);
    if (r >= 0) joined[r]!.push(ask);
  });
  resting.forEach(({ key }, i) => { if (joined[i]!.length > 0) counted.push({ key, asks: joined[i]!, center: null }); });

  const away = db.query("SELECT key, at FROM put_away WHERE kind = 'repeat'").all() as Array<{ key: string; at: number }>;
  const known = new Set([...saved, ...counted].map((g) => g.key));
  const strayed = away.filter((a) => !known.has(a.key));
  const belongs = scorePrints(strayed.map((a) => a.key), groups.map((g) => g.center.pairs), texts, secret).map((s) => bestOf(s, SIMILAR));

  const from = foundSpan(db).from;
  db.transaction(() => {
    // 기록이 있는 첫날은 반쯤 지워졌을 수 있다. 그날과 그 앞은 적어 둔 수를 지킨다.
    const firstDay = from === null ? null : localDay(from);
    db.query(`DELETE FROM again_days WHERE group_id IN (SELECT id FROM again_groups WHERE kind = 'said') AND (?1 IS NULL OR day > ?1)`).run(firstDay);
    for (const g of counted) put(db, g);
    // 조회는 열쇠가 같은지만 본다 — 다른 가운데 말로 뺀 것을 이 묶음의 열쇠로 바꿔 적는다.
    strayed.forEach((a, i) => {
      if (belongs[i]! < 0) return;
      db.query("DELETE FROM put_away WHERE kind = 'repeat' AND key = ?").run(a.key);
      db.query("INSERT INTO put_away (kind, key, at) VALUES ('repeat', ?, ?) ON CONFLICT (kind, key) DO UPDATE SET at = MAX(at, excluded.at)").run(counted[belongs[i]!]!.key, a.at);
    });
    setMetadata(db, AGAIN_SAID_KEY, state);
  }).immediate();
}

/** center 가 없으면 이름은 그대로 두고, 지워졌을 때만 새 말로 채운다. */
function put(db: Database, { key, asks, center }: { key: string; asks: Ask[]; center: Ask | null }): void {
  const newest = asks.reduce((a, b) => (b.at > a.at ? b : a));
  const name = center ?? newest;
  const text = encodeText(name.text, name.sealed ? getActiveKey() : null);
  const { id } = db.query(`INSERT INTO again_groups (kind, key, text, text_algo, first_at, last_at) VALUES ('said', ?1, ?2, ?3, ?4, ?5)
    ON CONFLICT (kind, key) DO UPDATE SET first_at = MIN(first_at, ?4), last_at = MAX(last_at, ?5),
      text = CASE WHEN ?6 OR text IS NULL THEN ?2 ELSE text END, text_algo = CASE WHEN ?6 OR text IS NULL THEN ?3 ELSE text_algo END
    RETURNING id`).get(key, text.value, text.algo ?? null, Math.min(...asks.map((a) => a.at)), newest.at, center !== null) as { id: number };
  const places = Map.groupBy(asks.toSorted((a, b) => a.at - b.at), (a) => `${a.day}\n${a.sessionId}`);
  for (const [where, those] of places) {
    const [day, sessionId] = where.split('\n') as [string, string];
    putTimes(db, id, day, sessionId, those.map((a) => a.at));
  }
}
