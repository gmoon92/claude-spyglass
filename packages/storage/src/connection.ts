/**
 * SQLite Database Connection Manager
 *
 * @description WAL 모드 설정 및 연결 풀 관리
 * @see docs/planning/03-adr.md - ADR-002
 */

import type { Database } from 'bun:sqlite';
import { WAL_MODE_PRAGMAS } from './schema';
import { runMigrations } from './migrator';
import { assertLiveDataAllowed } from './runtime/live-data-guard';
import { openForWrite } from './runtime/open-for-write';
import { setting } from '@spyglass/types';
import fs from 'fs';

// =============================================================================
// 설정 상수
// =============================================================================

/** 기본 데이터베이스 경로 — 서버(runtime/config DB_PATH)와 같은 설정을 본다. */
const DEFAULT_DB_PATH = setting('SPYGLASS_DB_PATH') || `${process.env.HOME || process.env.USERPROFILE}/.spyglass/spyglass.db`;

// =============================================================================
// 연결 설정 옵션
// =============================================================================

/**
 * 데이터베이스 연결 옵션
 */
export interface ConnectionOptions {
  /** 데이터베이스 파일 경로 */
  dbPath?: string;
  /** WAL 모드 활성화 여부 */
  walMode?: boolean;
  /** 초기 스키마 자동 생성 여부 */
  autoInit?: boolean;
  /** 디버그 로깅 활성화 */
  debug?: boolean;
}

/** 기본 옵션 */
const DEFAULT_OPTIONS: Required<ConnectionOptions> = {
  dbPath: DEFAULT_DB_PATH,
  walMode: true,
  autoInit: true,
  debug: false,
};

// =============================================================================
// Database 클래스 확장
// =============================================================================

/**
 * spyglass 전용 Database 인스턴스
 */
/**
 * 생성된 모든 인스턴스를 추적해 `closeDatabase()` 호출 시 일괄 정리한다.
 * 테스트 fixture가 `new SpyglassDatabase(...)`로 직접 인스턴스를 만들고 closeDatabase()를
 * 호출하는 패턴에서, globalInstance 외 인스턴스가 미닫힘 상태로 남아 -wal/-shm 잔존
 * → 다음 같은 경로 재오픈 시 disk I/O error를 일으키는 문제를 차단.
 */
const trackedInstances = new Set<SpyglassDatabase>();

export class SpyglassDatabase {
  private db: Database;
  private options: Required<ConnectionOptions>;
  private closed: boolean = false;

  constructor(options: ConnectionOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    assertLiveDataAllowed(this.options.dbPath, import.meta.dir);

    // 디렉토리 생성
    const dbDir = this.options.dbPath.substring(0, this.options.dbPath.lastIndexOf('/'));
    this.ensureDirectory(dbDir);

    // 데이터베이스 연결 + WAL 모드 설정
    this.db = openForWrite(this.options.dbPath, this.options.walMode ? (db) => this.enableWalMode(db) : undefined);

    // 스키마 초기화
    if (this.options.autoInit) {
      this.initializeSchema();
    }

    // 파일 권한 강화 (스키마 초기화 후)
    this.applyFilePermissions();

    trackedInstances.add(this);

    if (this.options.debug) {
      console.log(`[SpyglassDB] Connected: ${this.options.dbPath}`);
    }
  }

  /** 파일 권한 강화 (chmod) */
  private applyFilePermissions(): void {
    try {
      // DB 파일이 존재해야만 권한 변경 가능
      if (!fs.existsSync(this.options.dbPath)) {
        return;
      }

      // DB 파일 권한: 600 (소유자만 읽기/쓰기)
      const dbDir = this.options.dbPath.substring(0, this.options.dbPath.lastIndexOf('/'));

      try {
        fs.chmodSync(this.options.dbPath, 0o600);
      } catch (error) {
        // 개별 파일 권한 변경 실패는 무시 (발생 가능: /tmp, readonly fs 등)
        if (this.options.debug) {
          console.warn(`[SpyglassDB] Could not chmod DB file: ${error}`);
        }
      }

      // 상위 디렉토리 권한: 700 (소유자만 접근)
      try {
        fs.chmodSync(dbDir, 0o700);
      } catch (error) {
        // 디렉토리 권한 변경 실패도 무시 (발생 가능: /tmp, readonly fs 등)
        if (this.options.debug) {
          console.warn(`[SpyglassDB] Could not chmod DB dir: ${error}`);
        }
      }

      if (this.options.debug) {
        console.log(`[SpyglassDB] Attempted to apply file permissions: ${this.options.dbPath} (600), ${dbDir} (700)`);
      }
    } catch (error) {
      // 예기치 않은 에러는 경고만 하고 진행
      console.warn(`[SpyglassDB] Warning: Failed to set file permissions: ${error}`);
    }
  }

  /** 디렉토리 생성 */
  private ensureDirectory(dir: string): void {
    // dbPath 에 '/' 가 없으면(상대 파일명) dir 은 빈 문자열 — mkdir 대상 없음(cwd 사용).
    if (!dir) return;
    // mkdirSync({recursive:true}) 는 이미 존재하면 no-op(throw 없음), 중간 경로까지 한 번에 생성.
    //   (이전 구현은 `Bun.file(dir).exists` 가 프로퍼티가 아닌 *메서드* 라 항상 truthy → mkdir 미진입.
    //    로컬은 ~/.spyglass 가 우연히 존재해 통과했으나 CI 클린 HOME 에선 'unable to open database file'
    //    로 실패하던 잠재 버그. 디렉토리 보장을 단일 표준 호출로 결정론화.)
    require('fs').mkdirSync(dir, { recursive: true });
  }

