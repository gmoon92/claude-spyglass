/**
 * types/changed-turns.ts — 가진 턴에 바뀐 턴만 갈아 끼운다 (순수)
 *
 * 계약: GET /api/sessions/:id/turns?since_version= 의 답(data = 바뀐 턴, meta.removed = 없어진 턴)을 합치면 전체를 다시 받은 것과 글자까지 같다.
 *   server 테스트 turns-since-version 이 고정한다. 바뀌지 않은 턴은 앞 객체 그대로이고, 바뀐 것이 없으면 배열도 그대로다.
 */
export function mergeChangedTurns<T extends { turn_id: string; turn_index: number }>(held: T[], changed: readonly T[], removed: readonly string[] = []): T[] {
  const gone = new Set([...removed, ...changed.map((t) => t.turn_id)]);
  if (gone.size === 0) return held;
  return [...held.filter((t) => !gone.has(t.turn_id)), ...changed].sort((a, b) => b.turn_index - a.turn_index);
}
