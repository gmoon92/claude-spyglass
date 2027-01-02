/**
 * client.ts — LadybugDB native binding 래퍼 (Lazy Single Connection)
 *
 * 책임:
 *   `@ladybugdb/core` 네이티브 모듈을 *런타임에서만 lazy import* 해서 Spyglass 의
 *   다른 코드 경로가 native 의존성 없이도 구동되도록 한다. dlopen 실패, native crash,
 *   schema 적용 실패는 모두 본 모듈 안에서 흡수하고 호출자에게는 명확한 Error 만
 *   전달.
 *
 * 의존성:
 *   - @ladybugdb/core           — dependency (런타임 lazy import), 본 모듈 안에서만 import.
 *   - schema/ddl, schema/apply  — 첫 connect 시 DDL 자동 적용.
 *   - runtime/paths             — 데이터 파일 위치.
 *   - runtime/circuit-breaker   — 실패 시 회로 보고.
 *
 * 호출 흐름:
 *   1) 첫 사용 측이 `getLadybugClient()` 호출.
 *   2) singleton 인스턴스가 없으면 새로 만들고 `connect()` (lazy dynamic import).
 *   3) 성공하면 `applySchema()` 까지 호출하고 ready 상태.
 *   4) 실패하면 `closed` 상태로 두고 `LadybugUnavailableError` throw — 회로가 OPEN 으로
 *      전이.
 *
 * 디자인 결정:
 *   - 모든 Ladybug 호출은 `client.query()` 를 단일 진입점으로 통과시킨다. 직접 native
 *     handle 을 노출하지 않음으로써, 향후 fork 교체(Bighorn 등) 시 본 파일만 수정.
 *   - native module 은 첫 연결 때 runtime/native-module.ts 로 로드하므로 패키지가 install
 *     안 되어 있어도 본 파일이 *import 자체에서* 깨지지 않음 — 그때는 connect() 가 실패하고
 *     회로 차단기가 OPEN 으로 바뀌어 SQLite 로 폴백한다(그래프는 항상 켜짐, 모드 게이트 없음).
 *   - `closeLadybugClient()` 는 멱등 — server shutdown hook 에서 안전하게 호출 가능.
 *
 * @see ${CLAUDE_PROJECT_DIR}/.claude/.tmp/plans/spyglass/graph-db-research/02-electron-runtime.md
 *   §2 Bun ↔ Ladybug 호환성 — exit segfault 등 잠재 위험은 회로 차단기로 격리.
 */

import { existsSync, statSync, chmodSync } from 'node:fs';
import { getGraphDir, getGraphDbPath, getSyncStatePath } from './runtime/paths';
import { getCircuitBreaker } from './runtime/circuit-breaker';
import {
  failedCheckpointStamp, hasFailedCheckpoint, hasRoomToCheckpoint, hasWalToMerge, isHalfMergedMainFile, isInterruptedCheckpoint, isWalReplayFailure, lowDiskReason, mainFileStamp,
  removeMergedCheckpoint, removeResumeCopies, resumeInterruptedCheckpoint, setAsideWal,
} from './runtime/checkpoint-files';
import { GRAPH_ENABLED } from './runtime/enabled';
import { isHeldByOtherProcess } from './runtime/file-lock';
import { isPermissionDenied, loadNativeModule } from './runtime/native-module';
import { beginMoveAside, finishMoveAside, hasRoomToRebuild, hasUnfinishedMove } from './runtime/rebuild-files';
import { applySchema, SchemaMismatchError } from './schema/apply';
import { getSyncCursor } from './sync/cursor';
import type {
  LadybugConnectionCtor,
  LadybugDatabaseCtor,
  LadybugNativeModule,
  LadybugDatabaseHandle,
  LadybugConnectionHandle,
  LadybugPreparedStatement,
  LadybugRawResult,
} from './ladybug-native-types';

/**
 * 그래프 DB 파일/보조파일을 소유자 전용 권한으로 강제 (consistency-hardening P2.2).
 *
 *   RDB(connection.ts)는 0o600(파일)/0o700(디렉토리)를 적용하지만 그래프 DB 는 native
 *   가 OS 기본 권한으로 만들어 왔다. 그래프도 평문 at-rest 이므로 동일 수준으로 맞춘다.
 *   Ladybug 파일 포맷이 단일 파일일 수도, 디렉토리일 수도 있어 stat 후 분기한다.
 *   WAL/SHM 보조파일도 같은 평문 데이터를 담으므로 함께 처리. 모두 best-effort.
 */
function secureGraphArtifacts(dbPath: string): void {
  for (const p of [dbPath, `${dbPath}.wal`, `${dbPath}.shm`]) {
    try {
      if (!existsSync(p)) continue;
      const mode = statSync(p).isDirectory() ? 0o700 : 0o600;
      chmodSync(p, mode);
    } catch {
      // 권한 강화 실패는 치명 아님 — 디렉토리 레벨 0o700 이 1차 방어선.
    }
  }
}

// =============================================================================
// 타입 — Ladybug native 결과를 좁은 표면적으로 추상화
// =============================================================================

/**
 * Cypher 쿼리 결과의 표준 형태. 다양한 fork 가 row[] vs nodes/edges 등 서로 다른
 * 형태를 반환할 수 있어 본 표면을 통일한다.
 */
