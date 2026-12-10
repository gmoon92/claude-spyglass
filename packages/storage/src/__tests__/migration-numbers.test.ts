/**
 * migration-numbers.test.ts — 마이그레이션 번호 CI 가드.
 *
 * 왜 있나:
 *   여러 작업자가 브랜치마다 마이그레이션을 만들면 같은 번호(078-a·078-b)가 생길 수 있다.
 *   migrator 는 적용 목록(_migrations)을 번호로 기록하므로(version PRIMARY KEY), 같은 번호 둘은
 *   같은 실행에서 둘 다 돌고 행은 뒤 파일 이름으로 덮인다 — 다음 부팅부터는 둘 다 적용된 것으로 보여
 *   한쪽이 빠져도 알 수 없다. 부팅에서 막으면 앱이 켜지지 않으므로 합치기 전에 테스트에서 막는다.
 *
 * 규칙:
 *   - 같은 번호 접두가 둘 이상이면 실패. 실패 문구에 겹친 파일 이름을 보인다.
 *   - 번호가 빠진 곳(구멍)은 실패하지 않는다. 이미 알려진 구멍(KNOWN_GAPS)이 아닌 새 구멍만 경고한다
 *     — migrator 는 구멍이 있어도 동작하고(적용 목록 기준), 번호를 받아 둔 작업이 아직 안 합쳐졌을 수 있다.
 *
 * @see packages/storage/src/migrator.ts runMigrations·isApplied
 */

import { describe, expect, it } from 'bun:test';
import { readdirSync } from 'fs';
import { join } from 'path';
import { parseMigrationVersion } from '../migrator';

const MIGRATIONS_DIR = join(import.meta.dir, '..', '..', 'migrations');

/** 예전부터 비어 있는 번호 — 파일이 지워졌거나 번호만 건너뛴 곳. 여기 없는 구멍만 경고한다. */
const KNOWN_GAPS = new Set([41, 42, 43, 44, 45, 46, 54]);

interface NumberIssues {
  /** 번호 → 그 번호를 쓰는 파일들(2개 이상만) */
  duplicates: Map<number, string[]>;
  /** 1 ~ 최대 번호 사이에 파일이 없는 번호 */
  gaps: number[];
}

/** 파일명 목록에서 같은 번호와 빈 번호를 찾는다. 번호 접두가 없는 파일은 migrator 처럼 무시한다. */
function migrationNumberIssues(files: string[]): NumberIssues {
  const byVersion = new Map<number, string[]>();
  for (const file of files.filter((f) => f.endsWith('.sql')).sort()) {
    const version = parseMigrationVersion(file);
    if (version === null) continue;
    const list = byVersion.get(version);
    if (list) list.push(file); else byVersion.set(version, [file]);
  }
  const duplicates = new Map([...byVersion].filter(([, list]) => list.length > 1));
  const max = Math.max(0, ...byVersion.keys());
  const gaps: number[] = [];
  for (let v = 1; v <= max; v++) if (!byVersion.has(v)) gaps.push(v);
  return { duplicates, gaps };
}

function describeDuplicates(duplicates: Map<number, string[]>): string {
  return [...duplicates]
    .map(([v, list]) => `${String(v).padStart(3, '0')}: ${list.join(', ')}`)
    .join('\n');
}

describe('마이그레이션 번호 검사 — 검사 함수', () => {
  it('같은 번호 파일을 모두 모으고, 빈 번호를 찾는다', () => {
    const issues = migrationNumberIssues(['001-a.sql', '002-a.sql', '002-b.sql', '004-c.sql', 'readme.md', 'x.sql']);
    expect(describeDuplicates(issues.duplicates)).toBe('002: 002-a.sql, 002-b.sql');
    expect(issues.gaps).toEqual([3]);
  });

  it('겹침도 구멍도 없으면 빈 결과', () => {
    const issues = migrationNumberIssues(['001-a.sql', '002-b.sql']);
    expect(issues.duplicates.size).toBe(0);
    expect(issues.gaps).toEqual([]);
  });
});

describe('마이그레이션 번호 검사 — 실제 migrations 폴더', () => {
  const issues = migrationNumberIssues(readdirSync(MIGRATIONS_DIR));

  it('같은 번호 접두를 가진 마이그레이션이 없다', () => {
    // 실패하면: 늦게 합쳐진 쪽 파일의 번호를 비어 있는 다음 번호로 바꾼다(메인에 번호를 받는다).
    expect(issues.duplicates.size === 0 ? '' : `같은 번호 마이그레이션:\n${describeDuplicates(issues.duplicates)}`).toBe('');
  });

  it('새로 빈 번호가 생기면 경고만 한다(실패하지 않음)', () => {
    const fresh = issues.gaps.filter((v) => !KNOWN_GAPS.has(v));
    if (fresh.length > 0) {
      console.warn(`[migration-numbers] 빈 번호: ${fresh.map((v) => String(v).padStart(3, '0')).join(', ')} — 받아 둔 번호의 작업이 아직 안 합쳐졌는지 확인`);
    }
    expect(Array.isArray(fresh)).toBe(true);
  });
});
