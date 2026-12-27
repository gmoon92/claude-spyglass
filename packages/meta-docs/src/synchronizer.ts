/**
 * meta-docs 모듈 — 카탈로그 동기화 (scanner + resolver + storage 결합)
 *
 * 책임:
 *  - 주어진 cwd의 project chain + 글로벌(`~/.claude`)을 스캔하여 meta_documents 테이블에 upsert.
 *  - 스캔에 등장하지 않은 기존 행을 deleted_at으로 soft delete (해당 source/source_root 한정).
 *  - cwd별 호출 매핑(meta_doc_resolutions)을 chain 우선순위에 맞춰 다시 계산해 일괄 교체.
 *  - 문서 내용 해시를 이력(meta_document_versions, Migration 079)에 남긴다 — 같은 내용이면 last_seen_at 만.
 *
 * 호출 트리거:
 *  - SessionStart hook (events.ts)        → syncCwdInBackground(cwd) — 응답을 먼저 돌려주고 뒤에서 나눠 돈다
 *  - 데몬 부팅 (runtime/lifecycle.ts)      → bootstrapSync(), 알려진 cwd 가 많으면 syncCwdsInBackground()
 *  - lazy resolve (aggregator/routes)     → syncCwd(cwd) — 호출 등장한 이름이 카탈로그에 없을 때
 *  - 수동 refresh API                      → refreshCwd / refreshGlobal / refreshAllKnownCwds — 끝날 때까지 기다리되 이벤트 루프를 막지 않는다
 *
 * 동시 호출 방지:
 *  - 단일 사용자 로컬 데몬 가정. cwd별 in-memory mutex로 충분.
 *  - 같은 cwd에 대해 5초 이내 중복 호출은 즉시 skip (SessionStart 폭주 보호).
 *  - 뒤에서 도는 동기화는 온 차례대로 한 번에 하나만 돈다(enqueue). 도는 사이 동기 호출(finishPendingSync)이 같은 루트를
 *    먼저 저장하면 늦은 쪽의 스캔은 낡은 것이라 버린다(syncInBackground).
 *
 * 외부 노출:
 *  - syncCwd(db, cwd): SyncResult
 *  - syncCwdInBackground(db, cwd) · syncCwdsInBackground(db, cwds): Promise<void>
 *  - stopBackgroundSync(): 뒤에서 도는 동기화를 그친다 — DB 를 닫기 전에 부른다
 *  - finishPendingSync(db, cwd): 뒤에서 도는 중이면 지금 끝낸다 — 카탈로그에 이름이 있는지로 값을 확정하기 전에 부른다
 *  - isSyncPending(cwd): 뒤에서 돌거나 차례를 기다리는 중인가
 *  - syncGlobalOnce(db): SyncResult
 *  - refreshCwd(db, cwd) · refreshGlobal(db) · refreshAllKnownCwds(db): 위 동기화를 뒤에서 나눠 돌고 결과를 준다
 *  - bootstrapSync(db, options?): 데몬 부팅 시 호출 — 글로벌 1회 + 최근 활성 cwd들 best-effort
 *
 * 의존성: storage 카탈로그 함수, scanner, resolver.
 */

import type { Database } from 'bun:sqlite';
import {
  upsertMetaDocument,
  markMissingAsDeleted,
  softDeleteBySourceRoot,
  replaceResolutionsForCwd,
  recordMetaDocumentVersion,
  type MetaDocSource,
  type MetaDocType,
  type UpsertMetaDocParams,
  logVerbose,
} from '@spyglass/storage';
import {
  isGone, nextTurn, scanGlobalUserDir, scanGlobalUserDirInBackground, scanProjectRoot, scanProjectRootInBackground, SLICE_MS, type MetaDocCandidate,
} from './scanner';
import { normalizeCwd, resolveProjectChain, type ProjectChain } from './resolver';
import { discoverKnownCwds } from './known-cwds';

