/**
 * alias-numbers — 가리기 고정 별칭 번호 (4.17 E5, Migration 081)
 *
 * 책임:
 *  - assignSessionAliasNumbers: 새로 기록된 세션과 그 프로젝트 이름에 다음 번호를 준다(이미 있으면 그대로).
 *    카운터(alias_counters)를 올려 받으므로 지워진 세션의 번호를 다시 쓰지 않는다. 호출자가 트랜잭션 안에서 부른다.
 *  - assignProjectAliasNumber: 프로젝트 이름 하나에 번호를 준다(이미 있으면 그대로). 세션 기록과 메타 문서 위치
 *    기록(meta-document.ts upsertMetaDocument — 세션이 없는 프로젝트도 문서 건강 위치 칸을 가릴 수 있게) 둘 다 쓴다.
 *  - projectAliasNumbers: 프로젝트 이름 → 번호. 합쳐진 이름(project_aliases)은 대표 이름의 번호를 쓴다
 *    (대표 이름에 번호가 없으면 자기 번호).
 *
 * 화면 규칙: 세션 ID 는 그대로 보이고, 제목·입력은 "세션 n", 프로젝트 이름은 "프로젝트 n"(web lib/privacy-alias.ts).
 * 호출자: queries/session/write.ts createSession·createSessions, queries/meta-document.ts upsertMetaDocument, server routes(세션 응답에 project_alias_no 를 붙일 때)
 */
import type { Database } from 'bun:sqlite';

function hasTable(db: Database, name: string): boolean {
  return db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) != null;
}

function nextNumber(db: Database, kind: 'session' | 'project'): number {
  db.run('INSERT OR IGNORE INTO alias_counters (kind, last_no) VALUES (?, 0)', [kind]);
  const row = db.query('UPDATE alias_counters SET last_no = last_no + 1 WHERE kind = ? RETURNING last_no').get(kind) as { last_no: number };
  return row.last_no;
}

/** 세션·프로젝트 번호를 준다. 081 이전 DB(표 없음)면 아무것도 하지 않는다. */
export function assignSessionAliasNumbers(db: Database, sessionId: string, projectName: string | null, seenAt: number): void {
  if (!hasTable(db, 'alias_counters')) return;
  const s = db.query('SELECT alias_no FROM sessions WHERE id = ?').get(sessionId) as { alias_no: number | null } | null;
  if (s && s.alias_no == null) {
    db.run('UPDATE sessions SET alias_no = ? WHERE id = ?', [nextNumber(db, 'session'), sessionId]);
  }
  if (projectName) giveProjectNumber(db, projectName, seenAt);
}

/** 프로젝트 이름 하나에 다음 번호를 준다(이미 있으면 그대로). 081 이전 DB(표 없음)면 아무것도 하지 않는다. */
export function assignProjectAliasNumber(db: Database, projectName: string, seenAt: number): void {
  if (!hasTable(db, 'alias_counters')) return;
  giveProjectNumber(db, projectName, seenAt);
}

function giveProjectNumber(db: Database, projectName: string, seenAt: number): void {
  if (db.query('SELECT 1 FROM project_alias_numbers WHERE project_name = ?').get(projectName) != null) return;
  db.run('INSERT INTO project_alias_numbers (project_name, alias_no, first_seen_at) VALUES (?, ?, ?)', [projectName, nextNumber(db, 'project'), seenAt]);
}

/** 프로젝트 이름 → 별칭 번호(합쳐진 이름은 대표 이름의 번호). */
export function projectAliasNumbers(db: Database): Map<string, number> {
  const out = new Map<string, number>();
  if (!hasTable(db, 'project_alias_numbers')) return out;
  const own = db.query('SELECT project_name, alias_no FROM project_alias_numbers').all() as Array<{ project_name: string; alias_no: number }>;
  for (const r of own) out.set(r.project_name, r.alias_no);
  if (hasTable(db, 'project_aliases')) {
    const merged = db.query('SELECT alias, project_name FROM project_aliases').all() as Array<{ alias: string; project_name: string }>;
    for (const m of merged) {
      const n = out.get(m.project_name);
      if (n != null) out.set(m.alias, n);
    }
  }
  return out;
}
