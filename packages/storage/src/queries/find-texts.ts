/**
 * 찾을 글만 모은 표(find_texts, Migration 098)에 원본의 글을 담는다.
 *
 * 새 행은 098 의 트리거가 적은 표시(recount_queue)를 비우며 담고, 그 앞의 행은 최신부터 조금씩 채운다. 둘 다 같은 함수로 담으므로
 * 몇 번을 다시 담아도 값이 같다. 지우기는 트리거가 원본과 함께 한다.
 * 호출 흐름: server runtime/usage-sync.ts(쓰기 Worker) → drainRecountQueue([FIND_RECOUNT])·backfillFindTexts / usage-worker.ts → retryLockedFindTexts
 */
import type { Database } from 'bun:sqlite';
import type { FindKind, FoundOne } from '@spyglass/types';
import { decodeText, encodeText } from '../payload-codec';
import { getActiveKey, rereadKey, shouldEncrypt } from '../runtime/encryption';
import { getMetadata, setMetadata } from './metadata';
import type { RecountKind } from './usage/recount-queue';

/** 이 시각부터의 글은 모두 표에 있다. 0 이면 전체, 값이 없으면 아직 채우지 않았다. */
export const FIND_TEXTS_COVERED_KEY = 'find_texts_covered_from';
/** 열쇠가 없어 담지 못한 행의 표시(recount_queue.kind). */
const LOCKED = 'find-locked';
/** 답은 앞부분만 담는다. 미리보기(requests.preview)의 상한과 같다. */
export const PREVIEW_MAX = 2_000;

/** 098 트리거의 조건과 같다. */
const HAS_FIND_TEXT = `(type = 'response' OR (type = 'prompt' AND prompt_origin = 'human')
  OR (type = 'tool_call' AND COALESCE(event_type, 'tool') = 'tool'
      AND tool_name IN ('AskUserQuestion', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit')))`;

interface SourceRow {
  id: string; at: number; session_id: string; turn_id: string | null; type: string; tool_name: string | null;
  tool_detail: string | null; preview: string | null; preview_algo: string | null;
}
export interface ToolBody { prompt?: unknown; tool_input?: ToolInput; tool_response?: { answers?: Answers } | null }
interface ToolInput { questions?: Array<{ question?: unknown; options?: Array<{ label?: unknown }> }>; answers?: Answers; notebook_path?: unknown }
type Answers = Record<string, unknown>;

interface Found { kind: FindKind; texts: string[]; /** 암호로 담을 글인가. */ sealed: boolean }

const isSealed = (algo: string | null): boolean => algo?.includes('aes') ?? false;
/** 원본이 암호였으면 설정을 끈 뒤에 담아도 암호다. */
export const mustSeal = (algo: string | null): boolean => isSealed(algo) || shouldEncrypt();

/** 지금 열쇠로 풀 수 없는 글. 열쇠가 돌아오면 풀릴 수 있다. */
class LockedText extends Error {}

function open(text: string | null, algo: string | null, key: Buffer | null): string | null {
  try {
    return decodeText(text, algo, key);
  } catch (err) {
    throw isSealed(algo) ? new LockedText() : err;
  }
}

type Decision = NonNullable<FoundOne['decision']>;

/** 물음마다 고른 답과 고르지 않은 보기. 차례는 담은 행의 part 와 같다. 답을 모르면 chosen 이 null 이다. */
export function decisionsOf(payload: ToolBody | null): Decision[] {
  const input = payload?.tool_input;
  const answers = payload?.tool_response?.answers ?? input?.answers ?? {};
  return (input?.questions ?? []).flatMap(({ question, options }): Decision[] => {
    if (typeof question !== 'string') return [];
    const answer = answers[question];
    const chosen = Array.isArray(answer) ? answer.join(', ') : answer;
    const labels = (Array.isArray(options) ? options : []).flatMap((o) => (typeof o?.label === 'string' ? [o.label] : []));
    if (typeof chosen !== 'string' || chosen === '') return [{ question, chosen: null, others: labels }];
    // 여럿을 고르면 「가, 나」로 온다. 보기 안에도 쉼표가 있을 수 있어 나누지 않고 견준다.
    return [{ question, chosen, others: labels.filter((l) => !`, ${chosen}, `.includes(`, ${l}, `)) }];
  });
}

/** 원본 한 행에서 찾을 글을 뽑는다. */
function textsOf(row: SourceRow, readPayload: () => { value: ToolBody | null; sealed: boolean }, key: Buffer | null): Found {
  if (row.type === 'tool_call') {
    if (row.tool_name === 'AskUserQuestion') {
      const { value, sealed } = readPayload();
      return { kind: 'decision', texts: decisionsOf(value).map(({ question, chosen }) => (chosen === null ? question : `${question} → ${chosen}`)), sealed };
    }
    if (row.tool_detail !== null) return { kind: 'file', texts: [row.tool_detail], sealed: false };
    const { value, sealed } = readPayload();
    const path = value?.tool_input?.notebook_path;
    return { kind: 'file', texts: typeof path === 'string' ? [path] : [], sealed };
  }
  const preview = open(row.preview, row.preview_algo, key) ?? '';
  const sealed = mustSeal(row.preview_algo);
  if (row.type === 'response') return { kind: 'answer', texts: [preview.slice(0, PREVIEW_MAX)], sealed };
  if (preview.length < PREVIEW_MAX) return { kind: 'mine', texts: [preview], sealed };
  const full = readPayload().value?.prompt;
  return { kind: 'mine', texts: [typeof full === 'string' ? full : preview], sealed };
}

