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
 *   - native module 은 `await import('@ladybugdb/core')` 로 로드하므로 패키지가 install
 *     안 되어 있어도 본 파일이 *import 자체에서* 깨지지 않음 — 그때는 connect() 가 실패하고
 *     회로 차단기가 OPEN 으로 바뀌어 SQLite 로 폴백한다(그래프는 항상 켜짐, 모드 게이트 없음).
 *   - `closeLadybugClient()` 는 멱등 — server shutdown hook 에서 안전하게 호출 가능.
 *
 * @see ${CLAUDE_PROJECT_DIR}/.claude/.tmp/plans/spyglass/graph-db-research/02-electron-runtime.md
 *   §2 Bun ↔ Ladybug 호환성 — exit segfault 등 잠재 위험은 회로 차단기로 격리.
 */

import { existsSync, statSync, chmodSync } from 'node:fs';
import { getGraphDir, getGraphDbPath } from './runtime/paths';
import { getCircuitBreaker } from './runtime/circuit-breaker';
import { applySchema, SchemaMismatchError } from './schema/apply';
import type {
  LadybugNativeModule,
  LadybugDatabaseHandle,
  LadybugConnectionHandle,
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
  private state: 'idle' | 'ready' | 'failed' | 'closed' = 'idle';
  private lastError: unknown = null;

  /**
   * Ladybug native binding 로드 + DB 파일 open + 스키마 idempotent 적용.
   * 한 번 실패하면 state='failed' 로 굳히고 재시도하지 않음 (서버 재기동 필요).
   * 호출은 `getLadybugClient()` 안에서만 일어나므로 외부에서 직접 부를 일 없음.
   */
  async connect(): Promise<void> {
    if (this.state === 'ready') return;
    if (this.state === 'failed') {
      throw new LadybugUnavailableError('client previously failed to initialize', this.lastError);
    }

    try {
      // 디렉토리 보장 — paths 모듈이 자동 생성 + README 작성.
      getGraphDir();

      // Lazy native import — 본 줄에서만 @ladybugdb/core 가 평가된다.
      // 패키지가 install 되지 않은 경우 ERR_MODULE_NOT_FOUND 가 발생하고 catch 분기로 진입.
      // 메타 패키지 이름이 확정되기 전까지는 fork에 맞춰 조정 (TODO: install 후 lockfile 확인).
      const mod: LadybugNativeModule = await import(/* @vite-ignore */ '@ladybugdb/core' as string);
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

      this.dbHandle = new DatabaseCtor(dbPath);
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

      this.state = 'ready';
    } catch (err) {
      // 연 핸들은 닫는다 — 열기 도중 closeLadybugClient 가 불리면 이 인스턴스는 버려진 채 Database 를 잡고 남았다.
      closeNative(this.connHandle);
      closeNative(this.dbHandle);
      this.connHandle = null;
      this.dbHandle = null;
      this.lastError = err;
      this.state = 'failed';
      // 첫 실패 사유는 여기서 한 번만 남긴다 — 이후 호출은 위 'failed' 가드에서 "previously failed" 로만 거절돼
      //   사유가 로그 어디에도 없었다(P2). 다시 시작(closeLadybugClient)하면 새 인스턴스라 다시 한 번 남는다.
      console.warn(`[graph-client] initialization failed — graph unreadable until restart: ${errorText(err)}`);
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
    if (!this.connHandle) {
      throw new LadybugUnavailableError(`connection not established (state=${this.state})`, this.lastError);
    }
    const emptyList = Object.entries(params ?? {}).find(([, value]) => Array.isArray(value) && value.length === 0);
    if (emptyList) throw new LadybugUnavailableError(`empty list parameter: ${emptyList[0]}`);
    const started = Date.now();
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
        const stmt = await this.connHandle.prepare(cypher);
        raw = await this.connHandle.execute(stmt, params);
      } else {
        raw = await this.connHandle.query(cypher);
      }
      let rows: Record<string, unknown>[];
      try {
        rows = await this.normalizeResult(raw);
      } finally {
        closeNative(raw); // 읽었으면 바로 닫는다 — 연결을 닫은 뒤 GC 가 거두게 두지 않는다(closeNative 주석)
      }
      return { rows, durationMs: Date.now() - started };
    } catch (err) {
      getCircuitBreaker().recordFailure(err);
      throw new LadybugUnavailableError(
        `Cypher query failed: ${err instanceof Error ? err.message : String(err)}`,
        err,
      );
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

  /** 연결 종료 — 멱등. server shutdown hook 에서 호출. */
  close(): void {
    if (this.state === 'closed') return;
    closeNative(this.connHandle);
    closeNative(this.dbHandle);
    this.connHandle = null;
    this.dbHandle = null;
    this.native = null;
    this.state = 'closed';
  }

  /** 현재 상태 — sync worker / API 라우터가 ready 여부 확인용. */
  isReady(): boolean {
    return this.state === 'ready';
  }

  /** 상태와 마지막 오류(한 줄) — /api/graph/status·설정 진단·/api/status 가 "읽지 못함" 을 알리는 근거. */
  status(): LadybugClientStatus {
    return { state: this.state, error: this.state === 'failed' ? errorText(this.lastError) : null };
  }

  // ---------------------------------------------------------------------------
  // private
  // ---------------------------------------------------------------------------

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

// =============================================================================
// 글로벌 싱글톤 — 서버가 떠 있는 동안 1개 연결 유지
// =============================================================================

let globalClient: LadybugClient | null = null;

/** 클라이언트 상태 — idle: 아직 열지 않음(또는 다시 시작으로 닫힘), ready, failed: 열지 못함(다시 시작 전까지 그대로). */
export interface LadybugClientStatus {
  state: 'idle' | 'ready' | 'failed' | 'closed';
  /** failed 일 때 사유 한 줄. */
  error: string | null;
}

/** 오류를 한 줄로 — 스택 없이. LadybugUnavailableError 가 감싼 원인이 있으면 그 사유. */
function errorText(err: unknown): string {
  const inner = err instanceof LadybugUnavailableError && err.cause ? err.cause : err;
  const msg = inner instanceof Error ? inner.message : String(inner);
  return msg.split('\n', 1)[0].slice(0, 300);
}

/** 지금 클라이언트 상태 — 연결을 시도하지 않는다(native import 를 일으키지 않음). */
export function getLadybugClientStatus(): LadybugClientStatus {
  return globalClient ? globalClient.status() : { state: 'idle', error: null };
}

/**
 * 싱글톤 반환. 첫 호출에서 connect() 가 실행되며, 실패하면 throw 후 다음 호출은 즉시
 * fail. mode='off' 인 경우 호출자가 본 함수를 부르지 않아야 — 호출 자체가 native
 * import 를 유발한다.
 */
export async function getLadybugClient(): Promise<LadybugClient> {
  if (!globalClient) {
    globalClient = new LadybugClient();
    await globalClient.connect();
  } else if (!globalClient.isReady()) {
    // 이전 실패 인스턴스가 캐시되어 있으면 즉시 같은 에러로 거절 — 무한 retry 방지.
    await globalClient.connect();
  }
  return globalClient;
}

/** 서버 shutdown 시 호출. 멱등. */
export function closeLadybugClient(): void {
  if (globalClient) {
    globalClient.close();
    globalClient = null;
  }
}