export interface SyncResult {
  scanned: number;
  upserted: number;
  softDeleted: number;
  resolutions: number;
  durationMs: number;
}

/** refreshAllKnownCwds 응답 — 각 cwd별 결과 누적 + 에러 격리. */
export interface SyncAllKnownCwdsResult {
  scanned: number;                                                  // 발견된 cwd 개수
  cwds: Array<{ cwd: string; result?: SyncResult; error?: string }>; // cwd별 결과 (실패도 포함)
  durationMs: number;
}

/** unread: 이번 스캔이 읽지 못한 경로 — 그 아래 직전 문서는 지우지 않는다(keepUnread). */
type RootCandidates = Array<{ root: string; rows: MetaDocCandidate[]; unread: string[] }>;
type DocRef = Pick<MetaDocCandidate, 'type' | 'name' | 'source' | 'source_root'>;

/** SessionStart 폭주 방지용 throttle (cwd 단위). */
const RECENT_SYNC_TTL_MS = 5_000;
const recentSyncByCwd = new Map<string, number>();

/** 글로벌 동기화 throttle — 같은 데몬 안에서 너무 자주 돌지 않도록 보호. */
const GLOBAL_SYNC_TTL_MS = 60_000;
let lastGlobalSyncAt = 0;

/**
 * 스캔 시각(seen_at) 발급 — 프로세스 안에서 호출마다 엄격히 증가한다.
 *
 * soft-delete 는 `last_seen_at < seenAt` 로 "이번 스캔에 없던 행" 을 고른다. 같은 밀리초에
 * 동기화가 두 번 돌면(강제 재동기화 연속 호출 등) seenAt 이 같아져, 사라진 문서가 삭제되지
 * 않고 active 로 남는다. 직전 값보다 최소 1ms 크게 발급해 비교가 항상 성립하게 한다.
 */
let lastSeenAt = 0;
function nextSeenAt(now: number): number {
  lastSeenAt = Math.max(now, lastSeenAt + 1);
  return lastSeenAt;
}

/** 루트·cwd 별로 마지막에 저장을 끝낸 동기화의 seenAt — 뒤에서 도는 동기화가 자기 스캔이 낡았는지 본다. */
const committedByRoot = new Map<string, number>();
const committedByCwd = new Map<string, number>();

/**
 * 특정 cwd 기준으로 동기화.
 *  1) project chain 모든 root 스캔 (root 마다 바로 아래 폴더의 `.claude` 포함)
 *  2) 발견된 모든 candidate를 upsert
 *  3) 해당 source(=projectSettings) + 각 source_root 단위로 soft delete (이번 스캔에 없는 행)
 *  4) chain 우선순위에 따라 resolutions 재계산 (deepest project > user > built-in)
 *
 * 글로벌(`~/.claude`)은 별도 트리거를 통해 갱신한다 — 이 함수는 user 카탈로그를 건드리지 않고
 * "현재 카탈로그 그대로" resolution 후보로 끌어와 매핑만 만든다.
 */
export function syncCwd(db: Database, cwd: string, options: { force?: boolean } = {}): SyncResult {
  const t0 = Date.now();
  const normalized = normalizeCwd(cwd);

  // force=true 면 throttle 우회 (부팅·finishPendingSync).
  if (!options.force) {
    const last = recentSyncByCwd.get(normalized) ?? 0;
    if (t0 - last < RECENT_SYNC_TTL_MS) {
      return { scanned: 0, upserted: 0, softDeleted: 0, resolutions: 0, durationMs: 0 };
    }
  }
  recentSyncByCwd.set(normalized, t0);

  const chain = resolveProjectChain(normalized);
  const seenAt = nextSeenAt(t0);

  // 1) chain 스캔 — root별로 따로 모아 둠 (resolution 우선순위 계산을 위해)
  const candidatesByRoot: RootCandidates = chain.source_roots.map((root) => {
    const unread: string[] = [];
    return { root, rows: withoutStandIns(db, root, scanProjectRoot(root, unread), unread), unread };
  });
  const docs = candidatesByRoot.flatMap((g) => g.rows);

  // 2) upsert → 3)·4)
  const finished = db.transaction(() => {
    for (const c of docs) upsertOne(db, c, seenAt);
    return finishSync(db, normalized, candidatesByRoot, chain, seenAt);
  })();

  return { scanned: docs.length, upserted: docs.length, ...finished, durationMs: Date.now() - t0 };
}

