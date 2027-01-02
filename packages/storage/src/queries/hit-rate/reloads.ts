/**
 * queries/hit-rate/reloads.ts — 압축 뒤 Claude Code 가 다시 실은 스킬
 *
 * 압축되면 앞서 부른 스킬의 글은 대화에서 빠지고, 최근에 부른 것부터 일정한 양까지 system 메시지 하나로 다시 실린다.
 * 그 메시지는 다음 압축까지 모든 본 대화 요청에 남는다. 그래서 압축 뒤의 요청 하나만 보면 안다.
 *
 * 호출자: server `hit-rate/service.ts`(규칙 판정).
 */
import type { Database } from 'bun:sqlite';
import { MAIN_THREAD_CONDITION } from '../proxy';
import { readPayloadChunks } from '../proxy-payload';

const HEAD = 'The following skills were invoked EARLIER in this session';
/** 이름 줄. 스킬의 글에 같은 제목이 있을 수 있어 바로 밑의 Path 줄까지 본다. */
const NAME = /^### Skill: (.+)\nPath: /gm;
/** 본문을 못 읽는 요청이 있으면 그다음 것을 본다. */
const TRIES = 3;

/** 압축 한 번. 끝났다는 표시(at)보다 글이 먼저 적히기도 해서 from 부터 본다. */
export interface CompactionSpan {
  from: number;
  at: number;
  /** from 이 이 압축을 시작한 뒤인 것이 분명한가. */
  begun: boolean;
}

/**
 * 압축이 끝난 뒤의 요청으로 정한다. 없으면 from 부터의 것을 보는데, 압축을 시작하기 전의 요청에는 앞 압축이 실은 글이 남아 있어
 * 시작한 때를 알 때만 그런다.
 * @returns 다시 실린 스킬의 이름. 볼 요청이 없으면(프록시를 쓰지 않거나 본문이 지워짐) null.
 */
export function listReloadedSkills(db: Database, sessionId: string, compaction: CompactionSpan, before: number): ReadonlySet<string> | null {
  const requests = db.query(`SELECT id, payload, payload_algo, payload_manifest_algo, payload_manifest FROM proxy_requests
    WHERE session_id = ? AND timestamp >= ? AND timestamp <= ? AND ${MAIN_THREAD_CONDITION}
    ORDER BY timestamp LIMIT ${TRIES}`);
  for (const [from, to] of [[compaction.at, before], ...(compaction.begun ? [[compaction.from, compaction.at - 1] as const] : [])] as const) {
    for (const row of requests.all(sessionId, from, to) as Array<Parameters<typeof readPayloadChunks>[1]>) {
      const chunks = readPayloadChunks(db, row);
      if (chunks) return namesIn(chunks);
    }
  }
  return null;
}

/** 그 대화의 기록 파일. 모르면 null. */
export function getTranscriptPath(db: Database, sessionId: string): string | null {
  const row = db.query('SELECT transcript_path AS path FROM claude_events WHERE session_id = ? AND transcript_path IS NOT NULL ORDER BY timestamp DESC LIMIT 1')
    .get(sessionId) as { path: string } | null;
  return row?.path ?? null;
}

function namesIn(chunks: readonly string[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const chunk of chunks) {
    if (!chunk.includes(HEAD)) continue;
    const message = JSON.parse(chunk) as { role?: string; content?: string | Array<{ text?: string }> };
    if (message.role !== 'system') continue; // 사용자나 도구의 글이 그 문장을 옮겨 적은 것일 수 있다
    for (const text of typeof message.content === 'string' ? [message.content] : (message.content ?? []).map((b) => b.text ?? '')) {
      const at = text.indexOf(HEAD);
      if (at >= 0) for (const [, name] of text.slice(at).matchAll(NAME)) names.add(name!.trim());
    }
  }
  return names;
}
