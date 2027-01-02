/**
 * 「다듬기」의 후보로 나온 적이 있는 것(trim_seen, Migration 107)과 목록에서 제외한 것(put_away 의 kind 'trim').
 *
 * 쓰는 때는 GET /api/trim 의 셈이 끝난 뒤뿐이다. 달라진 줄만 적는다.
 * 호출자: server trim/seen.ts(무엇을 적을지 정한다), routes/trim.ts, trim/docs.ts
 */
import type { Database } from 'bun:sqlite';
import type { TrimDone } from '@spyglass/types';
import { bringBack, putAway, putAwayKeys } from './now-away';

export interface TrimSeen {
  key: string;
  kind: TrimDone['kind'];
  name: string;
  place: string | null;
  prints: string | null;
  tokens: number | null;
  start_tokens: number | null;
  seen_day: string;
  gone_at: number | null;
  moved_to: string | null;
  wanted_at: number | null;
  wanted_talks: number;
}

export const listTrimSeen = (db: Database): TrimSeen[] => db.query('SELECT * FROM trim_seen ORDER BY key').all() as TrimSeen[];

export function saveTrimSeen(db: Database, { put, drop }: { put: readonly TrimSeen[]; drop: readonly string[] }): void {
  if (put.length + drop.length === 0) return;
  const write = db.query(`INSERT OR REPLACE INTO trim_seen (key, kind, name, place, prints, tokens, start_tokens, seen_day, gone_at, moved_to, wanted_at, wanted_talks)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const remove = db.query('DELETE FROM trim_seen WHERE key = ?');
  db.transaction(() => {
    for (const r of put) write.run(r.key, r.kind, r.name, r.place, r.prints, r.tokens, r.start_tokens, r.seen_day, r.gone_at, r.moved_to, r.wanted_at, r.wanted_talks);
    for (const key of drop) remove.run(key);
  })();
}

export const listTrimExcluded = (db: Database): Set<string> => new Set(putAwayKeys(db, 'trim'));

export function setTrimExcluded(db: Database, key: string, on: boolean, now: number): void {
  if (on) putAway(db, { kind: 'trim', key, at: now });
  else bringBack(db, 'trim', key);
}
