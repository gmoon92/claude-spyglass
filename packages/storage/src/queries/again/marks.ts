/**
 * 「또」에서 복사한 것과 금(again_marks, Migration 101). 줄은 복사한 때마다 하나다.
 *
 * asked 에 문서가 적혀 있으면 그 문서가 맞는지 묻는 중이고, 맞다고 하면 confirmed 가 된다. 금은 copied, confirmed, picked 에 found_at 이 있을 때 선다.
 * 호출자: server again/door.ts(쓰기), queries/again/read.ts
 */
import { basename, dirname } from 'node:path';
import type { Database } from 'bun:sqlite';
import { encodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';
import { openText } from '../find';

/** dropped 는 저절로 선 금을 사람이 되돌린 것이다. 같은 줄을 다시 찾아 세우지 않게 남긴다. */
export type MarkHow = 'copied' | 'asked' | 'picked' | 'confirmed' | 'dropped';
export interface Mark {
  copiedAt: number;
  how: MarkHow;
  line: string | null;
  /** 복사한 때 그 프로젝트 문서의 지문. 경로 → 지문. */
  prints: Record<string, string>;
  docPath: string | null;
  foundAt: number | null;
  exact: boolean;
}

export const isDoor = ({ how, foundAt }: Mark): boolean => foundAt !== null && how !== 'asked' && how !== 'dropped';

/** 화면의 번호마다, 옛것부터. */
export function marksOf(db: Database, id?: string): Map<string, Mark[]> {
  const key = getActiveKey();
  const rows = db.query(`SELECT * FROM again_marks WHERE ?1 IS NULL OR key = ?1 ORDER BY key, copied_at`).all(id ?? null) as Array<{
    key: string; copied_at: number; how: MarkHow; line: string | null; line_algo: string | null; prints: string | null; prints_algo: string | null;
    doc_path: string | null; found_at: number | null; exact: number | null;
  }>;
  const marks = new Map<string, Mark[]>();
  for (const r of rows) {
    const list = marks.get(r.key) ?? [];
    list.push({
      copiedAt: r.copied_at, how: r.how, line: openText(r.line, r.line_algo, key),
      prints: JSON.parse(openText(r.prints, r.prints_algo, key) ?? '{}') as Record<string, string>,
      docPath: r.doc_path, foundAt: r.found_at, exact: r.exact !== 0,
    });
    marks.set(r.key, list);
  }
  return marks;
}

/** 스킬은 모두 SKILL.md 라 폴더의 이름으로 부른다. */
export const docName = (path: string): string => (basename(path) === 'SKILL.md' ? basename(dirname(path)) : basename(path));

/** 같은 것을 같은 때에 두 번 적으면 나중 것이 남는다. */
export function saveMark(db: Database, key: string, { copiedAt, how, line, prints, docPath, foundAt, exact }: Mark): void {
  const secret = getActiveKey();
  const text = line === null ? null : encodeText(line, secret);
  const docs = Object.keys(prints).length === 0 ? null : encodeText(JSON.stringify(prints), secret);
  db.query(`INSERT OR REPLACE INTO again_marks (key, copied_at, how, line, line_algo, prints, prints_algo, doc_path, found_at, exact) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(key, copiedAt, how, text?.value ?? null, text?.algo ?? null, docs?.value ?? null, docs?.algo ?? null, docPath, foundAt, exact ? 1 : 0);
}

export const dropMark = (db: Database, key: string, { copiedAt }: Mark): void => {
  db.query('DELETE FROM again_marks WHERE key = ? AND copied_at = ?').run(key, copiedAt);
};

/** 문서를 보아야 할 것 — 아직 못 찾은 줄 모두와, 마지막으로 복사한 것이 부탁할 글이면 그것. */
export function waitingMarks(db: Database): Array<{ key: string; mark: Mark }> {
  if (!db.query("SELECT 1 FROM again_marks WHERE how IN ('copied', 'asked') AND found_at IS NULL LIMIT 1").get()) return [];
  return [...marksOf(db)].flatMap(([key, marks]) => marks
    .filter((m) => m.foundAt === null && (m.how === 'copied' || (m.how === 'asked' && m === marks.at(-1)))).map((mark) => ({ key, mark })));
}
