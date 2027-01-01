/**
 * /api/code/* 라우트 — 코드 한 줄을 쓴 대화(K25). 모양과 물음은 @spyglass/types code-history.ts.
 *
 *   - line, change, file → 조회 Worker 가 읽는다. file 은 고친 기록이 있는 파일만 열고 아니면 404. 아직 모으는 중이면 filling 과 빈 줄
 *   - commit             → git 을 부르므로 메인 스레드에서 기다린다. 고친 기록이 있는 파일만
 */
import type { Database } from 'bun:sqlite';
import { codeSpan, findCodeLine, getCodeChange, getCodeFile, hasCodeEdits } from '@spyglass/storage';
import { codeFileOf, commitOf, readCode } from '../domain/code-history';
import { jsonResponse, type RouteHandler } from './_shared';
import { named, titleOf } from './find';

const ok = (data: unknown): Response => jsonResponse({ success: true, data });
const needs = (what: string): Response => jsonResponse({ success: false, error: `${what} required` }, 400);
const missing = (): Response => jsonResponse({ success: false, error: 'No record of this code' }, 404);

export const codeHistoryRouter: RouteHandler = (_req, db, url, path, method) => {
  if (method !== 'GET' || !path.startsWith('/api/code/')) return null;
  const [q, id, file, project] = ['q', 'id', 'path', 'project'].map((key) => url.searchParams.get(key));
  if (path === '/api/code/line') {
    if (!q) return needs('q is');
    const found = findCodeLine(db, q, { file: file ? codeFileOf(file) : undefined, project: project || undefined });
    return ok({ ...found, edits: named(db, found.edits), commands: named(db, found.commands) });
  }
  if (path === '/api/code/change') {
    if (!q || !id) return needs('id and q are');
    const change = getCodeChange(db, id, q);
    return change ? ok({ ...change, ask: titleOf(change.ask) }) : missing();
  }
  if (path === '/api/code/file') {
    if (!file) return needs('path is');
    const asked = codeFileOf(file);
    if (!hasCodeEdits(db, asked)) {
      const span = codeSpan(db);
      // 아직 모으는 중이면 없는지 모른다. 파일은 열지 않는다.
      return span.filling ? ok({ ...span, path: file, state: 'here', lines: [], hits: [], edits: [] }) : missing();
    }
    const { state, text } = readCode(file);
    const found = getCodeFile(db, asked, text);
    return ok({ ...found, path: file, state, lines: state === 'here' ? found.lines : [], hits: named(db, found.hits), edits: named(db, found.edits) });
  }
  return null;
};

export async function codeCommitRouter(req: Request, db: Database): Promise<Response | null> {
  const { pathname, searchParams } = new URL(req.url);
  if (pathname !== '/api/code/commit' || req.method !== 'GET') return null;
  const [q, file] = [searchParams.get('q'), searchParams.get('path')];
  if (!q || !file) return needs('path and q are');
  return hasCodeEdits(db, codeFileOf(file)) ? ok({ commit: await commitOf(file, q) }) : missing();
}
