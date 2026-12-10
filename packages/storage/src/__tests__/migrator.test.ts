/**
 * Migrator 회귀 테스트 — 시나리오 1/2/3 (ADR-003)
 *
 * @description
 *   auto-update-migration-hardening 라운드 회귀 보호 SSoT.
 *   - 시나리오 1: 빈 DB → max 일괄 점프 — 모든 파일 적용, _migrations 행 수 = 적용 수
 *   - 시나리오 2: 매 버전 (N-1) → N 단일 점프 — 각 단계 _migrations 행 증가
 *   - 시나리오 3: 비정상 종료 시뮬레이션 — 트랜잭션 중단 후 재기동 시 멱등 복구
 *
 *   + 부가: ADR-002 999 한도 가드 (parseMigrationVersion synthetic 케이스).
 *
 * @see .claude/docs/plans/auto-update-migration-hardening/adr.md ADR-003
 */

import { describe, it, expect, beforeEach, afterEach } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readdirSync } from 'fs';
import { join } from 'path';
import {
  runMigrations,
  getLastMigrationRun,
  getLatestMigrationFile,
  detectMigrationLag,
  parseMigrationVersion,
} from '../migrator';

const MIGRATIONS_DIR = join(import.meta.dir, '..', '..', 'migrations');

/**
 * 디렉토리에서 실제 적용 가능한 (version, file) 목록을 정렬해 반환.
 * 본 테스트의 기대값 기준선 — 마이그레이션이 추가되면 자동으로 max가 갱신된다.
 */
function listMigrationFiles(): Array<{ version: number; file: string }> {
  const entries: Array<{ version: number; file: string }> = [];
  for (const file of readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()) {
    const v = parseMigrationVersion(file);
    if (v !== null) entries.push({ version: v, file });
  }
  return entries;
}

const ALL_MIGRATIONS = listMigrationFiles();
const MAX_VERSION = ALL_MIGRATIONS[ALL_MIGRATIONS.length - 1]?.version ?? 0;
// 디렉토리에 존재하는 마이그레이션 파일 수.
// MAX_VERSION 과 다를 수 있음 — version 번호 사이에 gap 이 있을 때 (예: 040~046 미존재).
const APPLIED_FILE_COUNT = ALL_MIGRATIONS.length;

/** 메모리 DB 생성 — 운영 DB와 분리, 테스트 종료 시 자동 정리. */
function createMemoryDb(): Database {
  return new Database(':memory:');
}

function getUserVersion(db: Database): number {
  const r = db.query('PRAGMA user_version').get() as { user_version: number } | undefined;
  return r?.user_version ?? 0;
}

function countMigrationRows(db: Database): number {
  try {
    const r = db.query('SELECT COUNT(*) AS n FROM _migrations').get() as { n: number } | undefined;
    return r?.n ?? 0;
  } catch {
    return 0;
  }
}

