/**
 * batch-results — 묶음 이벤트(PostToolBatch)에 한 벌 더 든 큰 도구 결과를 빼고, 읽을 때 채운다.
 *
 * 같은 결과가 도구 호출의 훅 원문(request_payloads)과 묶음 이벤트(claude_events)에 따로 저장된다. 글자까지 똑같은 결과가
 * 전체의 약 8%(3.1GB 사본에서 255MB, 대부분 브라우저 화면 사진)라, 새로 저장하는 묶음부터 그 결과를 빼고 크기만 남긴다.
 *
 *  - 빼는 것은 훅 원문이 **이미 저장돼 있고** 결과가 글자까지 같을 때뿐이다. 원문이 없거나 늦거나 풀지 못하면 그대로 둔다.
 *  - 뺀 자리에는 tool_response_omitted(크기와 해시)를 둔다. 옛 기록에는 없다 — 읽는 쪽은 두 모양을 모두 다룬다.
 *  - 두 기록은 같은 보존 기준으로 지워진다. 도구가 도는 동안 기준 시각이 지나간 호출만 원문이 먼저(하루 안) 지워진다.
 *
 * 외부 노출: omitStoredResults, restoreOmittedResults, toolResultSize, OMIT_MIN_CHARS
 */
import type { Database } from 'bun:sqlite';
import { decodeText } from '../payload-codec';
import { getActiveKey } from '../runtime/encryption';

/** 이보다 짧은 결과는 빼지 않는다 — 줄어드는 양이 거의 같고, 견줄 일만 는다. */
export const OMIT_MIN_CHARS = 16_384;
const OMITTED = 'tool_response_omitted';

export interface OmittedResult {
  /** 모델에 실린 바이트와 이미지·문서 조각 수(toolResultSize). */
  bytes: number;
  media: number;
  /** 결과 JSON 의 글자 수와 해시 — 채울 때 같은 결과인지 확인한다. */
  chars: number;
  sha256: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** 모델에 실린 결과의 바이트. 이미지·문서 조각은 세지 않고 개수만 돌려준다. */
function resultSize(response: unknown): { bytes: number; media: number } {
  if (response == null) return { bytes: 0, media: 0 };
  if (typeof response === 'string') return { bytes: Buffer.byteLength(response), media: 0 };
  if (!Array.isArray(response)) return { bytes: Buffer.byteLength(JSON.stringify(response)), media: 0 };
  let bytes = 0;
  let media = 0;
  for (const block of response) {
    if (block?.type === 'image' || block?.type === 'document') media++;
    else bytes += Buffer.byteLength(typeof block?.text === 'string' ? block.text : JSON.stringify(block) ?? '');
  }
  return { bytes, media };
}

/** 묶음 안 도구 호출 하나의 결과 크기 — 결과를 뺀 호출은 남겨 둔 크기를 준다. */
export function toolResultSize(call: Json): { bytes: number; media: number } {
  const omitted = call?.[OMITTED] as OmittedResult | undefined;
  return omitted ? { bytes: omitted.bytes, media: omitted.media } : resultSize(call?.tool_response);
}

const sha256 = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex');

/** 그 도구 호출의 훅 원문에 든 결과(JSON 글자). 원문이 없거나 풀지 못하면 null. */
function storedResult(db: Database, sessionId: string, toolUseId: unknown): string | null {
  if (typeof toolUseId !== 'string') return null;
  const row = db.query(`
    SELECT p.payload, p.payload_algo FROM requests r JOIN request_payloads p ON p.request_id = r.id
    WHERE r.tool_use_id = ? AND +r.session_id = ? AND r.event_type = 'tool' LIMIT 1`,
  ).get(toolUseId, sessionId) as { payload: string | null; payload_algo: string | null } | null;
  if (!row) return null;
  try {
    return JSON.stringify(JSON.parse(decodeText(row.payload, row.payload_algo, getActiveKey()) ?? '').tool_response) ?? null;
  } catch {
    return null;
  }
}

/** 호출 하나의 칸 하나를 자리를 지켜 바꾼다 — 채운 뒤 글자가 처음과 같게. */
const replaceKey = (call: Json, from: string, to: string, value: unknown): Json =>
  Object.fromEntries(Object.entries(call).map(([k, v]) => (k === from ? [to, value] : [k, v])));

function mapCalls(payload: string, change: (call: Json) => Json): string {
  let body: Json;
  try {
    body = JSON.parse(payload);
  } catch {
    return payload;
  }
  if (!Array.isArray(body?.tool_calls)) return payload;
  let changed = false;
  const calls = body.tool_calls.map((c: Json) => {
    const next = c && typeof c === 'object' ? change(c) : c;
    if (next !== c) changed = true;
    return next;
  });
  return changed ? JSON.stringify({ ...body, tool_calls: calls }) : payload;
}

/** 저장할 묶음 이벤트에서 훅 원문과 똑같은 큰 결과를 뺀다. 뺄 것이 없으면 받은 글을 그대로 돌려준다. */
export function omitStoredResults(db: Database, sessionId: string, payload: string): string {
  if (payload.length < OMIT_MIN_CHARS) return payload;
  return mapCalls(payload, (call) => {
    // 훅이 막은 호출은 결과 글에서 센다(hub-measure-events getHookBlockStats).
    if (call.tool_response == null || (typeof call.tool_response === 'string' && call.tool_response.startsWith('PreToolUse:'))) return call;
    const text = JSON.stringify(call.tool_response);
    if (text.length < OMIT_MIN_CHARS || storedResult(db, sessionId, call.tool_use_id) !== text) return call;
    const omitted: OmittedResult = { ...resultSize(call.tool_response), chars: text.length, sha256: sha256(text) };
    return replaceKey(call, 'tool_response', OMITTED, omitted);
  });
}

/** 뺀 결과를 훅 원문에서 채운다. 원문이 지워졌거나 달라졌으면 크기 표시를 그대로 둔다. */
export function restoreOmittedResults(db: Database, sessionId: string, payload: string): string {
  if (!payload.includes(`"${OMITTED}"`)) return payload;
  return mapCalls(payload, (call) => {
    const omitted = call[OMITTED] as OmittedResult | undefined;
    if (!omitted) return call;
    const text = storedResult(db, sessionId, call.tool_use_id);
    return text !== null && sha256(text) === omitted.sha256 ? replaceKey(call, OMITTED, 'tool_response', JSON.parse(text)) : call;
  });
}
