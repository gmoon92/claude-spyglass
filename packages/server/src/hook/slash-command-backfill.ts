/**
 * hook 모듈 — 4.17 이전 프롬프트 행의 직접 호출(slash_command) 채우기 (DF4, ADR-008 결정 4)
 *
 * 왜 있나:
 *   예전 규칙은 훅에 오지 않는 `<command-name>` 태그만 찾아 slash_command 가 0건이었다. 지난 프롬프트의 원문은
 *   requests.preview(앞 2,000자 — 첫 줄이면 충분)에 있지만 평문·zstd·AES 중 하나라 SQL 로는 못 푼다 → TS 로 풀어
 *   새 규칙(slash-command.ts resolveSlashCommand — 카탈로그에 있는 이름만)으로 한 번 채운다.
 *   v2 는 폴더 이름으로 부른 것까지 채운다.
 *
 * 채울 때 함께 맞추는 것(새 행과 같은 모양이 되게):
 *   - 가상 tool_use_id 'slash:<turn_id>' (037, persist.ts 와 같다 — 비어 있을 때만)
 *   - 같은 턴의 루트 호출(부모 없음)을 그 가상 ID 아래로(037 의 2번 규칙을 그 턴에만)
 *   - 일별 메타 사용 집계는 073 트리거(AFTER UPDATE OF slash_command)가 올린다 — 여기서 따로 쓰지 않는다
 *
 * 멱등:
 *   - slash_command 가 이미 있는 행은 고르지 않는다(트리거도 NULL → 값일 때만 올린다).
 *   - 진행 위치(timestamp|id)와 끝 표시를 metadata 에 남겨, 다시 시작해도 이어 하고 끝난 뒤에는 훑지 않는다.
 *     끝난 뒤 카탈로그에 새로 생긴 문서의 지난 호출은 채우지 않는다(한 번만 — 그 뒤 호출은 핸들러가 남긴다).
 *
 * 호출 흐름: runtime/lifecycle.ts startSlashCommandBackfill → (setTimeout 배치 반복) backfillSlashCommands
 * 의존성: @spyglass/storage decodeText·getMetadata·setMetadata, ./slash-command
 */

import { SQLiteError, type Database } from 'bun:sqlite';
import { decodeText, getMetadata, getRetentionCutoffTs, logVerbose, setMetadata } from '@spyglass/storage';
import { resolveSlashCommand } from './slash-command';

/** metadata 키 — 진행 위치와 끝 표시. 규칙이 바뀌어 다시 채워야 하면 접미사를 올린다. */
export const SLASH_BACKFILL_CURSOR_KEY = 'backfill.slash_command.v2.cursor';
export const SLASH_BACKFILL_DONE_KEY = 'backfill.slash_command.v2.done';
/** 글을 읽지 못해 이름을 가리지 못한 요청 가운데 마지막 것의 시각. */
const SLASH_BACKFILL_UNREAD_KEY = 'backfill.slash_command.v2.unread_at';

export interface SlashBackfillOptions {
  /** preview 암호화 키(getActiveKey). null 이면 암호문 행은 건너뛴다(채우지 않음). */
  key: Buffer | null;
  batchSize?: number;
  maxBatches?: number;
}

export interface SlashBackfillResult {
  scanned: number;
  updated: number;
  done: boolean;
  /** 이미 끝나 있어 훑지 않았다. */
  skipped: boolean;
}

/** 시각의 차례로 이어 읽게 행 값으로 견준다. OR 로 나누면 부를 때마다 남은 것을 모두 읽어 정렬한다. */
const SQL_NEXT = `
  SELECT id, timestamp, turn_id, preview, preview_algo FROM requests
  WHERE type = 'prompt' AND slash_command IS NULL AND (timestamp, id) > (?, ?)
  ORDER BY timestamp, id
  LIMIT ?
`;
const SQL_SET_SLASH = `UPDATE requests SET slash_command = ? WHERE id = ? AND slash_command IS NULL`;
const SQL_SET_VIRTUAL_ID = `UPDATE requests SET tool_use_id = 'slash:' || turn_id WHERE id = ? AND tool_use_id IS NULL AND turn_id IS NOT NULL`;
const SQL_LINK_CHILDREN = `
  UPDATE requests SET parent_tool_use_id = 'slash:' || turn_id
  WHERE turn_id = ? AND parent_tool_use_id IS NULL
    AND tool_use_id IS NOT NULL AND tool_use_id NOT LIKE 'slash:%'
`;

/**
 * 이미 저장된 프롬프트 행을 직접 부름으로 표시한다 — slash_command(비어 있을 때만) + 가상 tool_use_id(037) + 그 턴 루트 호출 연결.
 * 새 행은 persist.ts 가 저장할 때 같은 일을 한다. 호출: 이 파일의 채우기, prompt-expansion.ts(확장이 프롬프트 뒤에 올 때).
 * @returns slash_command 를 새로 달았나
 */
