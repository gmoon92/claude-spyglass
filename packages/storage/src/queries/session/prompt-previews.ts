/**
 * 세션 제목 후보 프롬프트 미리보기 (4.17 F31 — 세션 머리 제목 = 첫 사람 입력).
 *
 * 책임: 한 세션의 프롬프트 행 중 사람 입력(prompt_origin='human')이거나 아직 분류 전(NULL)인 것을 시간 순으로,
 *   미리보기(requests.preview)를 풀어서 준다. 사람/자동 판정 규칙은 서버 hook/prompt-origin.ts 하나에 있으므로
 *   여기서는 고르지 않는다 — 분류 전(NULL, Migration 078 이전 행을 배경 작업이 채우기 전) 행은 호출처가 같은 규칙으로 가른다.
 *
 * 자동(auto)·판정 보류(unknown)는 제목이 될 수 없어 처음부터 뺀다(CON-027: 모르면 사람으로 세지 않는다).
 * 풀 수 없는 미리보기(키 없음·손상)는 text=null 로 두고 행은 남긴다 — 호출처가 건너뛴다.
 *
 * 호출자: server routes/sessions.ts (GET /api/sessions/:id 와 세션 목록의 first_human_prompt)
 * 의존성: payload-codec decodeText, runtime/encryption getActiveKey
 */

import type { Database } from 'bun:sqlite';
import { decodeText } from '../../payload-codec';
import { getActiveKey } from '../../runtime/encryption';

export interface SessionPromptPreview {
  request_id: string;
  timestamp: number;
  /** 풀어 낸 미리보기(최대 2000자, hook/preview.ts). 비었거나 풀 수 없으면 null. */
  text: string | null;
  /** 'human' 또는 NULL(분류 전). */
  prompt_origin: 'human' | null;
}

/** 기본 후보 수 — 분류 전 행은 4.17 업그레이드 직후 잠시만 있어 첫 사람 입력은 이 안에서 나온다. */
const DEFAULT_LIMIT = 20;

type PromptRow = { id: string; timestamp: number; preview: string | null; preview_algo: string | null; prompt_origin: string | null };

/**
 * 여러 세션의 첫 후보를 한 번에. 색인만으로 세션마다 가장 이른 프롬프트를 고르고 그 행만 파일에 놓인 차례로 읽는다 —
 * 세션마다 getSessionPromptPreviews 를 부르면 같은 시각을 가리느라 다음 행까지 읽어, 파일이 메모리에 없을 때 두 배로 걸린다.
 * 가장 이른 프롬프트가 후보가 아니거나 같은 시각에 둘이면 답에 없다. 그 세션은 getSessionPromptPreviews 로 묻는다.
 */
export function getFirstPromptPreviews(db: Database, sessionIds: readonly string[]): Map<string, SessionPromptPreview> {
  const earliest = db.query(`
    SELECT rowid AS row, timestamp FROM requests INDEXED BY idx_requests_session_type_ts_asc
     WHERE session_id = ? AND type = 'prompt' ORDER BY timestamp ASC LIMIT 2
  `);
  const picked: Array<{ sessionId: string; row: number }> = [];
  for (const sessionId of sessionIds) {
    const [first, second] = earliest.all(sessionId) as Array<{ row: number; timestamp: number }>;
    if (first && first.timestamp !== second?.timestamp) picked.push({ sessionId, row: first.row });
  }
  const read = db.query('SELECT id, timestamp, preview, preview_algo, prompt_origin FROM requests WHERE rowid = ?');
  const key = getActiveKey();
  const out = new Map<string, SessionPromptPreview>();
  for (const { sessionId, row } of picked.sort((a, b) => a.row - b.row)) {
    const r = read.get(row) as PromptRow | null; // 고른 뒤 정리 작업이 지웠으면 없다
    if (r && (r.prompt_origin === 'human' || r.prompt_origin === null)) out.set(sessionId, toPreview(r, key));
  }
  return out;
}

export function getSessionPromptPreviews(db: Database, sessionId: string, limit = DEFAULT_LIMIT): SessionPromptPreview[] {
  const rows = db.query(`
    SELECT id, timestamp, preview, preview_algo, prompt_origin
      FROM requests
     WHERE session_id = ? AND type = 'prompt'
       AND (prompt_origin = 'human' OR prompt_origin IS NULL)
     ORDER BY timestamp ASC, id ASC
     LIMIT ?
  `).all(sessionId, limit) as PromptRow[];

  const key = getActiveKey();
  return rows.map((r) => toPreview(r, key));
}

/** 후보 행(사람·분류 전)만 넘긴다. */
function toPreview(r: PromptRow, key: Buffer | null): SessionPromptPreview {
  return {
    request_id: r.id,
    timestamp: r.timestamp,
    text: decodeOrNull(r.preview, r.preview_algo, key),
    prompt_origin: r.prompt_origin as SessionPromptPreview['prompt_origin'],
  };
}

function decodeOrNull(value: string | null, algo: string | null, key: Buffer | null): string | null {
  if (value == null || value === '') return null;
  try {
    return decodeText(value, algo, key);
  } catch {
    return null;
  }
}
