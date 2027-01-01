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
import { docKey, listCompactionTimes, listMatchCalls, listMatchDocs, listMatchPrompts, type MatchDocRow } from '@spyglass/storage';
import { stripToolNotices } from '@spyglass/types';
import { promptInputOf } from '../hook/prompt-origin';
import { directDocOfPrompt } from './direct-call';
import { findMissCandidates, projectOfRoot, type MissCandidatesResult } from './miss-candidates';
import type { DocHealthRow } from '../docs-health/overview';
import { docCopyRules } from '../docs-health/doc-copies';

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
    ...promptInputOf(p, p.text),
    project: p.project,
    direct_doc: directDocOfPrompt(p.slash_command, p.text),
    // 사람 글에 붙은 Orca 알림은 사람이 친 말이 아니다 — 걷어 낸 글로 점수·발췌를 만든다.
    text: p.text === null ? null : stripToolNotices(p.text),
  }));
  // 모든 벌을 넘긴다 — 쓸 수 있던 프로젝트와 직접 부른 수는 벌마다 본다. 설명은 앞의 것을 쓰므로(findMissCandidates)
  //   화면에 보이는 기준 벌을 맨 앞에 둔다. 기준 벌이 수동 전용이면 모델이 부를 수 있는 벌 가운데서 고른다.
  const { definitionOf } = docCopyRules(db, range.project);
  const copiesOfDoc = new Map<string, MatchDocRow[]>();
  for (const d of listMatchDocs(db)) {
    const key = docKey(d.kind, d.name);
    const copies = copiesOfDoc.get(key);
    if (copies) copies.push(d); else copiesOfDoc.set(key, [d]);
  }
  const ordered = [...copiesOfDoc.values()].flatMap((copies) => {
    const auto = copies.filter((d) => d.auto_invocable);
    const first = definitionOf(auto.length > 0 ? auto : copies);
    return [first, ...copies.filter((d) => d !== first)];
  });
  const docs = ordered.map((d) => ({
    kind: d.kind,
    name: d.name,
    description: d.description,
    auto_invocable: d.auto_invocable,
    global: GLOBAL_SOURCES.has(d.source) || (d.source !== 'projectSettings' && !d.source_root),
    projects: d.source === 'projectSettings' && d.source_root ? [projectOfRoot(d.source_root)] : [],
    first_seen_at: d.first_seen_at,
  }));
  const calls = listMatchCalls(db, r);
  return findMissCandidates({ prompts, docs, calls, compactions: listCompactionTimes(db, r, calls.map((c) => c.session_id)) });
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
