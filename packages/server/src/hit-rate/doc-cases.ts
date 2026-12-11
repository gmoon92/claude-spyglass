/**
 * hit-rate/doc-cases.ts — 문서 하나의 판정 대기·판정 기록·히트율 구성 응답 만들기 (HR3a 5.1)
 *
 * GET /api/docs-health/docs/:docId/cases 의 data 를 만든다. 순수하다 — DB 읽기는 routes/docs-health-cases.ts.
 * 계약: 웹 중간 대장 초안 + 합의(2026-12-11) — 필드 설명은 DocCasesData.
 *
 * 판정 대기(pending): 설명 매칭 후보(miss-candidates) 중 판정이 없는 것 + 넓은 규칙(K9) 사례(서명이 한 단어인 규칙의
 *   손 실행 근거 — 판정 카드로 보내 "맞음" 만 놓침으로 센다). 점수 높은 순으로 매칭 후보를 먼저, 넓은 규칙 사례를 뒤에, 합쳐 최대 5개.
 * 히트율 구성(rate, K1): 분모 = called + rule_miss + recall_miss + judged_miss (웹이 계산, K5·K10 도 웹).
 * 넣을 말·반례(suggest, HR3b): hit-rate/suggest buildSuggest — 판정된 사례만. 복사문은 웹이 이 4필드로 만든다(가리기 포함).
 *
 * @module server/hit-rate/doc-cases
 */

import { docRate, type DocHealthRow } from '../docs-health/overview';
import type { DocCandidates, MissCandidatesResult } from './miss-candidates';
import type { RuleHit } from './judge';
import { isEmptyDescription } from './match';
import { buildSuggest } from './suggest';

/** 화면에 보일 판정 대기 최대 수(기획 1절 4번). */
export const PENDING_LIMIT = 5;
/** 이보다 사람 턴이 적으면 화면이 "판정할 만큼 쌓이지 않았습니다" 로 보인다(기획 1절 상태 변형). */
export const HUMAN_TURNS_MIN = 20;
/** 대신 한 일 — 도구 이름 최대 수. */
export const INSTEAD_TOOLS_LIMIT = 3;

export type Verdict = 'yes' | 'no' | 'unknown';

export interface CaseVerdict {
  turn_id: string;
  session_id: string;
  turn_at: number;
  verdict: Verdict;
  judged_at: number;
  excerpt: string | null;
}

export interface PendingCase {
  turn_id: string;
  session_id: string;
  at: number;
  excerpt: string | null;
  excerpt_source: 'raw' | 'summary' | null;
  /** 0~1. 넓은 규칙 사례는 점수가 없어 null. */
  score: number | null;
  name_hit: boolean;
  /** 발췌 안 원문 그대로의 겹친 말(최대 5). 넓은 규칙 사례는 발췌에 보이는 서명. */
  overlap: string[];
  instead_tools: string[];
  /** 'match' = 설명 매칭 후보, 'broad-rule' = 넓은 규칙(K9) 사례. */
  source: 'match' | 'broad-rule';
}

export interface JudgedCase {
  turn_id: string;
  session_id: string;
  at: number;
  excerpt: string | null;
  excerpt_source: 'raw' | 'summary' | null;
  verdict: Verdict;
  judged_at: number;
}

export interface DocCasesData {
  doc_id: number;
  /** K2. false 면 후보·히트율 대신 직접 호출 수만. */
  auto_invocable: boolean;
  /** 설명이 비어 점수를 내지 않음. */
  description_empty: boolean;
  description: string | null;
  /** 이 문서를 쓸 수 있었던 사람 턴 묶음 수(기간). */
  human_turns: number;
  human_turns_min: number;
  /** `/이름` 직접 호출 묶음 수. */
  direct_calls: number;
  pending: PendingCase[];
  judged: JudgedCase[];
  rate: { called: number; rule_miss: number; recall_miss: number; judged_miss: number; misfire: number; held: number };
  /**
   * 개발자 표(2차)에만 보이는 빠진 수 — 히트율 분모에 들어가지 않는다.
   *  - auto_turns: 자동으로 분류돼 사람 턴에서 빠진 턴(알림·도구가 넣은 지시, 기간 전체)
   *  - recall_no_overlap: `/이름` 으로 다시 불렀지만 앞 프롬프트와 겹침이 없어 놓침에 넣지 않은 묶음(이 문서)
   */
  excluded: { auto_turns: number; recall_no_overlap: number };
  /** 2절(HR3b) — 판정이 부족하면 빈 배열. */
  suggest: { add_words: string[]; counter_words: string[]; missed_excerpts: string[]; counter_excerpts: string[] };
}

export interface DocCasesInput {
  doc: { id: number; kind: string; name: string; description: string | null; auto_invocable: boolean };
  /** 문서 건강 개요 행(같은 id, 없으면 같은 종류·이름). 중단 수를 읽는다. */
  row: DocHealthRow | undefined;
  /** 이 문서의 규칙 기반 놓침 결과(rule_hits 한 행 — 근거·서명 포함). 규칙이 없으면 undefined. */
  ruleHit: (RuleHit & { broad: boolean }) | undefined;
  miss: MissCandidatesResult;
  /** 이 문서의 판정(판정 시각 최근순, 기간 안). */
  verdicts: ReadonlyArray<CaseVerdict>;
  /** 묶음 턴 id 들 → 도구 사용 수 많은 순 이름. */
  toolsOf: (sessionId: string, turnIds: readonly string[]) => string[];
}

