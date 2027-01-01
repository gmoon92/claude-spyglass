/**
 * domain/turn-versions.ts — 화면이 이미 받은 턴을 빼고 바뀐 턴만 고른다
 *
 * 왜: 세션 상세는 새 기록이 올 때마다 턴 전체(큰 세션 23MB)를 다시 받아 푸느라 멈췄다.
 * 방법: 다 만든 답을 턴마다 지문으로 바꿔 지난 답과 견준다. 턴은 나중에도 바뀐다 — 도구 결과와 빈 토큰이 채워지고, 하루 정리로 번호가
 *   밀리고, 다른 세션 때문에 컨텍스트 한도가 오른다. 원인을 하나씩 좇지 않고 결과를 견주므로 빠지는 것이 없다.
 * 판 번호(version)는 「표 id.몇 번째」다. 모르는 표(서버 재시작, 오래 안 봐 버린 것)면 전체를 준다.
 *
 * 표는 부르는 스레드의 메모리에 있다. 세션 전체를 처음 주는 Worker 와 그 뒤 바뀐 턴을 고르는 Worker 가 달라, 처음 준 표는
 *   takeTurnTable → putTurnTable 로 옮긴다(runtime/read-runner.ts).
 * 호출 흐름: routes/sessions.ts → changedTurns
 */
import type { Database } from 'bun:sqlite';

/** 들고 있는 턴의 상한(모든 표의 합). 가장 큰 세션이 4천 턴이고, 화면은 세션 8개를 기억한다. */
export const TURNS_KEPT_MAX = 50_000;

interface Sent {
  id: string;
  rev: number;
  /** 턴 → 지문과, 그 지문이 된 번호 */
  turns: Map<string, { print: number | bigint; rev: number }>;
  /** 없어진 턴 → 없어진 번호 */
  removed: Map<string, number>;
}

export interface ChangedTurns {
  version: string;
  /** false 면 json 이 턴 전체다. */
  partial: boolean;
  /** 턴마다의 JSON. 순서는 받은 그대로다. */
  json: string[];
  removed: string[];
}

const tables = new WeakMap<Database, Map<string, Sent>>();

/**
 * @param key   같은 조회인지 가르는 열쇠(세션과 나머지 파라미터)
 * @param asked 화면이 가진 판 번호. 처음이면 빈 글자
 */
export function changedTurns(db: Database, key: string, turns: ReadonlyArray<{ turn_id: string }>, asked: string): ChangedTurns {
  const kept = tables.get(db) ?? new Map<string, Sent>();
  tables.set(db, kept);
  const sent = kept.get(key) ?? { id: crypto.randomUUID().slice(0, 8), rev: 0, turns: new Map(), removed: new Map() };
  kept.delete(key); // 다시 넣어 가장 최근으로 옮긴다
  kept.set(key, sent);

  const next = sent.rev + 1;
  const all = turns.map((t) => JSON.stringify(t));
  const now = new Set<string>();
  let changed = sent.rev === 0;
  turns.forEach(({ turn_id }, i) => {
    now.add(turn_id);
    const print = Bun.hash(all[i]!);
    if (sent.turns.get(turn_id)?.print === print) return;
    sent.turns.set(turn_id, { print, rev: next });
    sent.removed.delete(turn_id);
    changed = true;
  });
  for (const id of sent.turns.keys()) {
    if (now.has(id)) continue;
    sent.turns.delete(id);
    sent.removed.set(id, next);
    changed = true;
  }
  if (changed) sent.rev = next;
  dropOldest(kept);

  const version = `${sent.id}.${sent.rev}`;
  const [id, rev] = asked.split('.');
  const since = id === sent.id && /^\d+$/.test(rev ?? '') ? Number(rev) : NaN;
  if (!(since <= sent.rev)) return { version, partial: false, json: all, removed: [] };
  return {
    version,
    partial: true,
    json: all.filter((_, i) => sent.turns.get(turns[i]!.turn_id)!.rev > since),
    removed: [...sent.removed].filter(([, at]) => at > since).map(([turnId]) => turnId),
  };
}

/** 다른 Worker 로 옮길 표 하나. */
export interface TurnTable { key: string; sent: Sent }

/** 방금 답한 조회의 표를 꺼낸다 — 여기에는 남기지 않는다. 같은 표를 두 곳에서 고치면 번호가 어긋난다. */
export function takeTurnTable(db: Database): TurnTable | undefined {
  const kept = tables.get(db);
  const last = kept && [...kept].at(-1);
  if (!last) return undefined;
  kept.delete(last[0]);
  return { key: last[0], sent: last[1] };
}

export function putTurnTable(db: Database, { key, sent }: TurnTable): void {
  const kept = tables.get(db) ?? new Map<string, Sent>();
  tables.set(db, kept);
  kept.delete(key);
  kept.set(key, sent);
  dropOldest(kept);
}

function dropOldest(kept: Map<string, Sent>): void {
  let total = 0;
  for (const s of kept.values()) total += s.turns.size + s.removed.size;
  for (const [key, s] of kept) {
    if (total <= TURNS_KEPT_MAX || kept.size === 1) return;
    kept.delete(key);
    total -= s.turns.size + s.removed.size;
  }
}
