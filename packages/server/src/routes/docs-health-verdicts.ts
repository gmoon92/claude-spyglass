/**
 * routes/docs-health-verdicts.ts — 놓침 후보 판정 쓰기·되돌리기 (5.1 HR3a, 기획 hitrate-plan 1절·K4)
 *
 *   POST   /api/docs-health/verdicts { turn_id, doc_id, verdict: "yes"|"no"|"unknown" }
 *            → 200 { success: true, data: { verdict, judged_at } }. 같은 (turn_id, 문서) 는 덮어쓴다(바꾸기).
 *   DELETE /api/docs-health/verdicts?turn_id=&doc_id=
 *            → 200 { success: true, data: { deleted } } — 없어도 200(화면 5초 되돌리기 띠).
 *   400: JSON 아님·필드 빠짐·verdict 가 셋 밖. 404: 모르는 doc_id, 원문에도 판정에도 없는 턴.
 *
 * doc_id 는 문서 건강 개요 행 id(카탈로그 meta_documents.id). 저장은 (kind, name) 으로 바꿔 한다 — 같은 파일 합치기·재스캔으로
 * 대표 id 가 바뀌어도 판정이 고아가 되지 않게(매칭 dev-server 와 합의, 2026-12-11).
 * 판정은 캐시하지 않는다 — 개요(docs[].rate)·판정 카드가 매 요청 읽으므로 따로 무효화하지 않는다.
 *
 * 의존성: @spyglass/storage upsertDocVerdict·deleteDocVerdict(Migration 083 miss_judgments).
 * 호출자: api.ts(비동기 라우터 — 본문 파싱).
 */
import type { Database } from 'bun:sqlite';
import { deleteDocVerdict, MISS_VERDICTS, upsertDocVerdict, type MissVerdict } from '@spyglass/storage';
import { clearDocProjectsMemo } from '../docs-health/doc-projects';
import { jsonResponse } from './_shared';

const VERDICTS_PATH = '/api/docs-health/verdicts';

function docOf(db: Database, id: number): { kind: string; name: string } | null {
  return db.query('SELECT type AS kind, name FROM meta_documents WHERE id = ?').get(id) as { kind: string; name: string } | null;
}

const isDocId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

export async function docsHealthVerdictsRouter(req: Request, db: Database): Promise<Response | null> {
  const url = new URL(req.url);
  if (url.pathname !== VERDICTS_PATH) return null;

  if (req.method === 'POST') {
    let body: { turn_id?: unknown; doc_id?: unknown; verdict?: unknown };
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
    }
    if (typeof body.turn_id !== 'string' || body.turn_id === '' || !isDocId(body.doc_id)) {
      return jsonResponse({ success: false, error: 'turn_id must be a string and doc_id a positive integer' }, 400);
    }
    if (!MISS_VERDICTS.includes(body.verdict as MissVerdict)) {
      return jsonResponse({ success: false, error: `verdict must be one of ${MISS_VERDICTS.join(', ')}` }, 400);
    }
    const doc = docOf(db, body.doc_id);
    if (!doc) return jsonResponse({ success: false, error: 'Document not found' }, 404);
    const row = upsertDocVerdict(db, { turn_id: body.turn_id, ...doc, verdict: body.verdict as MissVerdict, judged_at: Date.now() });
    if (!row) return jsonResponse({ success: false, error: 'Turn not found' }, 404);
    clearDocProjectsMemo();
    return jsonResponse({ success: true, data: { verdict: row.verdict, judged_at: row.judged_at } });
  }

  if (req.method === 'DELETE') {
    const turnId = url.searchParams.get('turn_id');
    const docId = Number(url.searchParams.get('doc_id'));
    if (!turnId || !isDocId(docId)) {
      return jsonResponse({ success: false, error: 'turn_id and doc_id are required' }, 400);
    }
    const doc = docOf(db, docId);
    if (!doc) return jsonResponse({ success: false, error: 'Document not found' }, 404);
    const deleted = deleteDocVerdict(db, { turn_id: turnId, ...doc });
    clearDocProjectsMemo();
    return jsonResponse({ success: true, data: { deleted } });
  }

  return null;
}