export function markSlashCommand(db: Database, row: { id: string; turn_id: string | null }, name: string): boolean {
  if (db.query(SQL_SET_SLASH).run(name, row.id).changes === 0) return false;
  db.query(SQL_SET_VIRTUAL_ID).run(row.id);
  if (row.turn_id) db.query(SQL_LINK_CHILDREN).run(row.turn_id);
  return true;
}

export function backfillSlashCommands(db: Database, opts: SlashBackfillOptions): SlashBackfillResult {
  const result: SlashBackfillResult = { scanned: 0, updated: 0, done: false, skipped: false };
  if (getMetadata(db, SLASH_BACKFILL_DONE_KEY)) { result.done = true; result.skipped = true; return result; }
  const batchSize = opts.batchSize ?? 500;
  const maxBatches = opts.maxBatches ?? Number.POSITIVE_INFINITY;
  let [ts, id] = parseCursor(getMetadata(db, SLASH_BACKFILL_CURSOR_KEY));
  const next = db.query(SQL_NEXT);

  for (let batch = 0; batch < maxBatches; batch++) {
    const rows = next.all(ts, id, batchSize) as Array<{ id: string; timestamp: number; turn_id: string | null; preview: string | null; preview_algo: string | null }>;
    if (rows.length === 0) {
      setMetadata(db, SLASH_BACKFILL_DONE_KEY, String(Date.now()));
      result.done = true;
      return result;
    }
    // 읽고 나서 쓰므로 쓰기 잠금부터 잡는다. 사이에 Worker 가 저장하면 기다리지 않고 바로 진다.
    db.transaction(() => {
      let unreadAt: number | null = null;
      for (const r of rows) {
        result.scanned++;
        const text = decodeOrNull(r.preview, r.preview_algo, opts.key);
        if (text === null) unreadAt = r.timestamp;
        const name = resolveSlashCommand(db, text);
        if (name) {
          markSlashCommand(db, r, name);
          result.updated++;
        }
      }
      const last = rows[rows.length - 1];
      [ts, id] = [last.timestamp, last.id];
      if (unreadAt !== null) setMetadata(db, SLASH_BACKFILL_UNREAD_KEY, String(unreadAt));
      setMetadata(db, SLASH_BACKFILL_CURSOR_KEY, `${ts}|${id}`);
    }).immediate();
  }
  return result;
}

/** 이 시각부터는 폴더 이름으로 부른 것도 빠짐없이 적혀 있다. 그 앞은 원본이 없거나 읽지 못해 모른다. 채우기가 끝나기 전이면 Infinity. */
export function slashNamesKnownFrom(db: Database): number {
  const done = getMetadata(db, SLASH_BACKFILL_DONE_KEY);
  if (!done) return Infinity;
  const unread = getMetadata(db, SLASH_BACKFILL_UNREAD_KEY);
  return Math.max(getRetentionCutoffTs(Number(done)), unread ? Number(unread) + 1 : 0);
}

function parseCursor(v: string | null): [number, string] {
  if (!v) return [-1, ''];
  const i = v.indexOf('|');
  return [Number(v.slice(0, i)), v.slice(i + 1)];
}

function decodeOrNull(value: string | null, algo: string | null, key: Buffer | null): string | null {
  if (value == null) return null;
  try {
    return decodeText(value, algo, key);
  } catch {
    return null;
  }
}

/** 메인 스레드에서 돌아 한 번이 길면 그만큼 훅이 기다린다. 조금씩 자주 돈다. */
const TICK_MS = 50;
const ROWS_PER_TICK = 100;
/** 잠금을 기다리다 지면 메인이 이미 5초(busy_timeout)를 섰다. 곧바로 다시 하면 그동안 훅이 막힌다. */
const RETRY_MS = 30_000;

/** 서버 시작 뒤 배경으로 채운다 — 시작을 막지 않는다. isCurrent 가 false 면 멈춘다(다음 시작 때 이어 한다). */
export function startSlashCommandBackfill(db: Database, key: Buffer | null, isCurrent: () => boolean): void {
  let total = 0;
  const tick = (): void => {
    if (!isCurrent()) return;
    try {
      const r = backfillSlashCommands(db, { key, batchSize: ROWS_PER_TICK, maxBatches: 1 });
      total += r.updated;
      if (!r.done) { setTimeout(tick, TICK_MS).unref?.(); return; }
      if (!r.skipped) logVerbose(`[Server] slash command backfilled: ${total} row(s)`);
    } catch (err) {
      if (err instanceof SQLiteError && err.code?.startsWith('SQLITE_BUSY')) { setTimeout(tick, RETRY_MS).unref?.(); return; }
      console.warn('[Server] slash command backfill stopped:', err);
    }
  };
  setTimeout(tick, TICK_MS).unref?.();
}