/** 저장의 마지막 — 이번 스캔에 없는 문서를 지우고 cwd 의 매핑을 바꾼다. 문서 upsert 를 모두 끝낸 뒤 한 트랜잭션에서 부른다. */
function finishSync(
  db: Database,
  cwd: string,
  candidatesByRoot: RootCandidates,
  chain: ProjectChain,
  seenAt: number,
): Pick<SyncResult, 'softDeleted' | 'resolutions'> {
  let softDeleted = 0;
  const docsByRoot: DocRef[][] = [];
  for (const { root, rows, unread } of candidatesByRoot) {
    docsByRoot.push([...rows, ...keepUnread(db, 'projectSettings', root, unread, seenAt)]);
    // 3) 이번 스캔에서 해당 root의 candidate에 포함되지 않은 기존 행 soft-delete
    softDeleted += markMissingAsDeleted(db, { source: 'projectSettings', source_root: root, before: seenAt });
    committedByRoot.set(root, seenAt);
  }
  // 4) resolutions 재계산: chain 우선순위에 따라 (type,name) → meta_document_id 결정
  const resolutionRows = computeResolutions(db, docsByRoot, chain.user_root);
  replaceResolutionsForCwd(db, cwd, resolutionRows);
  committedByCwd.set(cwd, seenAt);
  return { softDeleted, resolutions: resolutionRows.length };
}

/** 읽지 못한 문서 대신 다른 자리에서 나온 같은 이름의 문서를 뺀다 — 저장하면 직전 행이 다른 문서의 내용으로 바뀐다. */
function withoutStandIns(db: Database, root: string, rows: MetaDocCandidate[], unread: string[]): MetaDocCandidate[] {
  if (unread.length === 0) return rows;
  const known = db.query(
    `SELECT file_path FROM meta_documents
      WHERE type = ? AND name = ? AND source = 'projectSettings' AND source_root = ? AND deleted_at IS NULL`,
  );
  return rows.filter((c) => {
    const before = (known.get(c.type, c.name, root) as { file_path: string } | null)?.file_path;
    return !before || before === c.file_path || !unread.some((path) => before === path || before.startsWith(`${path}/`));
  });
}

/** 읽지 못한 경로에 있던 직전 문서를 이번에도 있는 것으로 둔다 — 내용은 바꾸지 않는다. */
function keepUnread(db: Database, source: MetaDocSource, source_root: string, unread: string[], seenAt: number): DocRef[] {
  const kept: DocRef[] = [];
  for (const path of unread) {
    kept.push(...db.query(
      `UPDATE meta_documents SET last_seen_at = ?1
        WHERE source = ?2 AND source_root = ?3 AND deleted_at IS NULL AND last_seen_at < ?1
          AND (file_path = ?4 OR substr(file_path, 1, length(?4) + 1) = ?4 || '/')
       RETURNING type, name, source, source_root`,
    ).all(seenAt, source, source_root, path) as DocRef[]);
  }
  return kept;
}

/**
 * 뒤에서 도는(또는 차례를 기다리는) 동기화 — key 는 정규화한 cwd, 값은 그 cwd 의 가장 늦은 것.
 * since(마지막 요청) 보다 늦게 저장된 동기화가 있으면 이미 최신이다. started 면 스캔을 시작해 새 요청을 받지 못한다.
 */