const emptySuggest = (): DocCasesData['suggest'] => ({ add_words: [], counter_words: [], missed_excerpts: [], counter_excerpts: [] });

/** 넓은 규칙 사례의 겹친 말 — 발췌에 보이는 서명. */
function signaturesIn(excerpt: string, signatures: readonly string[]): string[] {
  const lower = excerpt.toLowerCase();
  return signatures.filter((s) => lower.includes(s.toLowerCase())).slice(0, 5);
}

export function buildDocCases(input: DocCasesInput): DocCasesData {
  const { doc, row, miss, verdicts, ruleHit: rule } = input;
  const missDoc: DocCandidates | undefined = miss.docs.find((d) => d.kind === doc.kind && d.name === doc.name);
  const direct = miss.direct_calls.find((d) => d.kind === doc.kind && d.name === doc.name)?.turns ?? 0;
  // 후보 대상이 아닌 문서(명령)는 `/이름` 으로만 부르므로 자동 호출 대상 아님과 같게 보인다(계약 합의 6번).
  const autoInvocable = doc.auto_invocable && doc.kind !== 'command';
  const judgedTurns = new Set(verdicts.map((v) => v.turn_id));
  const candidateOf = new Map((missDoc?.candidates ?? []).map((c) => [c.turn_id, c]));

  const pending: PendingCase[] = [];
  if (autoInvocable) {
    for (const c of missDoc?.candidates ?? []) {
      if (pending.length >= PENDING_LIMIT) break;
      if (judgedTurns.has(c.turn_id)) continue;
      pending.push({
        turn_id: c.turn_id,
        session_id: c.session_id,
        at: c.at,
        excerpt: c.excerpt,
        excerpt_source: 'raw',
        score: c.score,
        name_hit: c.name_hit,
        overlap: c.overlap,
        instead_tools: input.toolsOf(c.session_id, c.turn_ids).slice(0, INSTEAD_TOOLS_LIMIT),
        source: 'match',
      });
    }
    if (rule?.broad) {
      for (const e of rule.evidence) {
        if (pending.length >= PENDING_LIMIT) break;
        if (judgedTurns.has(e.turn_id) || candidateOf.has(e.turn_id)) continue;
        pending.push({
          turn_id: e.turn_id,
          session_id: e.session_id,
          at: e.at,
          excerpt: e.command_excerpt,
          excerpt_source: 'raw',
          score: null,
          name_hit: false,
          overlap: signaturesIn(e.command_excerpt, rule.signatures),
          instead_tools: input.toolsOf(e.session_id, [e.turn_id]).slice(0, INSTEAD_TOOLS_LIMIT),
          source: 'broad-rule',
        });
      }
    }
  }

  const judged: JudgedCase[] = verdicts.map((v) => {
    const raw = candidateOf.get(v.turn_id)?.excerpt;
    return {
      turn_id: v.turn_id,
      session_id: v.session_id,
      at: v.turn_at,
      excerpt: raw ?? v.excerpt,
      excerpt_source: raw ? 'raw' : v.excerpt ? 'summary' : null,
      verdict: v.verdict,
      judged_at: v.judged_at,
    };
  });

  return {
    doc_id: doc.id,
    auto_invocable: autoInvocable,
    description_empty: isEmptyDescription(doc.description),
    description: doc.description,
    human_turns: missDoc?.human_turns ?? miss.summary.human_turns,
    human_turns_min: HUMAN_TURNS_MIN,
    direct_calls: direct,
    pending,
    judged,
    rate: (() => {
      // 개요 표(docs[].rate)와 같은 정의 — overview docRate 한 곳. K2 문서는 놓침을 세지 않는다.
      const judgedMiss = autoInvocable ? verdicts.filter((v) => v.verdict === 'yes').length : 0;
      const base = docRate(
        {
          turns: row?.turns ?? 0,
          rule: row?.rule ?? null,
          recall_miss: autoInvocable ? (missDoc?.recall_miss ?? 0) : 0,
          called_groups: missDoc?.called_turns ?? row?.called_groups,
        },
        judgedMiss,
      );
      return {
        called: base.called,
        rule_miss: autoInvocable ? base.rule_miss : 0,
        recall_miss: base.recall_miss,
        judged_miss: base.judged_miss,
        misfire: row?.interrupts ?? 0,
        held: rule?.held_turns ?? 0,
      };
    })(),
    excluded: {
      auto_turns: miss.summary.auto_turns ?? 0,
      recall_no_overlap: autoInvocable ? (missDoc?.recall_no_overlap ?? 0) : 0,
    },
    // 2절(HR3b): 판정된 사례의 발췌(원문 후보가 있으면 원문, 없으면 판정 행의 80자 요약)로만 만든다. K2 문서는 놓침이 없으니 없음.
    suggest: autoInvocable ? buildSuggest(judged.map((j) => ({ verdict: j.verdict, text: j.excerpt })), doc.description) : emptySuggest(),
  };
}
