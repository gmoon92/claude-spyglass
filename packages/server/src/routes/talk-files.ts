/**
 * /api/talks/files·file-saved 라우트 — 대화가 만들고 고친 파일(K24). 모양은 @spyglass/types talk-files.ts.
 *
 *   - GET /api/talks/files?id=            → 파일과 지금의 형편. 조회 Worker 가 읽는다
 *   - GET /api/talks/file-saved?id=&path= → 그 파일이 커밋돼 있나. git 을 부르므로 메인 스레드에서 기다린다. 이 대화의 파일이 아니면 404
 */
import type { Database } from 'bun:sqlite';
import { isTalkFile } from '@spyglass/storage';
import { filesOf, isCommitted } from '../domain/talk-files';
import { jsonResponse, type RouteHandler } from './_shared';

const needs = (what: string): Response => jsonResponse({ success: false, error: `${what} required` }, 400);

export const talkFilesRouter: RouteHandler = (_req, db, url, path, method) => {
  if (path !== '/api/talks/files' || method !== 'GET') return null;
  const id = url.searchParams.get('id');
  return id ? jsonResponse({ success: true, data: filesOf(db, id) }) : needs('id is');
};

export async function talkFileSavedRouter(req: Request, db: Database): Promise<Response | null> {
  const { pathname, searchParams } = new URL(req.url);
  if (pathname !== '/api/talks/file-saved' || req.method !== 'GET') return null;
  const id = searchParams.get('id');
  const file = searchParams.get('path');
  if (!id || !file) return needs('id and path are');
  if (!isTalkFile(db, id, file)) return jsonResponse({ success: false, error: 'File not found' }, 404);
  return jsonResponse({ success: true, data: { committed: await isCommitted(file) } });
}