interface PendingSync { done: Promise<void>; since: number; started: boolean }
const pendingByCwd = new Map<string, PendingSync>();
let backgroundQueue: Promise<void> = Promise.resolve();
/** stopBackgroundSync 를 부를 때마다 늘어난다 — 그 전에 맡긴 동기화는 값이 달라져 스스로 그친다. */
let backgroundRun = 0;

/** 줄 끝에 세워 앞의 것이 모두 끝난 뒤 돌린다. 앞의 것이 실패해도 돈다. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const done = backgroundQueue.then(nextTurn).then(job);
  backgroundQueue = done.then(() => {}, () => {});
  return done;
}

/** cwd 의 동기화를 줄 끝에 세우고, 끝날 때까지 pendingByCwd 에 둔다 — 그동안 이름을 확정하는 쪽이 finishPendingSync 로 앞당길 수 있게. */
function enqueueCwd<T>(cwd: string, job: (pending: PendingSync) => Promise<T>): { done: Promise<void>; result: Promise<T> } {
  const pending: PendingSync = { since: nextSeenAt(Date.now()), started: false, done: Promise.resolve() };
  const result = enqueue(() => { pending.started = true; return job(pending); })
    .finally(() => { if (pendingByCwd.get(cwd) === pending) pendingByCwd.delete(cwd); });
  pending.done = result.then(() => {}, () => {});
  pendingByCwd.set(cwd, pending);
  return { done: pending.done, result };
}

/**
 * syncCwd 를 응답 뒤로 미뤄 돌린다 — 이벤트 루프를 SLICE_MS 넘게 잡지 않는다.
 *
 * 세션 여러 개가 함께 시작해도 같은 cwd 는 한 번만 돈다. 도는 도중에 온 요청은 줄 끝에 한 번 더 세우고(스캔이 지나간
 * 자리에 문서가 생겼을 수 있다), 시작한 지 5초 안에 끝난 동기화 뒤의 요청은 건너뛴다.
 * 줄 끝에 세우므로 한 cwd 의 요청이 쉬지 않고 이어져도 다른 cwd 의 차례가 온다. 돌려주는 약속은 그 요청을 채운 동기화까지만 기다린다.
 * 끝나기 전의 조회는 직전 동기화의 카탈로그를 본다. 문서는 하나씩 갱신되고, 사라진 문서 지우기와 cwd 매핑 교체는
 * 마지막에 한 번에 한다. 이름이 카탈로그에 있는지로 값을 확정해 저장하는 곳은 finishPendingSync 를 먼저 부른다.
 * 실패는 로그만 남긴다(다음 세션 시작 때 다시 돈다).
 */
export function syncCwdInBackground(db: Database, cwd: string): Promise<void> {
  const normalized = normalizeCwd(cwd);
  const now = Date.now();
  const last = pendingByCwd.get(normalized);
  if (last && !last.started) {
    last.since = nextSeenAt(now);
    return last.done;
  }
  if (!last) {
    if (now - (recentSyncByCwd.get(normalized) ?? 0) < RECENT_SYNC_TTL_MS) return Promise.resolve();
    recentSyncByCwd.set(normalized, now);
  }

  const isStopped = stopCheck();
  return enqueueCwd(normalized, async (pending) => {
    if (isStopped() || (committedByCwd.get(normalized) ?? 0) > pending.since) return;
    try { await syncInBackground(db, normalized, isStopped); }
    catch (e) { console.error('[meta-docs] background sync failed:', e); }
  }).done;
}

/** 지금부터 stopBackgroundSync 가 불렸는지 보는 함수. */
function stopCheck(): () => boolean {
  const run = backgroundRun;
  return () => run !== backgroundRun;
}

/** 여러 cwd 를 뒤에서 하나씩 동기화한다(부팅). 실패한 cwd 는 로그만 남기고 다음으로 간다. 모두 끝나면 이행된다. */
export async function syncCwdsInBackground(db: Database, cwds: string[]): Promise<void> {
  await Promise.all(cwds.map((cwd) => syncCwdInBackground(db, cwd)));
}

