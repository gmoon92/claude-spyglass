/** features/code-history/code-api.ts — 코드 한 줄, 고침 하나, 파일 하나를 읽는다. 실패는 null, 기록에 없으면 'gone' 이다. */
import type { CodeChange, CodeCommitResponse, CodeFileResponse, CodeLineResponse } from '@spyglass/types';
import { get, whileFilling, type Gone, type Read } from '../talks/talks-api';

export const readCodeLine = (q: string, { path, project }: { path?: string; project?: string | null }): Read<CodeLineResponse> =>
  whileFilling(get('/api/code/line', { q, path, project: project ?? undefined }));
export const readCodeChange = (id: string, q: string): Read<CodeChange | Gone> => get<CodeChange | Gone>('/api/code/change', { id, q }, 'gone');
/** 모으는 동안의 다시 읽기는 부르는 CodeBoard 의 Filling 이 맡는다. */
export const readCodeFile = (path: string): Read<CodeFileResponse | Gone> => get<CodeFileResponse | Gone>('/api/code/file', { path }, 'gone');
export const readCodeCommit = (path: string, q: string): Read<CodeCommitResponse> => get('/api/code/commit', { path, q }, { commit: null });