/** 이 요청들의 글을 원본에서 다시 담는다. 원본이 없거나 찾을 글이 아니게 됐으면 표에서 빠진다. */
function putFindTexts(db: Database, ids: string[]): void {
  const key = getActiveKey();
  const source = db.query(`SELECT id, timestamp AS at, session_id, turn_id, type, tool_name, tool_detail, preview, preview_algo
    FROM requests WHERE id = ? AND ${HAS_FIND_TEXT}`);
  const payload = db.query('SELECT payload, payload_algo FROM request_payloads WHERE request_id = ?');
  const remove = db.query('DELETE FROM find_texts WHERE request_id = ?');
  const insert = db.query(`INSERT INTO find_texts (request_id, part, kind, at, session_id, turn_id, text, text_algo, is_last)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const id of ids) {
    const row = source.get(id) as SourceRow | null;
    // 보관 파일로 옮긴 행은 원본이 여기 없어도 담아 둔 글을 지키고, 지운 행은 트리거가 이미 지웠다.
    if (!row) {
      if (db.query('SELECT 1 FROM requests WHERE id = ?').get(id)) remove.run(id);
      continue;
    }
    let found: Found;
    try {
      found = textsOf(row, () => {
        const p = payload.get(id) as { payload: string; payload_algo: string | null } | null;
        return { value: p && JSON.parse(open(p.payload, p.payload_algo, key) ?? 'null') as ToolBody | null, sealed: mustSeal(p?.payload_algo ?? null) };
      }, key);
    } catch (err) {
      // 이 행 때문에 뒤의 행이 막히지 않게 건너뛴다. 열쇠가 없어서면 앞서 담은 글을 두고 표시를 남긴다.
      if (err instanceof LockedText) db.query("INSERT OR IGNORE INTO recount_queue (kind, session_id, item) VALUES (?, '', ?)").run(LOCKED, id);
      else remove.run(id);
      continue;
    }
    remove.run(id);
    const secret = found.sealed ? key : null;
    found.texts.forEach((raw, part) => {
      const text = raw.normalize('NFC'); // 맥의 파일 이름처럼 자모가 나뉜 글도 친 낱말로 찾게 한다
      if (text.trim() === '') return;
      const { value, algo } = secret ? encodeText(text, secret) : { value: text, algo: null };
      insert.run(id, part, found.kind, row.at, row.session_id, row.turn_id, value, algo ?? null,
        found.kind === 'answer' && row.turn_id === null ? 1 : 0);
    });
  }
}

export const FIND_RECOUNT: RecountKind = {
  kind: 'find',
  recount: (db, rows) => {
    putFindTexts(db, rows.map((r) => r.item));
    return rows;
  },
};

/** 담지 못한 행에 써 본 열쇠. */
let tried: Buffer | null | undefined;

/**
 * 열쇠가 없어 담지 못한 행을 다시 담게 표시한다. 열쇠를 새로 읽어 보고, 써 본 열쇠와 같으면 아무것도 하지 않는다 —
 * 끝내 풀리지 않는 행이 있어도 프로세스마다 열쇠 하나에 한 번만 푼다.
 */
export function retryLockedFindTexts(db: Database): void {
  if (!db.query('SELECT 1 FROM recount_queue WHERE kind = ? LIMIT 1').get(LOCKED)) return;
  rereadKey();
  const key = getActiveKey();
  if (tried !== undefined && (key === null || tried === null ? key === tried : key.equals(tried))) return;
  db.transaction(() => {
    db.query("INSERT OR IGNORE INTO recount_queue (kind, session_id, item) SELECT 'find', session_id, item FROM recount_queue WHERE kind = ?").run(LOCKED);
    db.query('DELETE FROM recount_queue WHERE kind = ?').run(LOCKED);
  }).immediate();
  tried = key;
}

/** 채우지 않은 행 가운데 가장 최신 것부터 requests 행 stepRows 개만큼을 담는다. 다 채웠으면 true. */
export function backfillFindTexts(db: Database, stepRows = 200): boolean {
  if (getMetadata(db, FIND_TEXTS_COVERED_KEY) === '0') return true; // 다 채운 뒤에는 쓰기 잠금을 잡지 않는다
  const step = db.transaction(() => {
    const covered = getMetadata(db, FIND_TEXTS_COVERED_KEY);
    const upper = covered === null ? Number.MAX_SAFE_INTEGER : Number(covered);
    const edge = db.query('SELECT timestamp AS t FROM requests WHERE timestamp < ? ORDER BY timestamp DESC LIMIT 1 OFFSET ?')
      .get(upper, stepRows - 1) as { t: number } | null;
    const lower = edge?.t ?? 0;
    const ids = db.query(`SELECT id FROM requests WHERE timestamp >= ? AND timestamp < ? AND ${HAS_FIND_TEXT}`)
      .all(lower, upper) as Array<{ id: string }>;
    putFindTexts(db, ids.map((r) => r.id));
    setMetadata(db, FIND_TEXTS_COVERED_KEY, String(lower));
    return lower <= 0;
  });
  // 읽고 나서 쓰므로 처음부터 쓰기 잠금을 잡는다.
  return step.immediate();
}