/** 뒤에서 도는·기다리는 동기화를 모두 그친다 — 닫힌 DB 에 쓰지 않게 서버가 멈출 때 부른다. */
export function stopBackgroundSync(): void {
  backgroundRun++;
  pendingByCwd.clear();
  recentSyncByCwd.clear();
}

/**
 * cwd 의 동기화가 아직 뒤에서 돌고 있으면 기다리지 않고 지금 끝낸다(이미 읽은 파일은 다시 열지 않는다).
 * 실패해도 던지지 않는다 — 훅 이벤트를 저장하는 길에서 부르므로, 던지면 그 이벤트를 잃는다.
 */
export function finishPendingSync(db: Database, cwd: string): void {
  if (pendingByCwd.size === 0) return;
  try {
    const normalized = normalizeCwd(cwd);
    const pending = pendingByCwd.get(normalized);
    if (!pending || (committedByCwd.get(normalized) ?? 0) > pending.since) return;
    syncCwd(db, normalized, { force: true });
  } catch (e) {
    console.error('[meta-docs] pending sync failed:', e);
  }
}

/** cwd 의 동기화가 뒤에서 돌거나 차례를 기다리는 중인가 — 급하지 않은 쪽이 나중에 다시 볼지 정할 때. */
export function isSyncPending(cwd: string): boolean {
  return pendingByCwd.has(normalizeCwd(cwd));
}

/** syncCwd 를 나눠 돈다. enqueue 안에서만 부른다(둘이 겹치면 서로의 seen_at 을 되돌린다). 도중에 그쳤으면 null. */
async function syncInBackground(db: Database, cwd: string, isStopped: () => boolean): Promise<SyncResult | null> {
  const t0 = Date.now();
  const chain = resolveProjectChain(cwd);
  const seenAt = nextSeenAt(Date.now());

  const candidatesByRoot: RootCandidates = [];
  for (const root of chain.source_roots) {
    const unread: string[] = [];
    const rows = await scanProjectRootInBackground(root, unread);
    if (isStopped()) return null;
    candidatesByRoot.push({ root, rows: withoutStandIns(db, root, rows, unread), unread });
  }
  const docs = candidatesByRoot.flatMap((g) => g.rows);

  // 쉬는 사이 다른 동기화가 같은 루트를 저장했으면 이 스캔은 낡았다 — 이어서 쓰면 방금 지운 문서가 되살아난다.
  const isStale = (): boolean => chain.source_roots.some((root) => (committedByRoot.get(root) ?? 0) > seenAt);

  await upsertInSlices(db, docs, seenAt, () => isStopped() || isStale());
  if (isStopped()) return null;

  const counts = { scanned: docs.length, upserted: docs.length };
  if (!isStale()) {
    const finished = db.transaction(() => finishSync(db, cwd, candidatesByRoot, chain, seenAt))();
    return { ...counts, ...finished, durationMs: Date.now() - t0 };
  }
  // 루트는 최신이지만 이 cwd 의 매핑이 아직 없으면 만든다. 파일은 이미 읽어 두어 짧다
  if ((committedByCwd.get(cwd) ?? 0) < seenAt) return syncCwd(db, cwd, { force: true });
  return { ...counts, softDeleted: 0, resolutions: 0, durationMs: Date.now() - t0 };
}

/** 문서를 SLICE_MS 씩 나눠 저장한다. shouldStop 이면 남은 것을 두고 그친다. */
async function upsertInSlices(db: Database, docs: MetaDocCandidate[], seenAt: number, shouldStop: () => boolean): Promise<void> {
  for (let i = 0; i < docs.length && !shouldStop();) {
    db.transaction(() => {
      const start = performance.now();
      do upsertOne(db, docs[i++], seenAt); while (i < docs.length && performance.now() - start < SLICE_MS);
    })();
    await nextTurn();
  }
}

