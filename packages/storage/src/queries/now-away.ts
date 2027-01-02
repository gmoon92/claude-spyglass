/**
 * 치우기 — 사용자가 더 보지 않겠다고 한 줄(Migration 099 put_away). 기록은 그대로 두고 조회에서만 뺀다.
 *
 * 호출자: server routes/now-away.ts(쓰기), queries/now.ts·repeats.ts(읽기)
 */
import type { Database } from 'bun:sqlite';
import type { NowAwayKind } from '@spyglass/types';

/** trim 은 「다듬기」의 목록에서 제외한 것이다(trim-seen.ts). 「지금」의 주소로는 적지 않는다. */
type AwayKind = NowAwayKind | 'trim';

export const AWAY_KINDS: readonly NowAwayKind[] = ['permission', 'question', 'stuck', 'finished', 'todo', 'repeat', 'wall'];

/** at 은 사람이 본 줄의 때다. 그 뒤에 온 기록은 본 적이 없으니 치우지 않는다. */
export function putAway(db: Database, { kind, key, at }: { kind: AwayKind; key: string; at: number }): void {
  db.query('INSERT INTO put_away (kind, key, at) VALUES (?, ?, ?) ON CONFLICT (kind, key) DO UPDATE SET at = MAX(at, excluded.at)').run(kind, key, at);
}

/** 되돌린다. 치운 적이 없으면 false. */
export function bringBack(db: Database, kind: AwayKind, key: string): boolean {
  return db.query('DELETE FROM put_away WHERE kind = ? AND key = ?').run(kind, key).changes > 0;
}

/** 치운 뒤로 새 기록이 없는 줄인가. at 은 그 줄의 가장 새 기록의 때다. */
export function isPutAway(db: Database, kind: NowAwayKind, { key, at }: { key: string; at: number }): boolean {
  return db.query('SELECT 1 FROM put_away WHERE kind = ? AND key = ? AND at >= ?').get(kind, key, at) !== null;
}

/** 치운 줄의 열쇠 모두. */
export function putAwayKeys(db: Database, kind: AwayKind): string[] {
  return db.query('SELECT key FROM put_away WHERE kind = ?').values(kind).map(([key]) => key as string);
}
