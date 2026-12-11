/**
 * hit-rate/miss-service.ts — 설명 매칭 놓침 후보 계산 (HR3a 5.1) — DB 읽기 + 순수 고르기 잇기
 *
 * 문서 건강 계산(docs-health compute-worker, 메인 스레드 밖)이 규칙 놓침과 함께 부른다. 결과는 문서 건강 결과 캐시에
 * 같이 들어가고(hit-rate/service, 5분 + 배경 다시 계산), 저장하지 않는다 — 원문 조각(겹친 말·발췌)을 DB 에 새로 쓰지 않으려고.
 * 운영 사본 30일 사람 턴 632개 기준 계산이 수십 ms 라(보고서) 하루 1번 따로 돌릴 표를 두지 않았다.
 *
 * 순서: storage listMatchPrompts·listMatchDocs·listMatchCalls → 출처·직접 호출 정리 → 압축(문서를 부른 세션만) →
 *   miss-candidates findMissCandidates.
 *
 * @module server/hit-rate/miss-service
 */

import type { Database } from 'bun:sqlite';
import { getEventsByTypesInRange, listMatchCalls, listMatchDocs, listMatchPrompts } from '@spyglass/storage';
import { stripToolNotices } from '@spyglass/types';
import { classifyPromptOrigin, type PromptOrigin } from '../hook/prompt-origin';
import { directDocOfPrompt } from './direct-call';
import { findMissCandidates, projectOfRoot, type MissCandidatesResult } from './miss-candidates';
import type { DocHealthRow } from '../docs-health/overview';

const ORIGINS: ReadonlySet<string> = new Set(['human', 'auto', 'unknown']);
const COMPACTION_EVENT_LIMIT = 5_000;
const GLOBAL_SOURCES: ReadonlySet<string> = new Set(['userSettings', 'plugin', 'policySettings', 'built-in', 'bundled']);

export interface MissRange {
  from: number;
  to: number;
  project?: string;
}

export function computeMissCandidates(db: Database, range: MissRange): MissCandidatesResult {
  const r = { fromTs: range.from, toTs: range.to, project: range.project };
  const prompts = listMatchPrompts(db, r).map((p) => ({
    session_id: p.session_id,
    turn_id: p.turn_id,
    timestamp: p.timestamp,
    // 저장된 출처(DF3)가 먼저, 미분류는 같은 분류기로 원문을 본다 — hit-rate/service computeRuleMisses 와 같다.
    origin: (p.stored_origin && ORIGINS.has(p.stored_origin) ? p.stored_origin : classifyPromptOrigin(p.text)) as PromptOrigin,
    project: p.project,
    direct_doc: directDocOfPrompt(p.slash_command, p.text),
    // 사람 글에 붙은 Orca 알림은 사람이 친 말이 아니다 — 걷어 낸 글로 점수·발췌를 만든다.
    text: p.text === null ? null : stripToolNotices(p.text),
  }));
  const docs = listMatchDocs(db).map((d) => ({
    kind: d.kind,
    name: d.name,
    description: d.description,
    auto_invocable: d.auto_invocable,
    global: GLOBAL_SOURCES.has(d.source) || (d.source !== 'projectSettings' && !d.source_root),
    projects: d.source === 'projectSettings' && d.source_root ? [projectOfRoot(d.source_root)] : [],
    first_seen_at: d.first_seen_at,
  }));
  const calls = listMatchCalls(db, r);
  return findMissCandidates({ prompts, docs, calls, compactions: loadCompactions(db, range, calls.map((c) => c.session_id)) });
}

/** 문서를 부른 세션의 압축 시각 — 지침 적용 중(K11) 판정에만 쓴다. hit-rate/service loadCompactions 와 같은 출처. */
function loadCompactions(db: Database, range: MissRange, sessionIds: string[]): Array<{ session_id: string; at: number }> {
  const out: Array<{ session_id: string; at: number }> = [];
  for (const sessionId of [...new Set(sessionIds)].sort()) {
    const events = getEventsByTypesInRange(db, {
      eventTypes: ['PreCompact', 'SessionStart', 'PostCompact'],
      fromTs: range.from,
      toTs: range.to,
      sessionId,
      limit: COMPACTION_EVENT_LIMIT,
    });
    for (const e of events) {
      if (e.event_type === 'SessionStart' && e.source !== 'compact') continue;
      out.push({ session_id: e.session_id, at: e.timestamp });
    }
  }
  return out;
}

/**
 * 문서 건강 결과에 놓침 후보를 붙인다 — `miss` 전체(서버 안 값)와 문서 행의 `recall_miss`(다시 부름, 강한 신호 — K1 분모)·
 * `called_groups`(불린 사람 턴 묶음 수 — 규칙 없는 문서의 rate.called, overview docRate).
 * 문서 행은 (종류, 이름) 으로 맞춘다. 후보 계산 대상이 아닌 문서(명령·자동 호출 대상 아님·설명 없음)는 0.
 */
export function attachMissCandidates<T extends { docs: DocHealthRow[] }>(value: T, miss: MissCandidatesResult): T & { miss: MissCandidatesResult } {
  const byKey = new Map(miss.docs.map((d) => [`${d.kind}\u0000${d.name}`, d]));
  return {
    ...value,
    docs: value.docs.map((row) => {
      const d = byKey.get(`${row.kind}\u0000${row.name}`);
      return d ? { ...row, recall_miss: d.recall_miss, called_groups: d.called_turns } : { ...row, recall_miss: 0 };
    }),
    miss,
  };
}