// =============================================================================
// 수동 refresh — 결과를 기다리는 동기화
// =============================================================================
// 문서 파일을 동기로 열면 파일이 많을 때 그동안 모든 세션의 프록시가 멈춘다. 그래서 뒤에서 도는 동기화와 같은 줄에 서서 나눠 돈다.
// 서버가 멈추면(stopBackgroundSync) 던진다 — 덜 끝난 것을 끝난 것처럼 답하지 않게.

const NOTHING_SYNCED: SyncResult = { scanned: 0, upserted: 0, softDeleted: 0, resolutions: 0, durationMs: 0 };

/** syncCwd 와 같은 결과. force 가 아니면 5초 안에 돈 cwd 는 건너뛴다. */
export async function refreshCwd(db: Database, cwd: string, options: { force?: boolean } = {}): Promise<SyncResult> {
  const normalized = normalizeCwd(cwd);
  const now = Date.now();
  if (!options.force && now - (recentSyncByCwd.get(normalized) ?? 0) < RECENT_SYNC_TTL_MS) return NOTHING_SYNCED;
  recentSyncByCwd.set(normalized, now);
  return refresh((isStopped) => syncInBackground(db, normalized, isStopped), (job) => enqueueCwd(normalized, job).result);
}

/** syncGlobalOnce 와 같은 결과. force 가 아니면 60초 안에 돈 뒤에는 건너뛴다. */
export async function refreshGlobal(db: Database, options: { force?: boolean } = {}): Promise<SyncResult> {
  const now = Date.now();
  if (!options.force && now - lastGlobalSyncAt < GLOBAL_SYNC_TTL_MS) return NOTHING_SYNCED;
  lastGlobalSyncAt = now;
  return refresh(async (isStopped) => {
    const t0 = Date.now();
    const unread: string[] = [];
    const docs = await scanGlobalUserDirInBackground(unread);
    const seenAt = nextSeenAt(t0);
    await upsertInSlices(db, docs, seenAt, isStopped);
    if (isStopped()) return null;
    return { scanned: docs.length, upserted: docs.length, softDeleted: finishGlobalSync(db, docs, unread, seenAt), resolutions: 0, durationMs: Date.now() - t0 };
  });
}

/**
 * 알려진 모든 cwd(discoverKnownCwds)를 차례로 refreshCwd 한다.
 *  - 한 cwd 가 실패해도 다음 cwd 는 계속한다(error 필드로 격리). 결과는 발견한 순서(사전순) 그대로다.
 */
export async function refreshAllKnownCwds(db: Database, options: { force?: boolean } = {}): Promise<SyncAllKnownCwdsResult> {
  const t0 = Date.now();
  const cwds = await Promise.all(discoverKnownCwds(db).map((cwd) => refreshCwd(db, cwd, options).then(
    (result) => ({ cwd, result }),
    (e: unknown) => ({ cwd, error: e instanceof Error ? e.message : String(e) }),
  )));
  return { scanned: cwds.length, cwds, durationMs: Date.now() - t0 };
}

type Refresh = () => Promise<SyncResult | null>;
async function refresh(sync: (isStopped: () => boolean) => Promise<SyncResult | null>, queue: (job: Refresh) => Promise<SyncResult | null> = enqueue): Promise<SyncResult> {
  const isStopped = stopCheck();
  const result = await queue(async () => (isStopped() ? null : sync(isStopped)));
  if (!result) throw new Error('meta-docs sync stopped');
  return result;
}

/**
 * 글로벌 `~/.claude` 단독 동기화.
 *  - 부팅 시 1회 + 60초 throttle.
 *  - userSettings + source_root=~/.claude 절대경로로 upsert.
 *  - resolution은 cwd가 없으니 따로 안 만든다 — 그건 syncCwd가 cwd마다 user_root를 끌어와 처리.
 */