  /** WAL 모드 활성화 */
  private enableWalMode(db: Database): void {
    const pragmas = WAL_MODE_PRAGMAS
      .replace(/--[^\n]*/g, '')
      .split(';')
      .map(p => p.trim())
      .filter(p => p.length > 0);

    for (const pragma of pragmas) {
      db.run(pragma);
    }

    if (this.options.debug) {
      // WAL 모드 확인
      const result = db.query("PRAGMA journal_mode;").get() as { journal_mode: string };
      console.log(`[SpyglassDB] Journal mode: ${result?.journal_mode}`);
    }
  }

  /** 멀티 스테이트먼트 SQL 실행 (라인 주석 제거 후 세미콜론 분리) */
  private execMulti(sql: string): void {
    const stmts = sql
      .replace(/--[^\n]*/g, '')
      .split(';')
      .map(s => s.trim())
      .filter(s => s.length > 0);
    for (const stmt of stmts) {
      this.db.prepare(stmt).run();
    }
  }

  /** 스키마 초기화 */
  private initializeSchema(): void {
    // 파일 기반 마이그레이션 로더로 위임
    // 빈 DB면 001-init.sql부터 시작하여 모든 마이그레이션 실행
    // 기존 DB면 현재 버전보다 높은 마이그레이션만 실행 (자동 스킵)
    runMigrations(this.db, this.options.debug);
  }

  /** 원본 Database 인스턴스 반환 */
  get instance(): Database {
    return this.db;
  }

  /** 원본 Database 인스턴스 반환 (메서드 형식) */
  getDb(): Database {
    return this.db;
  }

  /** 연결 종료 (멱등) */
  close(): void {
    if (this.closed) return;
    // close 전에 WAL을 main DB로 강제 체크포인트하여 -wal/-shm 잔존이 다음 같은 경로
    // 재오픈을 깨뜨리는 disk I/O error를 차단한다 (특히 테스트 fixture가 unlink만 하는 경우).
    try {
      this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE);').run();
    } catch {
      // 이미 닫혔거나 WAL 모드 아니면 무시
    }
    this.db.close();
    this.closed = true;
    trackedInstances.delete(this);
    if (this.options.debug) {
      console.log(`[SpyglassDB] Closed: ${this.options.dbPath}`);
    }
  }

  /** WAL 체크포인트 수행 */
  checkpoint(): void {
    this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE);').run();
  }

  /** 데이터베이스 상태 정보 — close 후 호출해도 안전 (isOpen:false 반환) */
  getStatus(): DatabaseStatus {
    if (this.closed) {
      return {
        path: this.options.dbPath,
        journalMode: 'closed',
        walSize: 0,
        isOpen: false,
      };
    }
    const journalMode = this.db.query("PRAGMA journal_mode;").get() as { journal_mode: string };
    const walSize = this.db.query("PRAGMA wal_checkpoint;").get() as
      | { busy: number; log: number; checkpointed: number }
      | undefined;

    return {
      path: this.options.dbPath,
      journalMode: journalMode?.journal_mode || 'unknown',
      walSize: walSize?.log || 0,
      isOpen: true,
    };
  }
}

/**
 * 데이터베이스 상태 정보
 */
export interface DatabaseStatus {
  path: string;
  journalMode: string;
  walSize: number;
  isOpen: boolean;
}

// =============================================================================
// 싱글톤 연결 관리자
// =============================================================================

/** 싱글톤 인스턴스 */
let globalInstance: SpyglassDatabase | null = null;

/**
 * 데이터베이스 인스턴스 가져오기 (싱글톤)
 */
export function getDatabase(options?: ConnectionOptions): SpyglassDatabase {
  if (!globalInstance) {
    globalInstance = new SpyglassDatabase(options);
  }
  return globalInstance;
}

/** 이미 열려 있는 싱글톤. 없으면 열지 않고 null — 상태 조회처럼 DB 를 만들거나 마이그레이션을 돌리면 안 되는 곳에서 쓴다. */
export function getOpenDatabase(): SpyglassDatabase | null {
  return globalInstance;
}

/**
 * 데이터베이스 연결 종료. globalInstance뿐 아니라 직접 `new`로 만든 모든 인스턴스도 정리.
 */
export function closeDatabase(): void {
  if (globalInstance) {
    globalInstance.close();
    globalInstance = null;
  }
  for (const instance of [...trackedInstances]) {
    instance.close();
  }
}

/**
 * 연결 재설정 (테스트용)
 */
export function resetDatabase(options?: ConnectionOptions): SpyglassDatabase {
  closeDatabase();
  return getDatabase(options);
}

// =============================================================================
// 유틸리티 함수
// =============================================================================

/**
 * 데이터베이스 파일 경로 반환
 */
export function getDefaultDbPath(): string {
  return DEFAULT_DB_PATH;
}

/**
 * 데이터베이스 존재 여부 확인
 */
export function databaseExists(dbPath?: string): boolean {
  const path = dbPath || DEFAULT_DB_PATH;
  try {
    const fs = require('fs');
    return fs.existsSync(path);
  } catch {
    return false;
  }
}
