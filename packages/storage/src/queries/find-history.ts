/**
 * 파일의 내력 — 그 파일을 고친 턴마다 그때 한 부탁을 붙인다. 응답의 모양은 @spyglass/types find.ts.
 *
 * 고친 기록은 찾을 글만 모은 표(find_texts, Migration 098)에서 경로 색인으로 읽는다. 편집 도구로 고친 것만 있다.
 * 호출자: server routes/find.ts (GET /api/files/history)
 */
import type { Database } from 'bun:sqlite';
import type { FileEdit, FileHistoryResponse } from '@spyglass/types';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';
import { foundSpan, localDay, openText } from './find';

/** 이 안에 다른 대화가 또 고쳤으면 서로 모르고 덮었을 수 있다. */
const CLASH_MS = 30 * 60_000;

type UnnamedHistory = Omit<FileHistoryResponse, 'rows'> & { rows: Array<Omit<FileEdit, 'name'>> };
interface Edit { at: number; sessionId: string; turnId: string | null }

/** ask 는 입력의 원문이다. 한 줄로 다듬는 규칙은 서버에 있다. */
export function getFileHistory(db: Database, path: string): UnnamedHistory {
  const edits = editsOf(db, path.normalize('NFC'));
  const turns = new Map<string, Edit & { edits: number }>();
  for (const e of edits) {
    const key = JSON.stringify([e.sessionId, e.turnId]);
    turns.set(key, { ...e, edits: (turns.get(key)?.edits ?? 0) + 1 });
  }
  return {
    ...foundSpan(db),
    rows: [...turns.values()].sort((a, b) => b.at - a.at).map((t) => ({ ...t, ...askOf(db, t) })),
    clashes: clashesOf(edits).reverse(),
    days: new Set(edits.map((e) => localDay(e.at))).size,
  };
}

/** 고친 기록, 앞선 것부터. */
function editsOf(db: Database, path: string): Edit[] {
  const plain = db.query(`SELECT at, session_id AS sessionId, turn_id AS turnId FROM find_texts
    WHERE kind = 'file' AND text = ? ORDER BY at, request_id`).all(path) as Edit[];
  const key = getActiveKey();
  if (!key) return plain;
  // 암호로 담긴 경로(노트북)는 색인으로 못 찾아 풀어서 견준다.
  const sealed = (db.query(`SELECT at, session_id AS sessionId, turn_id AS turnId, text, text_algo AS algo FROM find_texts
    WHERE kind = 'file' AND text_algo IS NOT NULL ORDER BY at, request_id`).all() as Array<Edit & { text: string; algo: string }>)
    .filter((e) => openText(e.text, e.algo, key) === path).map(({ at, sessionId, turnId }) => ({ at, sessionId, turnId }));
  return sealed.length > 0 ? [...plain, ...sealed].sort((a, b) => a.at - b.at) : plain;
}

interface Prompt { at: number; preview: string | null; preview_algo: string | null; prompt_origin: string | null }

/** 그 턴을 시작한 부탁. */
export function askOf(db: Database, { sessionId, turnId }: Pick<Edit, 'sessionId' | 'turnId'>): Pick<FileEdit, 'ask' | 'askBy'> {
  const prompt = turnId === null ? null : db.query(`SELECT timestamp AS at, preview, preview_algo, prompt_origin FROM requests
    WHERE session_id = ? AND type = 'prompt' AND turn_id = ? ORDER BY timestamp LIMIT 1`).get(sessionId, turnId) as Prompt | null;
  if (!prompt) return { ask: null, askBy: null };
  if (prompt.prompt_origin === 'human') return { ask: textOf(prompt), askBy: 'me' };
  if (db.query(`SELECT 1 FROM sessions WHERE id = ? AND hub_role = 'worker'`).get(sessionId)) return { ask: textOf(prompt), askBy: 'other' };
  // 알림의 글로는 왜 고쳤는지 알 수 없다 — 이 일을 시작하게 한 내 말을 준다.
  const mine = db.query(`SELECT timestamp AS at, preview, preview_algo, prompt_origin FROM requests
    WHERE session_id = ? AND type = 'prompt' AND prompt_origin = 'human' AND timestamp <= ? ORDER BY timestamp DESC LIMIT 1`)
    .get(sessionId, prompt.at) as Prompt | null;
  return { ask: mine && textOf(mine), askBy: 'auto' };
}

/** 키가 없거나 깨졌으면 null — 누가 했는지만 알린다. */
function textOf({ preview, preview_algo }: Prompt): string | null {
  try {
    return decodeText(preview, preview_algo, getActiveKey());
  } catch {
    return null;
  }
}

/** edits 는 앞선 것부터다. */
function clashesOf(edits: Edit[]): FileHistoryResponse['clashes'] {
  const clashes: FileHistoryResponse['clashes'] = [];
  /** 짝마다 마지막으로 겹친 때. */
  const lastAt = new Map<string, number>();
  for (let i = 1; i < edits.length; i++) {
    const a = edits[i - 1]!;
    const b = edits[i]!;
    if (a.sessionId === b.sessionId || b.at - a.at >= CLASH_MS) continue;
    const pair = JSON.stringify([a.sessionId, b.sessionId].sort());
    const before = lastAt.get(pair);
    lastAt.set(pair, b.at);
    if (before !== undefined && b.at - before < CLASH_MS) continue;
    clashes.push({ at: b.at, sessionIds: [a.sessionId, b.sessionId], turnIds: [a.turnId, b.turnId] });
  }
  return clashes;
}
