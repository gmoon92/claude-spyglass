/**
 * system-reminder — proxy 요청의 <system-reminder> 원문을 CAS(artifacts)로 저장·복원 (Migration 075).
 *
 * 왜: 요청마다 같은 CLAUDE.md·메모리·규칙 주입문(평균 27KB)을 평문으로 다시 저장해 160MB 가 쌓였다(96% 중복).
 *   artifacts(내용 주소 + zstd + ref_count)에 넣으면 같은 reminder 는 한 번만 저장되고, 정리는 기존
 *   CAS GC(retention 의 ref_count 차감)를 그대로 탄다 — 대용량 본문은 단일 게이트(ArtifactStore)만 통과.
 *
 * 외부 노출:
 *  - storeSystemReminder(db, text, nowMs) → { ref, bytes }      쓰기(createProxyRequest 가 호출)
 *  - resolveSystemReminders(db, rows)                            읽기 — row.system_reminder 를 원문으로 채움
 *  - migrateSystemRemindersToCas(db)                             기존 평문 행 1회 이관(서버 기동 시)
 *
 * 캐시: 같은 DB 안에서 artifact id 는 재사용되지 않으므로(AUTOINCREMENT) id → 원문 캐시가 안전하다.
 *   DB 연결마다 따로 둔다(다른 DB 는 id 가 겹친다). reminder 종류는 수십~수백 개라 작은 Map 으로 충분하다.
 */

import type { Database } from 'bun:sqlite';
import { SqliteArtifactStore } from '../artifacts';
import { getActiveKey } from '../runtime/encryption';
import { getMetadata, setMetadata } from './metadata';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const CACHE_MAX = 256;
const caches = new WeakMap<Database, Map<number, string>>();

function cacheOf(db: Database): Map<number, string> {
  let c = caches.get(db);
  if (!c) { c = new Map(); caches.set(db, c); }
  return c;
}

function cachePut(cache: Map<number, string>, id: number, text: string): void {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as number);
  cache.set(id, text);
}

/** reminder 원문을 CAS 에 저장(같은 내용이면 참조 +1)하고 참조 id·평문 바이트 수를 돌려준다. */
export function storeSystemReminder(db: Database, text: string, nowMs: number): { ref: number; bytes: number } {
  const bytes = encoder.encode(text);
  const ref = new SqliteArtifactStore(db, nowMs).store(bytes);
  return { ref: ref.id, bytes: bytes.byteLength };
}

/** id 목록 → 원문 Map. 없는 id 는 빠진다(GC 로 지워진 경우 — 호출자는 null 로 다룬다). */
export function loadSystemReminderTexts(db: Database, refs: Iterable<number>): Map<number, string> {
  const cache = cacheOf(db);
  const out = new Map<number, string>();
  const missing: number[] = [];
  for (const id of new Set(refs)) {
    const hit = cache.get(id);
    if (hit !== undefined) out.set(id, hit); else missing.push(id);
  }
  if (missing.length > 0) {
    const store = new SqliteArtifactStore(db, 0, { key: getActiveKey() });
    for (const id of missing) {
      try {
        const text = decoder.decode(store.loadByIds([id])[0]);
        cachePut(cache, id, text);
        out.set(id, text);
      } catch {
        // 지워졌거나 복호 불가 — 원문 없음으로 둔다.
      }
    }
  }
  return out;
}

type ReminderRow = { system_reminder?: string | null; system_reminder_ref?: number | null };

/**
 * 행들의 system_reminder 를 원문으로 채운다(제자리 수정). ref 가 없고 원문 컬럼이 남아 있으면(이관 전 행)
 * 그대로 둔다. API 응답 모양(system_reminder: string | null)은 바뀌지 않는다.
 */
export function resolveSystemReminders<T extends ReminderRow>(db: Database, rows: T[]): T[] {
  const refs = rows.map((r) => r.system_reminder_ref).filter((v): v is number => typeof v === 'number');
  if (refs.length === 0) return rows;
  const texts = loadSystemReminderTexts(db, refs);
  for (const r of rows) {
    if (typeof r.system_reminder_ref === 'number') r.system_reminder = texts.get(r.system_reminder_ref) ?? null;
  }
  return rows;
}

const MIGRATION_KEY = 'system_reminder_cas_migrated_v1';

/**
 * 기존 평문 system_reminder 행을 CAS 로 옮기고 원문 컬럼을 비운다. metadata 키로 1회만 돈다.
 * 배치 트랜잭션이라 중간에 멈춰도 다음 기동 때 남은 행부터 이어간다(키는 끝까지 간 뒤에만 기록).
 *
 * @returns 옮긴 행 수. 이미 끝났으면 null.
 */
export function migrateSystemRemindersToCas(db: Database, batchSize = 200): number | null {
  if (getMetadata(db, MIGRATION_KEY)) return null;
  const pick = db.query(
    'SELECT id, timestamp, system_reminder FROM proxy_requests WHERE system_reminder IS NOT NULL LIMIT ?',
  );
  const update = db.query(
    'UPDATE proxy_requests SET system_reminder_ref = ?, system_reminder_bytes = ?, system_reminder = NULL WHERE id = ?',
  );
  let moved = 0;
  for (;;) {
    const rows = pick.all(batchSize) as Array<{ id: string; timestamp: number; system_reminder: string }>;
    if (rows.length === 0) break;
    db.transaction(() => {
      for (const r of rows) {
        const { ref, bytes } = storeSystemReminder(db, r.system_reminder, r.timestamp);
        update.run(ref, bytes, r.id);
        moved++;
      }
    })();
  }
  setMetadata(db, MIGRATION_KEY, String(Date.now()));
  return moved;
}