export interface LadybugQueryResult {
  /** 각 record (RETURN 절의 한 row) 를 plain object 로 매핑한 배열. */
  rows: Record<string, unknown>[];
  /** 쿼리 실행 소요 시간 (ms). 없으면 0. */
  durationMs: number;
}

/**
 * Ladybug 가 사용 불가한 상태(설치 안 됨, native dlopen 실패, schema 적용 실패) 임을
 * 명시. 호출자는 본 에러를 catch 해서 회로 OPEN + SQLite 폴백을 수행.
 */
export class LadybugUnavailableError extends Error {
  readonly cause: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'LadybugUnavailableError';
    this.cause = cause;
  }
}

// =============================================================================
// 외부에서 보는 인터페이스 — 직접 native handle 노출 금지
// =============================================================================

export class LadybugClient {
  /**
   * lazy import 로 받은 native module. fork(LadybugDB / Bighorn 등) 마다 export 표면이
   * 달라 정밀한 d.ts 에 결합하지 않고, client 가 실제 접근하는 멤버만 추린 구조적 계약
   * {@link LadybugNativeModule} (ladybug-native-types.ts) 으로 흡수한다.
   */
  private native: LadybugNativeModule | null = null;
  /** native 가 만든 Database 핸들. */
  private dbHandle: LadybugDatabaseHandle | null = null;
  /** 한 번 연결한 뒤 close 까지 유지되는 connection 객체. */
  private connHandle: LadybugConnectionHandle | null = null;
  /** 연 DB 파일 위치 — CHECKPOINT 와 닫기가 남은 공간과 파일을 볼 때 쓴다. */
  private dbPath: string | null = null;
  /** 실패한 CHECKPOINT 의 파일로 되살린 기록이 아직 메모리에만 있다(checkpoint-files.ts). */
  private hasUnmergedRecovery = false;
  private state: 'idle' | 'ready' | 'failed' | 'closed' = 'idle';
  private lastError: unknown = null;
  /** 여는 중인 connect — 겹친 호출이 같은 열기를 기다린다. */
  private connecting: Promise<void> | null = null;
  /** 네이티브에서 아직 끝나지 않은 호출 수 — 0 이 될 때까지 네이티브 핸들을 닫지 않는다(close 주석). */
  private inFlight = 0;
  /** 다시 쓸 준비 문장 — Cypher 원문별 하나. 쓰는 동안은 빼 둔다(execute 주석). */
  private readonly statements = new Map<string, LadybugPreparedStatement>();
  /** 마지막으로 성공한 CHECKPOINT 뒤 반영한 outbox 행 수. 동기화 워커가 센다(sync/worker.ts). */
  unmergedRows = 0;
  /**
   * WAL 쓰기가 실패했다. 라이브러리 메모리에 그 행이 반쯤 남아, 이 연결로 더 쓰면 다른 행이 조용히 빠지고 합치면 본 파일에도 남는다(실측).
   * 더 쓰지 않고, 공간이 생기면 합치지 않고 닫은 뒤 다시 연다(getLadybugClient). 찬 디스크에서는 닫으면 프로세스가 죽어 바로 닫지 못한다.
   */
  writeFailed = false;
  /** 지금 열지 못하는 이유 — 조건이 풀리면 열린다(isTemporary). */
  private blockedReason: string | null = null;
  /** close() 가 미뤄 둔 닫기 — 마지막 호출이 끝나면 실행한다. */
  private closeWhenIdle: (() => void) | null = null;

  constructor(private readonly loadNative: () => Promise<LadybugNativeModule> = loadNativeModule) {}