export function syncGlobalOnce(db: Database, options: { force?: boolean } = {}): SyncResult {
  const t0 = Date.now();
  if (!options.force && t0 - lastGlobalSyncAt < GLOBAL_SYNC_TTL_MS) {
    return { scanned: 0, upserted: 0, softDeleted: 0, resolutions: 0, durationMs: 0 };
  }
  lastGlobalSyncAt = t0;

  const unread: string[] = [];
  const candidates = scanGlobalUserDir(unread);
  if (candidates.length === 0) {
    return { scanned: 0, upserted: 0, softDeleted: 0, resolutions: 0, durationMs: Date.now() - t0 };
  }

  const seenAt = nextSeenAt(t0);
  let upserted = 0;
  const tx = db.transaction(() => {
    for (const c of candidates) {
      upsertOne(db, c, seenAt);
      upserted++;
    }
  });
  tx();
  const softDeleted = finishGlobalSync(db, candidates, unread, seenAt);

  return {
    scanned: candidates.length,
    upserted,
    softDeleted,
    resolutions: 0,
    durationMs: Date.now() - t0,
  };
}

/** 전역 저장의 마지막 — 이번 스캔에 없는 문서를 지우고 그 수를 돌려준다. 문서가 하나도 없으면 아무것도 지우지 않는다. */
function finishGlobalSync(db: Database, docs: MetaDocCandidate[], unread: string[], seenAt: number): number {
  if (docs.length === 0) return 0;
  const source_root = docs[0].source_root!; // 모두 같은 ~/.claude
  keepUnread(db, 'userSettings', source_root, unread, seenAt);
  return markMissingAsDeleted(db, { source: 'userSettings', source_root, before: seenAt });
}

/**
 * DB에 남아있는 source_root 중 디렉토리가 실제로 존재하지 않는 것을 soft-delete.
 *
 * 발생 원인:
 *  - 프로젝트 디렉토리를 이동/삭제/이름 변경 후 새 경로로만 Claude Code를 실행하면
 *    옛 경로 항목이 스캐너에 의해 갱신되지 않아 DB에 ghost로 남는다.
 *  - ghost 항목은 basename이 실제 경로와 같아 프로젝트 매칭 시 잘못 선택될 수 있다.
 *
 * 처리 방식:
 *  - active(deleted_at IS NULL)인 projectSettings 항목의 distinct source_root를 전수 검사.
 *  - 디렉토리가 없는 것을 확인한 뒤 softDeleteBySourceRoot 호출(확인하지 못하면 두고 다음에 다시 본다).
 *
 * @returns 삭제된 source_root 목록
 */
export function pruneDeadSourceRoots(db: Database): string[] {
  const rows = db.query(
    `SELECT DISTINCT source_root
       FROM meta_documents
      WHERE source = 'projectSettings'
        AND source_root IS NOT NULL
        AND deleted_at IS NULL`,
  ).all() as Array<{ source_root: string }>;

  const pruned: string[] = [];
  for (const { source_root } of rows) {
    if (isGone(source_root)) {
      softDeleteBySourceRoot(db, source_root, 'projectSettings');
      pruned.push(source_root);
      logVerbose(`[meta-docs] pruned dead source_root: ${source_root}`);
    }
  }
  return pruned;
}

/**
 * 데몬 부팅 시 호출되는 진입점.
 *  - ghost source_root 정리 (pruneDeadSourceRoots) 먼저 실행.
 *  - 글로벌 1회 동기화.
 *  - (옵션) 추가 cwd들이 주어지면 best-effort로 syncCwd 호출 — 실패해도 부팅은 성공해야 함.
 *    부팅 시 알려진 cwd는 throttle 우회(force=true)로 즉시 동기화.
 */
