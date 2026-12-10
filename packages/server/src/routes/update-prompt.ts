/**
 * routes/update-prompt.ts — 업데이트 확인 창이 쓰는 기록·바뀐 점 (update-flow-plan 5-3·5-4, 결정 1·2·5·9).
 *
 * 책임:
 *  - GET  /api/update/prompt : { promptedVersion, doneSeenVersion } — 확인 창을 자동으로 연 버전, 완료 띠를 본 버전.
 *  - POST /api/update/prompt : 위 둘 중 받은 것만 기록. 웹 탭 여러 개·데스크톱 앱이 같은 버전을 두 번 묻지 않게
 *    서버 DB metadata 에 둔다(사용자 설정 키가 아니다 — 내재화 원칙).
 *  - GET  /api/update/notes?tag=v4.16.2&lang=ko : 바뀐 점 앞 3줄 + 릴리스 페이지(update/release-notes).
 *
 * 의존성: @spyglass/storage getMetadata/setMetadata, ../update/release-notes.
 * 호출 흐름: api.ts dispatchApi → updatePromptRouter. /api/update(POST 설치)·/api/version 은 routes/version.ts 소관.
 */
import type { Database } from 'bun:sqlite';
import { getMetadata, setMetadata } from '@spyglass/storage';
import { jsonResponse } from './_shared';
import { fetchReleaseNotes } from '../update/release-notes';

const PROMPT_PATH = '/api/update/prompt';
const NOTES_PATH = '/api/update/notes';
const KEY_PROMPTED = 'update.prompted_version';
const KEY_DONE_SEEN = 'update.done_seen_version';
const VERSION_RE = /^v?\d+\.\d+\.\d+$/;

export interface UpdatePromptState {
  promptedVersion: string | null;
  doneSeenVersion: string | null;
}

function readState(db: Database): UpdatePromptState {
  return { promptedVersion: getMetadata(db, KEY_PROMPTED), doneSeenVersion: getMetadata(db, KEY_DONE_SEEN) };
}

/** 'v4.16.2'·'4.16.2' → 'v4.16.2'. 형식이 아니면 null. */
function normalizeVersion(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!VERSION_RE.test(t)) return null;
  return t.startsWith('v') ? t : `v${t}`;
}

export async function updatePromptRouter(req: Request, db: Database): Promise<Response | null> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  if (path === PROMPT_PATH && method === 'GET') {
    return jsonResponse({ success: true, data: readState(db) });
  }

  if (path === PROMPT_PATH && method === 'POST') {
    let body: { promptedVersion?: unknown; doneSeenVersion?: unknown };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return jsonResponse({ success: false, error: 'Invalid JSON body' }, 400);
    }
    const prompted = body?.promptedVersion === undefined ? undefined : normalizeVersion(body.promptedVersion);
    const doneSeen = body?.doneSeenVersion === undefined ? undefined : normalizeVersion(body.doneSeenVersion);
    if (prompted === null || doneSeen === null || (prompted === undefined && doneSeen === undefined)) {
      return jsonResponse({ success: false, error: 'promptedVersion or doneSeenVersion must be a version like v1.2.3' }, 400);
    }
    if (prompted) setMetadata(db, KEY_PROMPTED, prompted);
    if (doneSeen) setMetadata(db, KEY_DONE_SEEN, doneSeen);
    return jsonResponse({ success: true, data: readState(db) });
  }

  if (path === NOTES_PATH && method === 'GET') {
    const lang = url.searchParams.get('lang') ?? 'en';
    const notes = await fetchReleaseNotes(url.searchParams.get('tag') ?? '', lang);
    if (!notes) return jsonResponse({ success: false, error: 'tag must be a version like v1.2.3' }, 400);
    return jsonResponse({ success: true, data: notes });
  }

  return null;
}
