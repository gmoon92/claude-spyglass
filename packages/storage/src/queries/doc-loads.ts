/**
 * doc-loads — 실린 지침 문서의 판(내용 해시) 기록 (Migration 090).
 *
 * 책임:
 *  - insertDocLoads: 판정이 끝난 행 저장. 같은 (ref_id, file_path) 는 한 번만 남는다.
 *  - listDocLoads: 기간 안의 행. getDocLoadsSince: 가장 이른 기록 시각(그 전은 해시가 없다).
 *  - findSkillFile: 스킬 이름 → 파일. Skill 도구의 기록에는 이름만 있다.
 *  - DocVersionTally: 한 문서의 실림을 판별로 센다.
 *
 * 호출자: server hook/doc-loads.ts(쓰기), queries/hub-measure.ts(읽기)
 */
import type { Database } from 'bun:sqlite';

export type DocLoadSource = 'instructions' | 'read' | 'bash' | 'skill';

/**
 * ok         : 실린 판을 안다(content_hash 가 있다)
 * changed    : 파일이 그 뒤에 바뀌었거나 읽은 글과 달라 어느 판이었는지 모른다
 * unmatched  : 파일은 그대로인데 Bash 출력에 그 내용이 없다 — 읽지 않았거나 한두 줄만 읽었다
 * missing    : 파일이 없다
 * unresolved : 상대 경로(어느 폴더인지 모름)나 스킬 이름을 파일로 풀지 못했다
 * unreadable : 파일 열기를 거부당했다(다시 해도 같음)
 * skipped    : 너무 큰 파일이거나 대기열이 넘쳤다
 */
export type DocLoadStatus = 'ok' | 'changed' | 'unmatched' | 'missing' | 'unresolved' | 'unreadable' | 'skipped';

export interface DocLoadRow {
  source: DocLoadSource;
  ref_id: string;
  session_id: string;
  agent_id: string | null;
  cwd: string | null;
  loaded_at: number;
  file_path: string;
  content_hash: string | null;
  bytes: number | null;
  status: DocLoadStatus;
  part: 'full' | 'partial' | null;
}

/** 읽은 것이 확인됐나. Bash 는 명령에 경로가 적혔을 뿐일 수 있어, 출력에서 내용을 찾은 것(part 가 있음)만 읽은 것으로 센다. */
export const isConfirmedLoad = (load: DocLoadRow): boolean => load.source !== 'bash' || load.part !== null;

export function insertDocLoads(db: Database, rows: DocLoadRow[]): void {
  const stmt = db.query(`
    INSERT OR IGNORE INTO doc_loads
      (source, ref_id, session_id, agent_id, cwd, loaded_at, file_path, content_hash, bytes, status, part)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  db.transaction(() => {
    for (const r of rows) {
      stmt.run(r.source, r.ref_id, r.session_id, r.agent_id, r.cwd, r.loaded_at, r.file_path, r.content_hash, r.bytes, r.status, r.part);
    }
  })();
}

/** 기간(둘 다 포함) 안의 행, 오래된 순. */
export function listDocLoads(db: Database, from: number, to: number): DocLoadRow[] {
  return db.query(`
    SELECT source, ref_id, session_id, agent_id, cwd, loaded_at, file_path, content_hash, bytes, status, part
    FROM doc_loads WHERE loaded_at >= ? AND loaded_at <= ? ORDER BY loaded_at, id`,
  ).all(from, to) as DocLoadRow[];
}

/** 가장 이른 기록 시각. 기록이 없으면 null. */
export function getDocLoadsSince(db: Database): number | null {
  return (db.query('SELECT MIN(loaded_at) AS v FROM doc_loads').get() as { v: number | null }).v;
}

/** 그 폴더에서 쓰이는 스킬·커맨드 파일. 폴더에 가까운 프로젝트가 먼저, 사용자 전역이 나중. 모르면 null. */
export function findSkillFile(db: Database, name: string, cwd: string): string | null {
  const row = db.query(`
    SELECT file_path FROM meta_documents
    WHERE type IN ('skill', 'command') AND name = ?1 AND deleted_at IS NULL AND file_path IS NOT NULL
      AND (source = 'userSettings' OR ?2 = source_root OR substr(?2, 1, length(source_root) + 1) = source_root || '/')
    ORDER BY source = 'userSettings', length(source_root) DESC, type DESC LIMIT 1`,
  ).get(name, cwd) as { file_path: string } | null;
  return row?.file_path ?? null;
}

export interface DocVersion {
  hash: string;
  bytes: number | null;
  loads: number;
  first_at: number;
  last_at: number;
}

export interface DocVersions {
  /** 실린 판, 처음 실린 순. */
  versions: DocVersion[];
  /** 판을 모르는 실림의 수(까닭별). not_recorded 는 해시 기록이 없는 것이다 — 실리지 않았다는 뜻이 아니다. */
  unhashed: Record<string, number>;
}

/** 문서 하나의 실림을 판별로 센다. */
export class DocVersionTally {
  private readonly versions = new Map<string, DocVersion>();
  private readonly unhashed: Record<string, number> = {};

  add(at: number, load: DocLoadRow | undefined): void {
    if (!load?.content_hash) {
      const why = load?.status ?? 'not_recorded';
      this.unhashed[why] = (this.unhashed[why] ?? 0) + 1;
      return;
    }
    const v = this.versions.get(load.content_hash);
    if (!v) {
      this.versions.set(load.content_hash, { hash: load.content_hash, bytes: load.bytes, loads: 1, first_at: at, last_at: at });
      return;
    }
    v.loads++;
    v.first_at = Math.min(v.first_at, at);
    v.last_at = Math.max(v.last_at, at);
  }

  result(): DocVersions {
    return { versions: [...this.versions.values()].sort((a, b) => a.first_at - b.first_at), unhashed: this.unhashed };
  }
}