export function bootstrapSync(db: Database, options: { activeCwds?: string[] } = {}): void {
  try {
    pruneDeadSourceRoots(db);
  } catch (e) {
    console.error('[meta-docs] bootstrap prune dead source roots failed:', e);
  }
  try {
    syncGlobalOnce(db, { force: true });
  } catch (e) {
    console.error('[meta-docs] bootstrap global sync failed:', e);
  }
  for (const cwd of options.activeCwds ?? []) {
    try {
      syncCwd(db, cwd, { force: true });
    } catch (e) {
      console.error(`[meta-docs] bootstrap syncCwd failed for ${cwd}:`, e);
    }
  }
}

// =============================================================================
// 내부 — upsert 한 줄, 우선순위 기반 resolution 계산
// =============================================================================

function upsertOne(db: Database, c: MetaDocCandidate, seenAt: number): void {
  const params: UpsertMetaDocParams = {
    type: c.type,
    name: c.name,
    source: c.source,
    source_root: c.source_root,
    file_path: c.file_path,
    description: c.description,
    user_invocable: c.user_invocable,
    frontmatter_json: c.frontmatter_json,
    seen_at: seenAt,
  };
  const id = upsertMetaDocument(db, params);
  // 내용 이력(Migration 079, ADR-008 결정 2)
  recordMetaDocumentVersion(db, { meta_document_id: id, content_hash: c.content_hash, seen_at: seenAt });
}

/**
 * chain 우선순위에 따라 (type,name) → meta_document_id를 결정.
 *
 * 우선순위 (높음 → 낮음):
 *  1) project chain의 deepest root (resolveProjectChain이 cwd→git root 순으로 정렬해 줌)
 *  2) project chain의 더 상위 root
 *  3) user (~/.claude)
 *
 * docsByRoot[0]가 deepest이므로 순회 순서대로 우선이 자연스럽게 부여된다.
 * user 후보는 별도로 DB에서 조회 (이미 syncGlobalOnce에서 upsert 되어 있음).
 */
function computeResolutions(
  db: Database,
  docsByRoot: DocRef[][],
  user_root: string | null,
): Array<{ type: MetaDocType; name: string; meta_document_id: number }> {
  const out: Array<{ type: MetaDocType; name: string; meta_document_id: number }> = [];
  const seen = new Set<string>(); // "type:name"

  // 1~2: project chain 우선
  for (const rows of docsByRoot) {
    for (const c of rows) {
      const key = `${c.type}:${c.name}`;
      if (seen.has(key)) continue;
      const id = lookupId(db, c.type, c.name, c.source, c.source_root);
      if (id != null) {
        out.push({ type: c.type, name: c.name, meta_document_id: id });
        seen.add(key);
      }
    }
  }

  // 3: user — DB에서 직접 조회 (디스크 스캔 안 하고 이전 글로벌 동기화 결과 재사용)
  if (user_root) {
    const userRows = db.query(
      `SELECT id, type, name FROM meta_documents
        WHERE source = 'userSettings'
          AND source_root = ?
          AND deleted_at IS NULL`,
    ).all(user_root) as Array<{ id: number; type: MetaDocType; name: string }>;
    for (const r of userRows) {
      const key = `${r.type}:${r.name}`;
      if (seen.has(key)) continue;
      out.push({ type: r.type, name: r.name, meta_document_id: r.id });
      seen.add(key);
    }
  }

  return out;
}

function lookupId(
  db: Database,
  type: MetaDocType,
  name: string,
  source: MetaDocSource,
  source_root: string | null,
): number | null {
  const sql = source_root === null
    ? `SELECT id FROM meta_documents WHERE type=? AND name=? AND source=? AND source_root IS NULL AND deleted_at IS NULL LIMIT 1`
    : `SELECT id FROM meta_documents WHERE type=? AND name=? AND source=? AND source_root=? AND deleted_at IS NULL LIMIT 1`;
  const row = source_root === null
    ? db.query(sql).get(type, name, source) as { id: number } | null
    : db.query(sql).get(type, name, source, source_root) as { id: number } | null;
  return row?.id ?? null;
}