  /**
   * Ladybug native binding 로드 + DB 파일 open + 스키마 idempotent 적용.
   * 한 번 실패하면 state='failed' 로 굳히고 재시도하지 않음 ([다시 시작] 이나 서버 재기동 필요).
   * 잠시 뒤 풀릴 수 있는 실패는 굳히지 않는다 — 다음 호출이 다시 연다(isTemporary).
   * 호출은 `getLadybugClient()` 안에서만 일어나므로 외부에서 직접 부를 일 없음.
   *
   * 여는 중에 또 부르면 같은 열기를 기다린다 — WAL 이 크면 여는 데 십여 초가 걸려 화면 조회와 동기화가 겹치는데,
   *   각자 열면 같은 파일에 Database 가 둘 붙는다(파일이 깨지는 조건, close 주석).
   */
  connect(): Promise<void> {
    this.connecting ??= this.open().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  private async open(): Promise<void> {
    if (this.state === 'ready') return;
    this.assertWritable();
    if (this.state === 'failed') {
      throw new LadybugUnavailableError('client previously failed to initialize', this.lastError);
    }

    try {
      await waitForPendingCloses();
      this.assertNotClosed();
      // 디렉토리 보장 — paths 모듈이 자동 생성 + README 작성.
      getGraphDir();

      // Lazy native 로드 — 본 줄에서만 @ladybugdb/core 가 평가된다. 설치되지 않았으면 catch 분기로 진입.
      const mod = await this.loadNative();
      this.assertNotClosed(); // 기다리는 동안 [다시 시작] 이 새 인스턴스를 열었으면 같은 파일을 또 열지 않는다
      this.native = mod.default ?? mod;

      // Database open — Ladybug API는 보통 `new Database(path)` + `new Connection(db)`.
      // 일부 빌드에서 클래스가 namespace 안에 export 될 수 있어 `Ladybug.*` fallback 도 시도.
      const dbPath = getGraphDbPath();
      const DatabaseCtor = this.native.Database ?? this.native.Ladybug?.Database;
      const ConnectionCtor = this.native.Connection ?? this.native.Ladybug?.Connection;
      if (!DatabaseCtor || !ConnectionCtor) {
        throw new LadybugUnavailableError(
          `@ladybugdb/core does not expose expected Database/Connection constructors. ` +
            `Got keys: ${Object.keys(this.native).join(',')}`,
        );
      }

      const lowDisk = lowDiskReason(dbPath);
      if (lowDisk) throw new TemporaryOpenError(lowDisk);
      const held = isHeldByOtherProcess(dbPath);
      if (held) {
        getSyncCursor().reload(); // 그 프로세스가 적은 커서를 다음에 읽는다
        throw new TemporaryOpenError('another process is using the graph');
      }
      this.dbPath = dbPath;
      if (hasUnfinishedMove(dbPath)) {
        if (held !== false) throw new TemporaryOpenError('could not check whether another process is using the graph');
        moveAsideAndReset(dbPath);
      }
      if (held === false) resumeInterrupted(dbPath);
      this.hasUnmergedRecovery = hasFailedCheckpoint(dbPath);
      try {
        this.dbHandle = await this.openDatabase(DatabaseCtor, ConnectionCtor, dbPath);
      } catch (err) {
        if (this.isClosed() || !isHalfMergedMainFile(err, dbPath) || !canRebuild(dbPath)) throw err;
        console.warn(`[graph-client] the graph files cannot be opened — rebuilding the graph from the main database: ${errorText(err)}`);
        beginMoveAside(dbPath);
        moveAsideAndReset(dbPath);
        this.hasUnmergedRecovery = false;
        this.dbHandle = await this.openDatabase(DatabaseCtor, ConnectionCtor, dbPath);
      }
      this.connHandle = new ConnectionCtor(this.dbHandle);

      // 파일이 만들어진 직후 소유자 전용 권한으로 강화 (P2.2) — 디렉토리는 paths 가 0o700.
      secureGraphArtifacts(dbPath);

      // 스키마 idempotent 적용. SCHEMA_VERSION 이 어긋나면 SchemaMismatchError 가 throw 되며
      // 본 분기는 *기존 데이터를 보존* 한 채 graph DB 를 이번 세션 동안 비활성화한다.
      //
      // 정책 (사용자 명시): graph DB 의 데이터는 RDB retention 과 동일 cutoff 로만 정리되며,
      // 폴더 자체를 자동/수동으로 삭제하는 경로는 본 시스템에 존재하지 않는다. 따라서 schema
      // mismatch 발생 시 자동 throw-away 는 하지 않는다 — 운영자가 마이그레이션 가이드를 따라
      // 명시적으로 처리하도록 한다.
      //
      // 결과: 본 세션에서는 graph 사용 불가 → circuit OPEN → `/api/graph/*` 빈 응답.
      // SQLite 측은 정상 동작. 데이터는 `~/.spyglass/graph/` 에 보존.
      try {
        await applySchema(this);
      } catch (err) {
        if (err instanceof SchemaMismatchError) {
          console.warn(
            `[graph-client] ${err.message} — graph DB disabled this session ` +
              `(data preserved at ${getGraphDir()}). Run the migration guide to upgrade.`,
          );
          try { this.connHandle?.close?.(); } catch { /* ignore */ }
          try { this.dbHandle?.close?.(); } catch { /* ignore */ }
          this.connHandle = null;
          this.dbHandle = null;
          throw err; // 아래 outer catch 가 LadybugUnavailableError 로 변환 + 회로 보고.
        }
        throw err;
      }

      this.assertNotClosed();
      this.state = 'ready';
      this.blockedReason = null;
      // 지난번에 남은 WAL 을 다시 적용하며 생긴 메모리를 바로 푼다(checkpoint 주석). 실패해도 그래프는 쓸 수 있다.
      await this.checkpoint();
      removeResumeCopies(dbPath); // 앞 프로세스가 남기고 죽은 것도 지운다
    } catch (err) {
      // 연 핸들은 닫는다 — 열기 도중 closeLadybugClient 가 불리면 이 인스턴스는 버려진 채 Database 를 잡고 남았다.
      closeNative(this.connHandle);
      closeNative(this.dbHandle);
      this.connHandle = null;
      this.dbHandle = null;
      // 여는 도중 닫혔거나 잠시 못 여는 것은 그래프 고장이 아니다 — 굳히지도 회로에 보고하지도 않는다.
      if (this.isClosed()) throw new LadybugUnavailableError('graph connection was closed while opening', err);
      if (isTemporary(err)) {
        const reason = errorText(err);
        if (reason !== this.blockedReason) console.warn(`[graph-client] graph not opened, will retry: ${reason}`); // 동기화가 200ms 마다 다시 연다
        this.blockedReason = reason;
        throw new LadybugUnavailableError(reason, err);
      }
      this.lastError = this.dbPath && isHalfMergedMainFile(err, this.dbPath)
        ? new Error(`the last save was interrupted and the graph files cannot be opened. Your records are safe in the main database, and the graph files are kept in ${getGraphDir()} (${errorText(err)})`)
        : err;
      this.state = 'failed';
      // 첫 실패 사유는 여기서 한 번만 남긴다 — 이후 호출은 위 'failed' 가드에서 "previously failed" 로만 거절돼
      //   사유가 로그 어디에도 없었다(P2). 다시 시작(closeLadybugClient)하면 새 인스턴스라 다시 한 번 남는다.
      console.warn(`[graph-client] initialization failed — graph unreadable until restart: ${errorText(this.lastError)}`);
      // 회로 즉시 보고 — 다음 호출부터 회로가 차단 결정.
      getCircuitBreaker().recordFailure(err);
      const message =
        err instanceof LadybugUnavailableError
          ? err.message
          : `Failed to initialize @ladybugdb/core — graph projection disabled this session. ` +
            `Reason: ${err instanceof Error ? err.message : String(err)}`;
      throw new LadybugUnavailableError(message, err);
    }
  }

  /**
   * DB 파일을 열고 WAL 을 다시 적용한다.
   *
   * WAL 끝이 잘려 있으면 읽을 수 있는 데까지만 적용해 한 번 더 연다 — 그대로 두면 서버를 다시 띄워도 영영 열리지 않는다.
   *   빠진 행은 outbox 에서 다시 넣도록 커서를 먼저 되돌린다(연 뒤에 되돌리면 그 사이 죽었을 때 빠진 줄 모른다).
   * 실패한 CHECKPOINT 의 파일로 되살렸으면 바로 합친다 — 합치기 전까지 그 기록은 메모리에만 있다. 그 사이 죽었으면
   *   다음에 열 때 알아채고 같은 방법으로 다시 넣는다(SyncCursor.markRecovering).
   */
  private async openDatabase(DatabaseCtor: LadybugDatabaseCtor, ConnectionCtor: LadybugConnectionCtor, dbPath: string): Promise<LadybugDatabaseHandle> {
    const open = async (throwOnWalReplayFailure: boolean): Promise<LadybugDatabaseHandle> => {
      // 자동 CHECKPOINT 는 끈다 — 남은 공간을 보지 않고 돌고, 디스크가 찬 채 돌면 다음 조회에서 프로세스가 죽었다(실측).
      //   나머지 인자는 기본값 그대로다. 합치기는 checkpoint() 로만 한다.
      const db = new DatabaseCtor(dbPath, 0, true, false, 0, false, -1, throwOnWalReplayFailure);
      try {
        await db.init?.();
        if (this.hasUnmergedRecovery) {
          const conn = new ConnectionCtor(db);
          // 합치지 못한 채 쓰면 새 WAL 의 행 위치가 본 파일과 어긋나, 다음에 열 때 프로세스가 죽는다(실측)
          let merged = false;
          try { merged = await this.mergeWal(conn, dbPath); } finally { closeNative(conn); }
          if (!merged) throw new TemporaryOpenError('recovered graph records could not be saved');
        }
        this.assertNotClosed();
        return db;
      } catch (err) {
        closeNative(db);
        throw err;
      }
    };
    const file = mainFileStamp(dbPath);
    const cursor = getSyncCursor();
    const resync = (problem: string): void => {
      const resyncFrom = cursor.rewindToCheckpoint(file);
      if (resyncFrom === null) throw new TemporaryOpenError('could not write sync_state.json');
      lastWalRecovery = { at: Date.now(), resyncFrom };
      console.warn(`[graph-client] ${problem}. Recent graph records may be missing until outbox rows after ${resyncFrom} are synced again.`);
    };
    const leftFile = failedCheckpointStamp(dbPath);
    if (cursor.lostRecovery(leftFile)) resync('the last process ended before recovered records were saved');
    else if (cursor.lostWalTail()) resync('the WAL is shorter than when it was last synced');
    if (!cursor.markRecovering(leftFile)) throw new TemporaryOpenError('could not write sync_state.json');
    this.inFlight++; // 여는 동안 close() 가 불리면 다음 열기가 이 파일을 다 닫을 때까지 기다린다
    try {
      return await open(true);
    } catch (err) {
      if (this.isClosed()) throw err;
      if (isInterruptedCheckpoint(err, dbPath)) {
        resync(`an interrupted checkpoint blocks opening — setting its WAL aside: ${errorText(err)}`);
        const movedTo = setAsideWal(dbPath);
        lastWalRecovery = { ...lastWalRecovery!, movedTo };
        console.warn(`[graph-client] moved to ${movedTo.join(', ')}`);
        this.hasUnmergedRecovery = false;
        cursor.markRecovering(null);
        return await open(true);
      }
      if (!isWalReplayFailure(err)) throw err;
      resync(`WAL could not be fully replayed — opening without its damaged end: ${errorText(err)}`);
      return await open(false);
    } finally {
      this.nativeCallDone();
    }
  }

  /**
   * Cypher 쿼리 실행. 모든 Ladybug 호출은 본 메서드를 통과한다 (단일 진입점).
   * 실패는 LadybugUnavailableError 로 표준화되어 회로가 OPEN 결정할 수 있게 한다.
   *
   * 빈 목록 파라미터는 실행하지 않고 던진다 — Ladybug 0.16 은 `x IN $list` 의 목록이 비면 네이티브에서 죽어(세그폴트)
   *   서버와 프록시가 함께 꺼진다. 부르는 쪽 실수라 회로에는 보고하지 않는다.
   */
  async query(cypher: string, params: Record<string, unknown> = {}): Promise<LadybugQueryResult> {
    // 'ready' 외에 connect() 가 *아직 진행 중*인 케이스도 허용해야 한다 — applySchema 가
    //   DDL 적용을 위해 본 메서드를 호출하는 시점에는 state 가 여전히 'idle' 이고
    //   connHandle 만 만들어진 상태이기 때문. 'idle' + connHandle 보유 = 유효한 부트스트랩.
    //   반면 'failed' / 'closed' 는 명시적 거부, connHandle 미존재는 회복 불가 상태.
    if (this.state === 'failed' || this.state === 'closed') {
      throw new LadybugUnavailableError(
        `client previously failed to initialize (state=${this.state})`,
        this.lastError,
      );
    }
    this.assertWritable();
    if (!this.connHandle) {
      throw new LadybugUnavailableError(`connection not established (state=${this.state})`, this.lastError);
    }
    const emptyList = Object.entries(params ?? {}).find(([, value]) => Array.isArray(value) && value.length === 0);
    if (emptyList) throw new LadybugUnavailableError(`empty list parameter: ${emptyList[0]}`);
    const started = Date.now();
    // 도중에 close() 가 불려도 시작한 호출은 이 연결로 끝낸다 — 닫기는 끝난 뒤로 미뤄진다.
    const conn = this.connHandle;
    this.inFlight++;
    try {
      // Ladybug 0.16.x API:
      //   connection.query(cypher, ?progressCallback)        — 무파라미터 전용
      //   connection.prepare(cypher) → execute(stmt, params) — 파라미터화 쿼리
      //
      // 두 번째 인자를 객체로 넘기면 "progressCallback must be a function" 으로 throw 됨.
      // 따라서 params 가 비어 있으면 query, 있으면 prepare+execute 분기.
      const hasParams = params !== null && typeof params === 'object' && Object.keys(params).length > 0;
      let raw: LadybugRawResult;
      if (hasParams) {
        raw = await this.execute(conn, cypher, params);
      } else {
        raw = await conn.query(cypher);
      }
      let rows: Record<string, unknown>[];
      try {
        rows = await this.normalizeResult(raw);
      } finally {
        closeNative(raw); // 읽었으면 바로 닫는다 — 연결을 닫은 뒤 GC 가 거두게 두지 않는다(closeNative 주석)
      }
      return { rows, durationMs: Date.now() - started };
    } catch (err) {
      if (isWriteFailure(err)) this.stopWriting(err);
      // 공간이 모자라 못 쓴 것은 공간이 생기면 풀린다. 그 밖의 쓰기 실패는 회로가 세야 끝없이 다시 열지 않는다.
      if (!this.writeFailed || this.canReopen()) getCircuitBreaker().recordFailure(err);
      throw new LadybugUnavailableError(
        `Cypher query failed: ${err instanceof Error ? err.message : String(err)}`,
        err,
      );
    } finally {
      this.nativeCallDone();
    }
  }

  /**
   * 파라미터 쿼리 — 같은 Cypher 는 준비 문장을 다시 쓴다.
   *
   * 왜: 준비 문장은 닫는 API 가 없고 GC 가 거둬도 연결이 끝날 때까지 하나에 약 9KB 가 남는다. 동기화는 한 행에
   *   여러 번 부르므로 매번 준비하면 메모리가 끝없이 는다.
   * 쓰는 동안은 목록에서 뺀다 — 겹친 호출이 같은 문장에 서로 다른 값을 넣지 않게. 실패한 문장은 되돌려 놓지 않는다.
   */
  private async execute(conn: LadybugConnectionHandle, cypher: string, params: Record<string, unknown>): Promise<LadybugRawResult> {
    let stmt = this.statements.get(cypher);
    if (stmt === undefined) stmt = await conn.prepare(cypher);
    else this.statements.delete(cypher);
    const raw = await conn.execute(stmt, params);
    if (this.connHandle === conn) this.statements.set(cypher, stmt);
    return raw;
  }

  /**
   * CHECKPOINT — WAL 을 본 파일로 합치고, 쓰기가 남긴 네이티브 메모리를 푼다.
   *
   * 왜: Ladybug 0.16 은 이미 있는 노드에 MERGE … SET 을 하면 한 건에 수백 KB 를 쥐고, GC 로는 풀지 않고 CHECKPOINT 때만
   *   푼다. 자동 CHECKPOINT 는 WAL 16MB 라 그때까지 메모리가 GB 단위로 쌓였다.
   *
   * 던지지 않고 성공 여부만 돌려준다. 회로에도 보고하지 않는다 — 합치지 못해도 읽기·쓰기는 되고 다음 차례에 다시 하는데,
   *   회로에 넣으면 몇 번 만에 그래프가 1시간 멈춘다. 연결이 정말 죽었으면 이어지는 쓰기가 회로에 보고한다.
   * 도는 동안 같은 연결의 조회·쓰기는 실패하지 않고 끝나기를 기다린다.
   *
   * 합칠 것이 없으면 부르지 않고 성공으로 친다. 남은 공간이 모자라면 부르지 않는다 — 디스크가 차서 도중에 실패하면 파일을 다시 열지 못할 수 있다(checkpoint-files.ts).
   */
  async checkpoint(): Promise<boolean> {
    const conn = this.connHandle;
    if (this.state !== 'ready' || !conn) return false;
    const { dbPath } = this;
    if (dbPath && !hasRoomToCheckpoint(dbPath)) {
      console.warn('[graph-client] checkpoint skipped — low disk space, will retry later');
      return false;
    }
    return this.mergeWal(conn, dbPath);
  }

  private async mergeWal(conn: LadybugConnectionHandle, dbPath: string | null): Promise<boolean> {
    const mergedUpTo = getSyncCursor().current; // 도는 동안 전진한 행은 합쳐졌는지 알 수 없다
    this.inFlight++;
    try {
      if (!dbPath || this.hasUnmergedRecovery || hasWalToMerge(dbPath)) {
        if (dbPath) getSyncCursor().markMerging();
        closeNative(await conn.query('CHECKPOINT'));
      }
      this.hasUnmergedRecovery = false;
      this.unmergedRows = 0;
      if (dbPath) {
        removeMergedCheckpoint(dbPath);
        const file = mainFileStamp(dbPath);
        if (file) getSyncCursor().markCheckpointed(mergedUpTo, file);
      }
      return true;
    } catch (err) {
      console.warn(`[graph-client] checkpoint failed — will retry later: ${errorText(err)}`);
      return false;
    } finally {
      this.nativeCallDone();
    }
  }

  /**
   * 트랜잭션 헬퍼 — sync worker 의 batch MERGE 에서 사용. fork 에 따라 transaction API
   * 가 다를 수 있어 fallback 으로 begin/commit 패턴도 지원.
   */
  async transaction<T>(work: () => Promise<T>): Promise<T> {
    if (this.state !== 'ready') {
      throw new LadybugUnavailableError(`client not ready (state=${this.state})`, this.lastError);
    }
    // Ladybug 0.16.x 는 transaction API 가 없고 Cypher `BEGIN TRANSACTION` 도 비표준이라
    // 폴백 시도 자체가 실패한다. MERGE / CREATE 가 idempotent 라 batch 단위 atomicity 없이도
    // 데이터 정합성은 유지 — sync worker 의 batch 중 일부가 실패하면 다음 tick 에서 재시도해
    // 누락분만 다시 적용된다. 따라서 work() 직접 실행이 가장 안전한 fallback.
    // state==='ready' 면 connHandle 은 위 가드에 의해 항상 non-null 이지만 TS 가 그
    // 불변식을 추론하지 못하므로 non-null 단언으로 알린다 — 런타임 동작은 기존 분기와 동일
    // (state!=='ready' 는 이미 throw 됐고, ready 상태에서 connHandle 은 connect() 가 보장).
    const conn = this.connHandle!;
    if (typeof conn.transaction === 'function') {
      return conn.transaction(work);
    }
    return work();
  }

  /**
   * 연결 종료 — 멱등. server shutdown hook 에서 호출.
   *
   * 새 호출은 바로 거절하고, 이미 시작한 호출이 있으면 네이티브 닫기는 그 뒤로 미룬다. 다음 열기는 미룬 닫기를 기다린다.
   * 왜: CHECKPOINT 도중에 닫으면 닫기가 바로 돌아오는데 CHECKPOINT 는 뒤에서 계속 돈다. 그 사이 [다시 시작] 이 같은 파일을
   *   다시 열면 기본 키 중복으로 실패하고, 파일이 망가져 서버를 다시 띄워도 열리지 않았다(client-checkpoint.test.ts).
   *   프로세스가 끝나는 경우는 기다리지 않아도 된다 — 다음에 열 때 남은 WAL 로 되살아난다.
   */
  close(): void {
    if (this.state === 'closed') return;
    const conn = this.connHandle;
    const db = this.dbHandle;
    this.connHandle = null;
    this.dbHandle = null;
    this.native = null;
    this.statements.clear();
    this.state = 'closed';
    const closeHandles = () => {
      this.keepWalIfUnsafeToMerge(conn);
      closeNative(conn);
      closeNative(db);
    };
    if (this.inFlight === 0) {
      closeHandles();
      return;
    }
    const closed = new Promise<void>((resolve) => {
      this.closeWhenIdle = () => {
        closeHandles();
        resolve();
      };
    });
    pendingCloses.add(closed);
    void closed.then(() => pendingCloses.delete(closed));
  }

  /** 현재 상태 — sync worker / API 라우터가 ready 여부 확인용. */
  isReady(): boolean {
    return this.state === 'ready';
  }

  /** 상태와 마지막 오류(한 줄) — /api/graph/status·설정 진단·/api/status 가 "읽지 못함" 을 알리는 근거. */
  status(): LadybugClientStatus {
    return { state: this.state, error: this.state === 'failed' ? errorText(this.lastError) : this.blockedReason };
  }

  /** 쓰기가 실패한 연결을 이제 닫고 다시 열어도 되는지. */
  canReopen(): boolean {
    return this.writeFailed && this.dbPath !== null && lowDiskReason(this.dbPath) === null;
  }

  // ---------------------------------------------------------------------------
  // private
  // ---------------------------------------------------------------------------

  private stopWriting(err: unknown): void {
    if (this.writeFailed) return;
    this.writeFailed = true;
    if (this.isClosed()) return; // 미뤄 둔 닫기가 이 표시를 보고 합치지 않는다
    this.state = 'idle';
    this.blockedReason = (this.dbPath && lowDiskReason(this.dbPath)) ?? errorText(err);
    console.warn(`[graph-client] a graph write failed — will reopen the graph when there is room: ${errorText(err)}`);
  }

  private assertWritable(): void {
    if (this.writeFailed) throw new LadybugUnavailableError(this.blockedReason ?? 'a graph write failed');
  }

  private isClosed(): boolean {
    return this.state === 'closed';
  }

  private assertNotClosed(): void {
    if (this.isClosed()) throw new LadybugUnavailableError('graph connection was closed while opening');
  }

  /**
   * 라이브러리는 닫을 때도 WAL 을 본 파일로 합친다. 합칠 것이 없거나 공간이 모자라거나 실패한 CHECKPOINT 의 파일이 남아 있으면 합치지 않고
   *   닫는다 — 합치고 나면 남은 파일이 다음 열기를 막는다(checkpoint-files.ts). 합치지 않은 기록은 다음에 열 때 되살아난다.
   *   쓰기가 실패한 연결(writeFailed)도 합치지 않는다.
   *   메모리에만 있는 기록(hasUnmergedRecovery)은 되살릴 파일이 없으므로 닫을 때 합치게 둔다.
   */
  private keepWalIfUnsafeToMerge(conn: LadybugConnectionHandle | null): void {
    if (!conn?.querySync || !this.dbPath || this.hasUnmergedRecovery) return;
    if (!this.writeFailed && hasWalToMerge(this.dbPath) && hasRoomToCheckpoint(this.dbPath) && !hasFailedCheckpoint(this.dbPath)) {
      getSyncCursor().markMerging();
      return;
    }
    try {
      closeNative(conn.querySync('CALL force_checkpoint_on_close=false'));
    } catch (err) {
      console.warn(`[graph-client] could not turn off checkpoint on close: ${errorText(err)}`);
    }
  }

  /** 네이티브 호출 하나가 끝났다 — 마지막이면 미뤄 둔 닫기를 한다. */
  private nativeCallDone(): void {
    this.inFlight--;
    if (this.inFlight > 0 || !this.closeWhenIdle) return;
    const closeNow = this.closeWhenIdle;
    this.closeWhenIdle = null;
    closeNow();
  }

  /**
   * native query 결과를 Record<string, unknown>[] 로 정규화. fork 마다 형태가 다르므로
   * 알려진 3가지 패턴(배열 직반환 / { rows } / { records }) 을 모두 수용.
   */
  private async normalizeResult(raw: LadybugRawResult): Promise<Record<string, unknown>[]> {
    if (Array.isArray(raw)) return raw as Record<string, unknown>[];
    // raw 는 fork 별 유니온/unknown 이라 프로퍼티 접근 전에 object 가드로 좁힌다.
    if (typeof raw === 'object' && raw !== null) {
      const obj = raw as { rows?: unknown; records?: unknown; getAll?: unknown };
      if (Array.isArray(obj.rows)) return obj.rows as Record<string, unknown>[];
      if (Array.isArray(obj.records)) return obj.records as Record<string, unknown>[];
      if (typeof obj.getAll === 'function') {
        // Ladybug QueryResult.getAll() 은 Promise<Record<string, LbugValue>[]> — async 로 받아야 함.
        const all = await (obj.getAll as () => Promise<unknown> | unknown)();
        if (Array.isArray(all)) return all as Record<string, unknown>[];
      }
    }
    return [];
  }
}

/**
 * 네이티브 객체(QueryResult·Connection·Database)를 지금 닫는다 — 실패는 흡수.
 *
 * 왜: Ladybug 0.16 의 네이티브 객체는 닫지 않으면 GC 가 거둘 때 소멸자에서 닫힌다. 연결을 닫고 같은 경로로 다시 연 뒤
 *   (5.0.0 [다시 시작]) 옛 QueryResult 를 GC 가 거두면, 이미 닫혀 새 연결이 다시 받은 파일 디스크립터를 건드려
 *   새 연결의 WAL 이름 바꾸기·읽기가 실패했다(client-reopen.test.ts). closeSync 를 먼저 쓴다 — async close() 는
 *   던져도 거부된 Promise 가 되어 try/catch 를 빠져나가 처리되지 않은 오류로 남는다.
 */
function closeNative(obj: unknown): void {
  const o = obj as { closeSync?: () => void; close?: () => unknown } | null;
  if (!o || typeof o !== 'object') return;
  try {
    if (typeof o.closeSync === 'function') o.closeSync();
    else if (typeof o.close === 'function') void Promise.resolve(o.close()).catch(() => {});
  } catch {
    /* 이미 닫힘·초기화 중 — 무시 */
  }
}

/** 미뤄 둔 닫기(LadybugClient.close) — 남아 있는 동안 같은 파일을 다시 열지 않는다. */
const pendingCloses = new Set<Promise<void>>();

/** 미뤄 둔 닫기를 이만큼만 기다린다 — 넘으면 여는 쪽이 실패한다. 두 번 열어 파일을 망가뜨리는 것보다 낫다. */
const PENDING_CLOSE_WAIT_MS = 30_000;

/** 지금은 못 열지만 조건이 풀리면 열리는 실패. */
class TemporaryOpenError extends Error {}

function isTemporary(err: unknown): boolean {
  return err instanceof TemporaryOpenError || isPermissionDenied(err);
}

/** 쿼리가 WAL 에 쓰지 못했는지 — 디스크가 찼을 때 난다. CHECKPOINT 직후에는 WAL 이 없어 새로 만들다 실패한다. */
function isWriteFailure(err: unknown): boolean {
  return /Cannot write to file\. path: |Cannot open file .*\.wal: /.test(errorText(err));
}

function resumeInterrupted(dbPath: string): void {
  try {
    if (resumeInterruptedCheckpoint(dbPath)) console.warn('[graph-client] finishing a checkpoint that was interrupted');
  } catch (err) {
    throw new TemporaryOpenError(`could not back up the graph files before finishing an interrupted checkpoint: ${errorText(err)}`);
  }
}

/** 이 프로세스가 옮겨 두고 새로 만들기 시작한 그래프 — 새로 만든 것도 열리지 않으면 되풀이하지 않는다. */
const rebuiltPaths = new Set<string>();

/** 열 수 없는 그래프를 옮겨도 되는지. 남이 쓰고 있지 않다고 확인됐고, 처음이고, 두 벌을 둘 공간이 있을 때만. */
function canRebuild(dbPath: string): boolean {
  if (rebuiltPaths.has(dbPath) || isHeldByOtherProcess(dbPath) !== false) return false;
  if (hasRoomToRebuild(dbPath)) return true;
  console.warn('[graph-client] the graph was not rebuilt — free up some space and restart the graph');
  return false;
}

/** 표시해 둔 폴더로 옮기고 위치를 0 으로 적는다. 실패하면 다음에 열 때 이어서 한다. */
function moveAsideAndReset(dbPath: string): void {
  rebuiltPaths.add(dbPath);
  let movedTo: string | null;
  try {
    movedTo = finishMoveAside(dbPath, getSyncStatePath(), (name) => getSyncCursor().startRebuild(name));
  } catch (err) {
    throw new TemporaryOpenError(`could not move the unreadable graph files: ${errorText(err)}`);
  }
  if (!movedTo) throw new TemporaryOpenError('could not write sync_state.json');
  lastWalRecovery = null; // 옮긴 파일의 이야기라 더는 맞지 않는다
  console.warn(`[graph-client] moved the unreadable graph files to ${movedTo}`);
}

/** export 는 테스트용 — 여는 쪽(open)만 부른다. */
export async function waitForPendingCloses(waitMs: number = PENDING_CLOSE_WAIT_MS): Promise<void> {
  if (pendingCloses.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TemporaryOpenError('previous graph connection is still closing')), waitMs);
  });
  try {
    await Promise.race([Promise.all(pendingCloses), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// =============================================================================
// 글로벌 싱글톤 — 서버가 떠 있는 동안 1개 연결 유지
// =============================================================================

let globalClient: LadybugClient | null = null;

/** 클라이언트 상태 — off: 이 서버는 그래프를 쓰지 않음(enabled.ts), idle: 아직 열지 않음(또는 다시 시작으로 닫힘), ready, failed: 열지 못함(다시 시작 전까지 그대로). */
export interface LadybugClientStatus {
  state: 'off' | 'idle' | 'ready' | 'failed' | 'closed';
  /** 열지 못한 사유 한 줄 — failed 이거나, 디스크 부족처럼 풀리면 열리는 이유로 아직 못 연 때. */
  error: string | null;
  /** 이 서버가 WAL 끝을 버리고 연 적이 있으면 그 기록. */
  walRecovery?: WalRecovery;
}

export interface WalRecovery {
  at: number;
  /** 이 outbox 행 뒤부터 다시 반영한다. sync.cursor 가 최신에 닿기 전까지는 최근 기록이 빠져 있을 수 있다. */
  resyncFrom: number;
  /** 열기를 막아 이름을 바꿔 치운 WAL(setAsideWal) */
  movedTo?: string[];
}
let lastWalRecovery: WalRecovery | null = null;

/** 오류를 한 줄로 — 스택 없이. LadybugUnavailableError 가 감싼 원인이 있으면 그 사유. */
function errorText(err: unknown): string {
  const inner = err instanceof LadybugUnavailableError && err.cause ? err.cause : err;
  const msg = inner instanceof Error ? inner.message : String(inner);
  return msg.split('\n', 1)[0].slice(0, 300);
}

/** 지금 클라이언트 상태 — 연결을 시도하지 않는다(native import 를 일으키지 않음). */
export function getLadybugClientStatus(): LadybugClientStatus {
  if (!GRAPH_ENABLED) return { state: 'off', error: null };
  const status = globalClient ? globalClient.status() : { state: 'idle' as const, error: null };
  return lastWalRecovery ? { ...status, walRecovery: lastWalRecovery } : status;
}

/**
 * 싱글톤 반환. 첫 호출에서 connect() 가 실행되며, 실패하면 throw 후 다음 호출은 즉시
 * fail. mode='off' 인 경우 호출자가 본 함수를 부르지 않아야 — 호출 자체가 native
 * import 를 유발한다.
 *
 * 여는 도중 closeLadybugClient() 가 불리면 LadybugUnavailableError 를 던진다 — 닫힌 연결을 돌려주지 않는다.
 */
export async function getLadybugClient(): Promise<LadybugClient> {
  if (!GRAPH_ENABLED) throw new LadybugUnavailableError('the graph is not used in this build');
  if (globalClient?.canReopen()) closeLadybugClient();
  const client = (globalClient ??= new LadybugClient());
  if (client.isReady()) return client;
  // 이전 실패 인스턴스가 캐시되어 있으면 즉시 같은 에러로 거절 — 무한 retry 방지.
  await client.connect();
  if (!client.isReady()) throw new LadybugUnavailableError('graph connection was closed while opening');
  return client;
}

/** 서버 shutdown 시 호출. 멱등. */
export function closeLadybugClient(): void {
  if (globalClient) {
    globalClient.close();
    globalClient = null;
  }
}