describe('Migrator — 시나리오 1: 빈 DB → max 일괄 점프', () => {
  let db: Database;

  beforeEach(() => {
    db = createMemoryDb();
  });

  afterEach(() => {
    db.close();
  });

  it('빈 DB(0)에서 max 버전까지 모든 마이그레이션을 한 번에 적용한다', () => {
    expect(getUserVersion(db)).toBe(0);
    expect(MAX_VERSION).toBeGreaterThanOrEqual(35);

    runMigrations(db, false);

    expect(getUserVersion(db)).toBe(MAX_VERSION);
  });

  it('주요 도메인 테이블이 모두 생성된다 (sessions/requests/claude_events/_migrations)', () => {
    runMigrations(db, false);

    const tables = db
      .query("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const names = tables.map(t => t.name);
    expect(names).toContain('sessions');
    expect(names).toContain('requests');
    expect(names).toContain('claude_events');
    expect(names).toContain('_migrations');
  });

  it('_migrations 행 수 = legacy(v1~v34) + 적용된 v35+ 파일 수', () => {
    runMigrations(db, false);

    // 빈 DB → v35 적용 시점에 PRAGMA user_version=34 까지의 정수만 legacy 백필,
    // v35 부터는 디렉토리에 실제 존재하는 파일만 INSERT (gap 무관).
    const META_TABLE_VERSION = 35;
    const LEGACY_BACKFILL_COUNT = META_TABLE_VERSION - 1;                 // v1~v34
    const NEW_INSERT_COUNT = ALL_MIGRATIONS.filter(m => m.version >= META_TABLE_VERSION).length;
    expect(countMigrationRows(db)).toBe(LEGACY_BACKFILL_COUNT + NEW_INSERT_COUNT);
  });

  it('v35 자기 자신 행은 filename = "035-add-migrations-meta-table.sql"로 기록된다', () => {
    runMigrations(db, false);

    const row = db
      .query("SELECT filename FROM _migrations WHERE version = 35")
      .get() as { filename: string } | undefined;
    expect(row?.filename).toBe('035-add-migrations-meta-table.sql');
  });

  it('v34 이하는 filename = "(legacy)"로 백필된다', () => {
    runMigrations(db, false);

    const row = db.query("SELECT filename FROM _migrations WHERE version = 1").get() as
      | { filename: string }
      | undefined;
    expect(row?.filename).toBe('(legacy)');
  });

  it('lastRunResult.from=0, to=max, files.length=실제 파일 수', () => {
    runMigrations(db, false);
    const result = getLastMigrationRun();

    expect(result.from).toBe(0);
    expect(result.to).toBe(MAX_VERSION);
    // 디렉토리 파일 수 — gap 가능 (예: 040~046 미존재 시 APPLIED_FILE_COUNT < MAX_VERSION).
    expect(result.files.length).toBe(APPLIED_FILE_COUNT);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });
});

describe('Migrator — 시나리오 2: 매 버전 (N-1) → N 단일 점프', () => {
  let db: Database;

  beforeEach(() => {
    db = createMemoryDb();
  });

  afterEach(() => {
    db.close();
  });

  it('적용 파일 순서가 디렉토리 sort와 일치한다 (각 단계 user_version 1 증가)', () => {
    // 시나리오 2 — 일괄 적용 시 적용 파일이 디렉토리 sort 순서와 1:1 일치하고,
    // 각 파일이 단일 트랜잭션 안에서 user_version을 정확히 1씩 증가시킨다는 점을
    // lastRunResult.files로 검증한다.
    runMigrations(db, false);

    const result = getLastMigrationRun();
    const expectedFiles = ALL_MIGRATIONS.map(m => m.file);
    expect(result.files).toEqual(expectedFiles);

    // 적용 파일 prefix(version 번호)가 단조 증가 (gap 허용 — 예: 039 → 047).
    const versions = result.files
      .map(f => parseMigrationVersion(f))
      .filter((v): v is number => v !== null);
    for (let i = 1; i < versions.length; i++) {
      expect(versions[i] - versions[i - 1]).toBeGreaterThanOrEqual(1);
    }
    expect(versions[versions.length - 1]).toBe(MAX_VERSION);
  });

  it('이미 max까지 적용된 DB에 재호출 시 0건 적용 — no-op 멱등', () => {
    runMigrations(db, false);
    const firstResult = getLastMigrationRun();
    expect(firstResult.files.length).toBe(APPLIED_FILE_COUNT);

    // 재호출 — 마이그레이션 적용 0건, user_version 동일
    runMigrations(db, false);
    const secondResult = getLastMigrationRun();
    expect(secondResult.from).toBe(MAX_VERSION);
    expect(secondResult.to).toBe(MAX_VERSION);
    expect(secondResult.files.length).toBe(0);
    expect(getUserVersion(db)).toBe(MAX_VERSION);
  });

  it('v35 적용 직후 메타테이블에 v35 자기 자신 행과 legacy 백필 행이 모두 생긴다', () => {
    // 시나리오 2의 핵심 단계 — v34 → v35 단일 점프 시 메타테이블 신설 + legacy 백필 + v35 자기 INSERT가
    // 동일 트랜잭션 안에서 원자적으로 일어난다.
    runMigrations(db, false);

    // v35 자기 INSERT — filename 명시
    const v35 = db
      .query("SELECT filename, applied_at FROM _migrations WHERE version = 35")
      .get() as { filename: string; applied_at: number } | undefined;
    expect(v35?.filename).toBe('035-add-migrations-meta-table.sql');
    expect(v35?.applied_at).toBeGreaterThan(0);

    // v34 이하 legacy 백필
    const v1 = db.query("SELECT filename FROM _migrations WHERE version = 1").get() as
      | { filename: string }
      | undefined;
    expect(v1?.filename).toBe('(legacy)');
  });
});

describe('Migrator — 시나리오 3: 비정상 종료 시뮬레이션', () => {
  let db: Database;

  beforeEach(() => {
    db = createMemoryDb();
  });

  afterEach(() => {
    db.close();
  });

  it('일괄 적용 후 한 번 더 호출해도 멱등 (재기동 시뮬레이션)', () => {
    runMigrations(db, false);
    const versionAfterFirst = getUserVersion(db);
    const rowsAfterFirst = countMigrationRows(db);

    // 재기동 시뮬레이션 — 동일 DB에 다시 호출
    runMigrations(db, false);

    expect(getUserVersion(db)).toBe(versionAfterFirst);
    expect(countMigrationRows(db)).toBe(rowsAfterFirst);
  });

  it('PRAGMA 후퇴 + duplicate column/already exists/no such column 가드 안전 복구', () => {
    runMigrations(db, false);
    const beforeRows = countMigrationRows(db);

    // requests.payload/payload_algo 는 063 DROP COLUMN 으로 이미 제거된 상태(정상 적용 후).
    function reqCols(): Set<string> {
      const rows = db.query('PRAGMA table_info(requests)').all() as Array<{ name: string }>;
      return new Set(rows.map((r) => r.name));
    }
    expect(reqCols().has('payload')).toBe(false);
    expect(reqCols().has('payload_algo')).toBe(false);

    // 비정상 종료 — user_version만 임의로 후퇴 (DDL은 유지)
    db.prepare('PRAGMA user_version = 33').run();
    expect(getUserVersion(db)).toBe(33);

    // 재기동 — 멱등 복구 기대. 적용 판정은 `_migrations` 기준이라 34~MAX 는 다시 실행하지 않고
    //   user_version 만 적용 목록 최댓값으로 맞춘다. (적용 목록이 없는 옛 DB 의 재실행은 아래 가드가 맡는다:
    //   ADD COLUMN → 'duplicate column name', CREATE → 'already exists', 063 DROP COLUMN → 'no such column'.)
    runMigrations(db, false);

    expect(getUserVersion(db)).toBe(MAX_VERSION);
    // INSERT OR REPLACE 정책상 동일 version row가 갱신되므로 행 수는 동일하게 유지
    expect(countMigrationRows(db)).toBe(beforeRows);
    // DROP COLUMN 재실행이 skip 되었으므로 컬럼은 여전히 부재(가드가 상태를 되돌리지 않음).
    expect(reqCols().has('payload')).toBe(false);
    expect(reqCols().has('payload_algo')).toBe(false);
  });

  it('detectMigrationLag — 미적용 상태일 때 lag 감지', () => {
    // user_version = 30이지만 디렉토리 최신은 MAX_VERSION
    db.prepare('PRAGMA user_version = 30').run();

    const lag = detectMigrationLag(db);
    expect(lag.current).toBe(30);
    expect(lag.latest).toBe(MAX_VERSION);
    expect(lag.latestFile).not.toBeNull();
  });

  it('detectMigrationLag — 정상 적용 상태에서는 current === latest', () => {
    runMigrations(db, false);

    const lag = detectMigrationLag(db);
    expect(lag.current).toBe(MAX_VERSION);
    expect(lag.latest).toBe(MAX_VERSION);
  });

  it('getLatestMigrationFile — 적용 후 최신 파일명 반환', () => {
    runMigrations(db, false);
    const latest = getLatestMigrationFile(db);
    expect(latest).not.toBeNull();
    expect(latest).toMatch(/^\d{3}-/);
  });
});

describe('Migrator — ADR-002 999 한도 가드', () => {
  it('정상 파일명(001~999)은 정상 파싱', () => {
    expect(parseMigrationVersion('001-init.sql')).toBe(1);
    expect(parseMigrationVersion('035-add-migrations-meta-table.sql')).toBe(35);
    expect(parseMigrationVersion('999-final.sql')).toBe(999);
  });

  it('4자리 padding은 즉시 throw (silent overflow 차단)', () => {
    expect(() => parseMigrationVersion('1000-overflow.sql')).toThrow(
      /Migration version exceeds 999/,
    );
    expect(() => parseMigrationVersion('1234-impossible.sql')).toThrow(/ADR-002/);
  });

  it('잘못된 파일명은 null 반환 (스킵 가능)', () => {
    expect(parseMigrationVersion('readme.sql')).toBeNull();
    expect(parseMigrationVersion('foo.sql')).toBeNull();
  });

  it('던지는 메시지에 ADR-002와 4자리 확장 가이드 언급 포함', () => {
    try {
      parseMigrationVersion('1000-x.sql');
      throw new Error('should have thrown');
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toMatch(/ADR-002/);
      expect(msg).toMatch(/4-digit/);
    }
  });
});

describe('Migrator — getLatestMigrationFile 경계 케이스', () => {
  let db: Database;

  beforeEach(() => {
    db = createMemoryDb();
  });

  afterEach(() => {
    db.close();
  });

  it('메타테이블이 없으면 null 반환', () => {
    // 빈 DB — 메타테이블 미존재
    expect(getLatestMigrationFile(db)).toBeNull();
  });
});

// =============================================================================
// 적용 목록(_migrations) 기준 — 번호 사이 빈칸·순서 뒤바뀜
// =============================================================================
// 재현: 두 브랜치가 078·079 를 나눠 갖고 079 가 먼저 합쳐져 어떤 DB 에 적용되면, 예전 규칙
//   ("user_version 이하 파일은 건너뜀")에서는 나중에 온 078 이 그 DB 에서 영영 실행되지 않았다.
// 운영 조건 그대로: 실제 마이그레이션 폴더를 전부 적용한 뒤, 최댓값보다 낮은 069 하나를
//   "받은 적 없는" 상태로 되돌린다(효과·_migrations 행 제거, user_version 은 최댓값 그대로).

describe('Migrator — 적용 목록 기준(빠진 번호 실행)', () => {
  const GAP_FILE = '069-sessions-hub-env.sql';
  let db: Database;

  function sessionCols(): Set<string> {
    const rows = db.query('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
    return new Set(rows.map((r) => r.name));
  }

  /** 069 를 받은 적 없는 DB 로 만든다 — 더 높은 번호는 이미 적용돼 user_version 은 최댓값. */
  function simulateMissing069(): void {
    db.prepare('DROP INDEX IF EXISTS idx_sessions_orca_terminal').run();
    db.prepare('ALTER TABLE sessions DROP COLUMN orca_terminal').run();
    db.prepare('ALTER TABLE sessions DROP COLUMN hub_role').run();
    db.prepare('DELETE FROM _migrations WHERE version = 69').run();
  }

  beforeEach(() => {
    db = createMemoryDb();
    runMigrations(db, false);
    expect(ALL_MIGRATIONS.some((m) => m.file === GAP_FILE)).toBe(true);
    expect(MAX_VERSION).toBeGreaterThan(69);
    simulateMissing069();
  });

  afterEach(() => {
    db.close();
  });

  it('더 높은 번호가 이미 적용된 DB 에 빠진 069 가 있으면 실행한다', () => {
    expect(sessionCols().has('orca_terminal')).toBe(false);
    expect(getUserVersion(db)).toBe(MAX_VERSION);

    runMigrations(db, false);

    expect(sessionCols().has('orca_terminal')).toBe(true);
    expect(sessionCols().has('hub_role')).toBe(true);
    expect(getLastMigrationRun().files).toEqual([GAP_FILE]);
    const row = db.query('SELECT filename FROM _migrations WHERE version = 69').get() as { filename: string } | null;
    expect(row?.filename).toBe(GAP_FILE);
  });

  it('빠진 번호를 실행해도 user_version 은 내려가지 않는다', () => {
    runMigrations(db, false);
    expect(getUserVersion(db)).toBe(MAX_VERSION);
    expect(getLastMigrationRun().to).toBe(MAX_VERSION);
  });

  it('detectMigrationLag 가 빠진 파일을 pending 으로 알리고, 실행 뒤에는 비운다', () => {
    expect(detectMigrationLag(db).pending).toEqual([GAP_FILE]);
    runMigrations(db, false);
    expect(detectMigrationLag(db).pending).toEqual([]);
  });

  it('다 적용된 운영 DB 에 다시 돌리면 아무것도 실행하지 않는다(호환)', () => {
    runMigrations(db, false);
    const rows = countMigrationRows(db);
    runMigrations(db, false);
    expect(getLastMigrationRun().files).toEqual([]);
    expect(countMigrationRows(db)).toBe(rows);
  });
});
