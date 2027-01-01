/**
 * 문서가 불린 날과 고친 날, 30일. 응답의 모양은 @spyglass/types picture.ts.
 *
 * 폴더 이름으로 부른 것은 그 문서의 것으로, 「/이름」으로 부른 스킬은 스킬로 센다(문서 목록과 같다). 이름이 같은 문서가 여러 곳에 있으면 한 줄이다.
 * 호출자: server routes/picture.ts
 */
import type { Database } from 'bun:sqlite';
import type { DocDays, DocRow } from '@spyglass/types';
import { aliasKey, buildAliasMap, type MetaDocumentRow } from './meta-document';
import { localDayStart } from './request/token-usage';
import { getMetaUsageDaily } from './stats/meta-usage';

const DAYS = 30;

const dayOf = (ts: number): string => new Date(ts).toLocaleDateString('en-CA');

export function getDocDays(db: Database, now: number): DocDays {
  const first = new Date(localDayStart(now));
  first.setDate(first.getDate() - (DAYS - 1));
  const docs = db.query('SELECT id, type, name, file_path, deleted_at FROM meta_documents').all() as Array<Pick<MetaDocumentRow, 'id' | 'type' | 'name' | 'file_path' | 'deleted_at'>>;
  const aliases = buildAliasMap(docs);
  const live = new Set(docs.filter((d) => d.deleted_at === null).map((d) => aliasKey(d.type, d.name)));
  const rows = new Map<string, DocRow>();
  const rowOf = (as: DocRow['kind'], called: string): DocRow => {
    const kind = as === 'command' && !live.has(aliasKey(as, called)) && live.has(aliasKey('skill', called)) ? 'skill' : as;
    const name = aliases.get(aliasKey(kind, called)) ?? called;
    const key = aliasKey(kind, name);
    let row = rows.get(key);
    if (!row) rows.set(key, row = { name, kind, days: [], edited: [] });
    return row;
  };

  const used = getMetaUsageDaily(db, { from: first.getTime(), to: now }).filter((r) => r.calls > 0).reverse();
  for (const { kind, name, date, calls } of used) {
    const { days } = rowOf(kind, name);
    const same = days.find((d) => d.date === date);
    if (same) same.calls += calls;
    else days.push({ date, calls });
  }

  // 문서마다의 첫 줄은 처음 본 날이지 고친 날이 아니다.
  const edits = db.query(`SELECT v.meta_document_id AS id, v.first_seen_at AS at FROM meta_document_versions v
    WHERE v.first_seen_at >= ?1 AND v.first_seen_at <= ?2
      AND EXISTS (SELECT 1 FROM meta_document_versions b WHERE b.meta_document_id = v.meta_document_id AND b.id < v.id)
    ORDER BY v.first_seen_at`).all(first.getTime(), now) as Array<{ id: number; at: number }>;
  const byId = new Map(docs.map((d) => [d.id, d]));
  for (const { id, at } of edits) {
    const doc = byId.get(id);
    if (!doc || doc.deleted_at !== null) continue;
    const { edited } = rowOf(doc.type, doc.name);
    if (edited.at(-1) !== dayOf(at)) edited.push(dayOf(at));
  }

  const total = (r: DocRow): number => r.days.reduce((n, d) => n + d.calls, 0);
  return {
    from: dayOf(first.getTime()), to: dayOf(now),
    docs: [...rows.values()].sort((a, b) => total(b) - total(a) || (a.name < b.name ? -1 : 1)),
  };
}
