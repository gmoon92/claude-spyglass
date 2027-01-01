/**
 * 대화마다 마지막 요청에 실린 도구를 적어 둔다(talk_tools, Migration 104).
 *
 * 필요할 때 불러오는 도구(defer_loading)는 설명이 보낸 글에 있어도 Claude 에게는 아직 들어가지 않은 것이다.
 * 그 요청의 글에 불러온 표시(tool_reference)가 있는 것만 적는다.
 * 본문은 며칠 뒤 보관 파일로 옮겨진다. 그 전에 적은 것만 남는다.
 *
 * 호출 흐름: server runtime/usage-sync.ts(쓰기 Worker) → countTalkTools
 */
import type { Database } from 'bun:sqlite';
import { SqliteArtifactStore } from '../../artifacts';
import { getActiveKey } from '../../runtime/encryption';
import { getLastMainManifest } from '../proxy';
import { parseManifest } from '../proxy-payload';

const LOOK_MS = 60_000;
/** 요청은 답이 끝난 뒤에 적히고 때는 보낸 때다. 오래 걸린 답을 놓치지 않게 겹쳐 본다. */
const OVERLAP_MS = 15 * 60_000;
const FIRST_MS = 7 * 24 * 60 * 60_000;

/** [이름, 글자 수, 영어 아닌 글자 수, 이 설명을 처음 본 때, 낱말·숫자·기호의 수(토큰은 이것으로 어림한다)] */
export type TalkTool = [name: string, chars: number, foreign: number, seen: number, words: number];

interface Work { lookedAt: number; queue: string[] }
const workOf = new WeakMap<Database, Work>();

/** 한 걸음에 대화 하나를 본다. 지금 더 볼 것이 없으면 true. */
export function countTalkTools(db: Database, now = Date.now()): boolean {
  let work = workOf.get(db);
  if (!work) workOf.set(db, work = { lookedAt: 0, queue: [] });
  if (work.queue.length === 0) {
    if (now - work.lookedAt < LOOK_MS) return true;
    const from = work.lookedAt === 0 ? now - FIRST_MS : work.lookedAt - OVERLAP_MS;
    work.queue = (db.query('SELECT DISTINCT session_id AS id FROM proxy_requests WHERE timestamp >= ? AND session_id IS NOT NULL').all(from) as Array<{ id: string }>).map((r) => r.id);
    work.lookedAt = now;
  }
  const sessionId = work.queue.shift();
  if (sessionId !== undefined) countOne(db, sessionId);
  return work.queue.length === 0;
}

function countOne(db: Database, sessionId: string): void {
  const sent = getLastMainManifest(db, sessionId);
  if (!sent) return;
  const known = db.query('SELECT at FROM talk_tools WHERE session_id = ?').get(sessionId) as { at: number } | null;
  if (known && known.at >= sent.at) return;
  const tools = toolsIn(db, parseManifest(sent.manifest));
  db.query('INSERT OR REPLACE INTO talk_tools (session_id, at, tools) VALUES (?, ?, ?)').run(sessionId, sent.at, JSON.stringify(tools));
}

interface Envelope { tools?: Array<{ $spyref?: number }>; messages?: Array<{ $spyref?: number }> }
interface ToolBody { name?: unknown; type?: unknown; defer_loading?: unknown }

const decoder = new TextDecoder();
const WORDS = /[A-Za-z]+|\d+|[^\w\s]/g;
const LOADED = /"type":"tool_reference","tool_name":"([^"]+)"/g;

function toolsIn(db: Database, ids: number[]): TalkTool[] {
  const store = new SqliteArtifactStore(db, 0, { key: getActiveKey() });
  const load = (wanted: number[]): string[] => store.loadByIds(wanted).map((b) => decoder.decode(b));
  const envelope = JSON.parse(load(ids.slice(0, 1))[0] ?? '{}') as Envelope;
  const idsOf = (refs: Envelope['tools']): number[] => (refs ?? []).flatMap((r) => (r.$spyref !== undefined && ids[r.$spyref] !== undefined ? [ids[r.$spyref]!] : []));

  const toolIds = idsOf(envelope.tools);
  const seenAt = new Map((db.query('SELECT id, first_seen_at AS at FROM artifacts WHERE id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(toolIds)) as Array<{ id: number; at: number }>).map((r) => [r.id, r.at]));
  const tools = load(toolIds).map((text, i) => ({ text, body: JSON.parse(text) as ToolBody, seen: seenAt.get(toolIds[i]!) ?? 0 }));
  const loaded = new Set<string>();
  if (tools.some((t) => t.body.defer_loading === true)) {
    for (const text of load(idsOf(envelope.messages))) for (const [, name] of text.matchAll(LOADED)) loaded.add(name!);
  }
  return tools.flatMap(({ text, body, seen }): TalkTool[] => {
    const name = String(body.name ?? body.type ?? '');
    return body.defer_loading === true && !loaded.has(name) ? [] : [[name, text.length, text.length - text.replace(/[^\x00-\x7f]/g, '').length, seen, text.match(WORDS)?.length ?? 0]];
  });
}
