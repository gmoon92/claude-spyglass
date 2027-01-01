/**
 * hit-rate/miss-candidates.ts — 설명 매칭 놓침 후보 고르기 (HR3a 5.1, 기획 1절 '후보를 뽑는 규칙', K1·K2·K8·K11)
 *
 * 입력(프롬프트·문서·호출·압축)을 받아 문서마다 판정 대기 후보와 강한 신호(다시 부름)를 센다. 이 파일은 순수하다.
 * 점수는 hit-rate/match.ts, 입력 읽기는 storage queries/hit-rate/match-inputs.ts, 묶기·캐시는 hit-rate/service.ts.
 *
 * 묶음(K8) = 사람 턴 + 다음 사람 턴 전까지의 자동 턴. 묶는 규칙은 judge.ts buildGroups 와 같다(사람·모름 턴이나
 *   새 세션에서 새 묶음). 후보는 출처가 "사람" 이고 원문이 있는 묶음에서만 낸다.
 *   다른 세션 메시지·예약 실행 묶음('instructed')은 히트율 재료(불림·다시 부름)만 센다 — 사용자가 친 글이 아니라 맞는지 물을 수 없다.
 *
 * 한 묶음 × 한 문서가 후보가 되려면:
 *  1. 문서가 자동 호출 대상(스킬·에이전트, `disable-model-invocation` 아님 — K2), 설명이 있음.
 *  2. 그 묶음의 프로젝트에서 쓸 수 있었음 — 전역 문서이거나 프로젝트 문서 뿌리의 폴더 이름 = 묶음 프로젝트.
 *     묶음 시각이 카탈로그가 처음 본 시각보다 앞서면 그때 있었는지 몰라 뺀다(보류 — 기획 1절 2번).
 *  3. 겹침이 문턱을 넘음(qualifies) — 이름이 그대로 나왔거나, 점수 ≥ MIN_SCORE 이고 겹친 구간 ≥ 2.
 *  4. 그 묶음에서 불리지 않음(Skill·Agent 호출, `/이름`).
 *  5. 지침 적용 중이 아님(K11) — 같은 세션에서 앞서 불렀고 그 뒤 압축이 없었으면 뺀다.
 *  6. 그 묶음에서 문턱을 넘은 **다른** 문서가 불렸으면 묶음째 뺀다(기획 1절 3번 조건 3 — 필요를 비슷한 문서가 채웠다).
 *  그 뒤 한 묶음에 점수 높은 문서 최대 2개(기획 1절 4번).
 *
 * 다시 부름(recall_miss, 강한 신호 — K1·1절 5번): 묶음에서 안 불렸는데 같은 묶음 뒤 프롬프트나 같은 세션 바로 다음 묶음이 `/이름` 이고,
 *   지금 묶음 프롬프트가 그 문서와 겹치는 말이 하나라도 있음(점수 > 0 또는 이름). 겹침 조건은 "작업 뒤 습관처럼 /commit"
 *   같은 무관한 다음 호출을 놓침으로 세지 않으려고 더했다. 다시 부름으로 센 묶음은 그 문서의 판정 대기 후보에서 뺀다.
 *
 * @module server/hit-rate/miss-candidates
 */

import { hideSecrets } from '@spyglass/types';
import { posix } from 'node:path';
import type { PromptInstruction, PromptOrigin } from '../hook/prompt-origin';
import { buildMatchIndex, excerptAround, overlapSpans, scorePrompt, tokenize, type DocScore, type MatchIndex, type Token } from './match';

/** 이름이 안 나왔을 때 후보 문턱(0~1). 운영 사본 상위 문서 사례로 맞춘 값 — 보고서 표 참고. */
export const MIN_SCORE = 0.5;
/** 이름이 안 나왔을 때 필요한 겹친 원문 구간 수. 한 낱말의 두 글자 조각 여럿이 점수를 부풀리지 않게. */
export const MIN_SPANS = 2;
/** 한 묶음에 낼 후보 문서 수(기획 1절 4번). */
export const PER_GROUP = 2;
/** 문서마다 들고 있을 후보 상한 — 화면은 판정 안 된 것 중 위 5개만 쓴다. 판정이 쌓여도 다음 후보가 남게 넉넉히. */
export const PER_DOC_KEEP = 50;

export interface CandidatePrompt {
  session_id: string;
  turn_id: string;
  timestamp: number;
  origin: PromptOrigin;
  /** 사람이 치지 않은 새 지시면 그 종류(judge.ts JudgePrompt 와 같다). */
  instruction?: PromptInstruction | null;
  project: string | null;
  /** `/이름` 직접 호출이면 그 이름. */
  direct_doc: string | null;
  text: string | null;
}

export interface CandidateDoc {
  kind: 'skill' | 'agent' | 'command';
  name: string;
  description: string | null;
  auto_invocable: boolean;
  /** 전역(사용자·플러그인 등) 문서면 true. */
  global: boolean;
  /** 프로젝트 문서 뿌리들의 폴더 이름(= project_name). */
  projects: string[];
  first_seen_at: number;
}

export interface CandidateCall {
  session_id: string;
  turn_id: string;
  kind: 'skill' | 'agent';
  name: string;
  timestamp: number;
}

export interface MissCandidate {
  session_id: string;
  /** 묶음의 사람 턴 id(판정 키). */
  turn_id: string;
  /** 묶음에 든 턴 id 전부 — 대신 한 일(도구 수)을 셀 때 쓴다. */
  turn_ids: string[];
  at: number;
  score: number;
  name_hit: boolean;
  /** 프롬프트 안 원문 그대로의 겹친 말(최대 5). */
  overlap: string[];
  /** 첫 겹친 말 주변 최대 160자. */
  excerpt: string;
}

export interface DocCandidates {
  kind: 'skill' | 'agent';
  name: string;
  /** 이 문서를 쓸 수 있었던 사람 턴 묶음 수(원문이 있는 것). */
  human_turns: number;
  /** 이 문서를 쓸 수 있었던 사람 턴 묶음 중 불린 수(Skill·Agent 호출 또는 `/이름`). */
  called_turns: number;
  /** 다시 부름(강한 신호) 묶음 수. */
  recall_miss: number;
  /** `/이름` 으로 다시 불렀지만 앞 프롬프트와 겹침이 없어 놓침에 넣지 않은 묶음 수(개발자 표 "다시 부름(겹침 없음) n"). */
  recall_no_overlap: number;
  /** 점수 높은 순, 같으면 최근 먼저. 최대 PER_DOC_KEEP. */
  candidates: MissCandidate[];
}

export interface MissCandidatesResult {
  docs: DocCandidates[];
  /**
   * 문서별 `/이름` 직접 호출 묶음 수 — 명령·자동 호출 대상이 아닌 문서까지 모두(화면은 K2 문서에 이 수만 보인다).
   * 0 인 문서는 없다.
   */
  direct_calls: Array<{ kind: string; name: string; turns: number }>;
  summary: {
    /** 원문이 있는 사람 턴 묶음 수. */
    human_turns: number;
    /** 자동으로 분류돼 사람 턴에서 빠진 턴 수(알림·도구가 넣은 지시 등 — 개발자 표 "자동 턴 n(빠짐)"). */
    auto_turns: number;
    /** 원문이 지워져 볼 수 없는 사람 턴 묶음 수. */
    no_text_turns: number;
    /** 문턱을 넘은 다른 문서가 불려 뺀 묶음 수(규칙 6). */
    served_turns: number;
    /** 지침 적용 중이라 뺀 (묶음, 문서) 수(K11). */
    guided_pairs: number;
  };
}

interface Group {
  session_id: string;
  turn_id: string;
  at: number;
  origin: PromptOrigin | 'auto-only' | 'instructed';
  project: string | null;
  text: string | null;
  direct: string | null;
  turnIds: string[];
  /** 모델이 부른 문서 + 묶음 첫 프롬프트의 `/이름`. */
  called: Set<string>;
  /** 같은 묶음 안 뒤 프롬프트의 `/이름`(같은 턴에 프롬프트가 둘 이상) — 다시 부름 판정용 이름. */
  laterDirect: Set<string>;
}

const docKey = (kind: string, name: string): string => `${kind}\u0000${name}`;

/** 호출 이름 → 맞춰 볼 이름들(`plugin:skill` 은 뒤 부분도). */
function nameVariants(name: string): string[] {
  const colon = name.lastIndexOf(':');
  return colon >= 0 ? [name, name.slice(colon + 1)] : [name];
}

function buildGroups(prompts: ReadonlyArray<CandidatePrompt>): { groups: Group[]; byTurn: Map<string, Group> } {
  const sorted = [...prompts].sort((a, b) =>
    a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : a.timestamp - b.timestamp,
  );
  const groups: Group[] = [];
  const byTurn = new Map<string, Group>();
  let cur: Group | null = null;
  for (const p of sorted) {
    const key = `${p.session_id}\u0000${p.turn_id}`;
    const existing = byTurn.get(key);
    if (existing) {
      // 한 턴에 프롬프트가 둘 이상 — 뒤 프롬프트의 `/이름` 은 같은 묶음 안 다시 부름 후보다.
      if (p.direct_doc && p.direct_doc !== existing.direct) existing.laterDirect.add(p.direct_doc);
      continue;
    }
    const newSession = cur === null || cur.session_id !== p.session_id;
    if (p.origin !== 'auto' || p.instruction || newSession) {
      cur = {
        session_id: p.session_id,
        turn_id: p.turn_id,
        at: p.timestamp,
        origin: p.origin !== 'auto' ? p.origin : p.instruction ? 'instructed' : 'auto-only',
        project: p.project,
        text: p.text,
        direct: p.direct_doc,
        turnIds: [],
        called: new Set(),
        laterDirect: new Set(),
      };
      groups.push(cur);
    }
    else if (p.direct_doc) cur!.laterDirect.add(p.direct_doc);
    cur!.turnIds.push(p.turn_id);
    byTurn.set(key, cur!);
  }
  return { groups, byTurn };
}

/** 문턱 — 이름이 나왔거나, 점수와 겹친 구간 수가 둘 다 넘음. */
export function qualifies(s: DocScore, spanCount: number): boolean {
  return s.name_hit || (s.score >= MIN_SCORE && spanCount >= MIN_SPANS);
}

export interface MissCandidatesInput {
  prompts: ReadonlyArray<CandidatePrompt>;
  docs: ReadonlyArray<CandidateDoc>;
  calls: ReadonlyArray<CandidateCall>;
  /** 압축 시각(세션별). 없으면 압축이 없었던 것으로 본다. */
  compactions?: ReadonlyArray<{ session_id: string; at: number }>;
}

export function findMissCandidates(input: MissCandidatesInput): MissCandidatesResult {
  // 같은 (종류, 이름) 은 한 문서로 — 같은 파일이 여러 프로젝트에 있으면 범위를 합친다(5.0 같은 파일 합치기와 같은 단위).
  const docs = new Map<string, CandidateDoc>();
  for (const d of input.docs) {
    if (d.kind === 'command' || !d.auto_invocable) continue;
    const k = docKey(d.kind, d.name);
    const prev = docs.get(k);
    if (!prev) docs.set(k, { ...d, projects: [...d.projects] });
    else {
      prev.global ||= d.global;
      for (const p of d.projects) if (!prev.projects.includes(p)) prev.projects.push(p);
      prev.first_seen_at = Math.min(prev.first_seen_at, d.first_seen_at);
      if (!prev.description?.trim() && d.description?.trim()) prev.description = d.description;
    }
  }
  const { groups, byTurn } = buildGroups(input.prompts);
  // 사람 턴·새 지시의 원문을 한 번만 나눠 색인(프롬프트 쪽 희소도)과 점수에 같이 쓴다.
  const tokensOf = new Map<Group, Token[]>();
  for (const g of groups) if ((g.origin === 'human' || g.origin === 'instructed') && g.text?.trim() && !g.direct) tokensOf.set(g, tokenize(g.text));
  const index: MatchIndex = buildMatchIndex(
    [...docs].map(([key, d]) => ({ key, name: d.name, description: d.description })),
    [...tokensOf.values()],
  );
  const byName = new Map<string, string[]>();
  for (const [k, d] of docs) for (const v of nameVariants(d.name)) byName.set(v, [...(byName.get(v) ?? []), k]);
  const keysOfName = (name: string): string[] => nameVariants(name).flatMap((v) => byName.get(v) ?? []);
  const laterKeys = (g: Group): Set<string> => new Set([...g.laterDirect].flatMap(keysOfName));

  for (const g of groups) if (g.direct) for (const k of keysOfName(g.direct)) g.called.add(k);
  // 세션별 문서 호출 시각(지침 적용 중 판정)과 압축 시각.
  const callTimes = new Map<string, number[]>();
  for (const c of input.calls) {
    const g = byTurn.get(`${c.session_id}\u0000${c.turn_id}`);
    for (const k of keysOfName(c.name)) {
      if (!k.startsWith(`${c.kind}\u0000`)) continue;
      g?.called.add(k);
      const ck = `${c.session_id}\u0000${k}`;
      callTimes.set(ck, [...(callTimes.get(ck) ?? []), c.timestamp]);
    }
  }
  for (const g of groups) {
    if (!g.direct) continue;
    for (const k of keysOfName(g.direct)) {
      const ck = `${g.session_id}\u0000${k}`;
      callTimes.set(ck, [...(callTimes.get(ck) ?? []), g.at]);
    }
  }
  const compactionsOf = new Map<string, number[]>();
  for (const c of input.compactions ?? []) compactionsOf.set(c.session_id, [...(compactionsOf.get(c.session_id) ?? []), c.at]);
  const guided = (g: Group, k: string): boolean => {
    const before = (callTimes.get(`${g.session_id}\u0000${k}`) ?? []).filter((t) => t < g.at);
    if (before.length === 0) return false;
    const last = Math.max(...before);
    return !(compactionsOf.get(g.session_id) ?? []).some((t) => t > last && t < g.at);
  };

  const perDoc = new Map<string, DocCandidates>();
  for (const [k, d] of docs) {
    if (!index.docTokens.has(k)) continue; // 설명이 빈 문서 — 점수를 내지 않는다
    perDoc.set(k, { kind: d.kind as 'skill' | 'agent', name: d.name, human_turns: 0, called_turns: 0, recall_miss: 0, recall_no_overlap: 0, candidates: [] });
  }
  const available = (d: CandidateDoc, g: Group): boolean =>
    (d.global || (g.project !== null && d.projects.includes(g.project))) && d.first_seen_at <= g.at;

  const autoTurns = new Set(input.prompts.filter((p) => p.origin === 'auto').map((p) => `${p.session_id}\u0000${p.turn_id}`)).size;
  const summary = { human_turns: 0, auto_turns: autoTurns, no_text_turns: 0, served_turns: 0, guided_pairs: 0 };
  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i]!;
    const instructed = g.origin === 'instructed';
    if (g.origin !== 'human' && !instructed) continue;
    if (g.text === null || g.text.trim() === '') {
      if (!instructed) summary.no_text_turns += 1;
      continue;
    }
    if (!instructed) summary.human_turns += 1;
    const inScope = [...perDoc.keys()].filter((k) => available(docs.get(k)!, g));
    for (const k of inScope) {
      const d = perDoc.get(k)!;
      if (!instructed) d.human_turns += 1;
      // 같은 묶음 안 `/이름` 도 불린 묶음으로 센다 — 다시 부름이면 docRate 가 불림에서 뺀다(다음 묶음 경우와 같게).
      if (g.called.has(k) || laterKeys(g).has(k)) d.called_turns += 1;
    }
    if (g.direct) continue; // `/이름` 으로 시작한 묶음은 사용자가 고른 것 — 놓침 후보가 아니다
    const tokens = tokensOf.get(g)!;
    const scope = new Set(inScope);
    const scores = scorePrompt(index, g.text, tokens).filter((s) => scope.has(s.key));
    // 다시 부름(K1 강한 신호, 기획 msg_8148f5614961 결정 1): 같은 묶음 뒤 프롬프트 또는 같은 세션 바로 다음 묶음이 `/이름` 이고,
    //   이 묶음에서 모델이 안 불렀고, 프롬프트가 그 문서와 겹침(A2 매칭과 같은 조각·흔한 말 규칙 — 점수 > 0 또는 이름이 나옴).
    //   겹침이 없으면 습관처럼 부른 것으로 보고 놓침에 넣지 않는다 — 수는 recall_no_overlap 로 따로 센다(개발자 표).
    const next = groups[i + 1];
    const recallKeys = new Set(laterKeys(g));
    if (next && next.session_id === g.session_id && next.direct) for (const k of keysOfName(next.direct)) recallKeys.add(k);
    const scored = new Set(scores.map((s) => s.key));
    const recalled = new Set<string>();
    for (const k of recallKeys) {
      const d = perDoc.get(k);
      if (!d || !scope.has(k) || g.called.has(k)) continue;
      if (scored.has(k)) {
        d.recall_miss += 1;
        recalled.add(k);
      } else d.recall_no_overlap += 1;
    }
    if (instructed) continue;
    // 겹친 구간은 문턱 근처 문서만 만든다(문서 × 프롬프트 전부 만들면 콜드 계산이 몇 배 걸린다).
    const passing = scores
      .filter((s) => s.name_hit || s.score >= MIN_SCORE)
      .map((s) => ({ s, spans: overlapSpans(g.text!, tokens, s.shared) }))
      .filter(({ s, spans }) => qualifies(s, spans.length));
    if (passing.some(({ s }) => g.called.has(s.key))) {
      summary.served_turns += 1;
      continue;
    }
    let taken = 0;
    for (const { s, spans } of passing) {
      if (taken >= PER_GROUP) break;
      if (recalled.has(s.key)) continue;
      if (guided(g, s.key)) {
        summary.guided_pairs += 1;
        continue;
      }
      taken += 1;
      perDoc.get(s.key)!.candidates.push({
        session_id: g.session_id,
        turn_id: g.turn_id,
        turn_ids: g.turnIds,
        at: g.at,
        score: Math.round(s.score * 1000) / 1000,
        name_hit: s.name_hit,
        overlap: spans,
        excerpt: excerptAround(hideSecrets(g.text), spans[0]),
      });
    }
  }
  for (const d of perDoc.values()) {
    // 이름이 나온 것도 점수 순으로 둔다 — 제품 이름을 그냥 말한 프롬프트("spyglass 열기 문구가…")가 위를 덮지 않게.
    d.candidates.sort((a, b) => b.score - a.score || Number(b.name_hit) - Number(a.name_hit) || b.at - a.at);
    // 같은 글을 여러 번 붙여 넣은 프롬프트(작업 지시 머리말 등)는 한 사례로 — 최근 것을 남긴다.
    const seen = new Map<string, MissCandidate>();
    for (const c of d.candidates) {
      const k = c.excerpt.toLowerCase();
      const prev = seen.get(k);
      if (!prev || c.at > prev.at) seen.set(k, prev ? { ...c, score: prev.score } : c);
    }
    d.candidates = [...seen.values()].slice(0, PER_DOC_KEEP);
  }
  // 직접 호출 수 — 후보 대상이 아닌 문서(명령·K2)도 센다. 같은 (종류, 이름) 은 한 번.
  const allByName = new Map<string, Set<string>>();
  for (const d of input.docs) for (const v of nameVariants(d.name)) allByName.set(v, (allByName.get(v) ?? new Set()).add(docKey(d.kind, d.name)));
  const directCount = new Map<string, number>();
  for (const g of groups) {
    if ((g.origin !== 'human' && g.origin !== 'instructed') || !g.direct) continue;
    const keys = new Set(nameVariants(g.direct).flatMap((v) => [...(allByName.get(v) ?? [])]));
    for (const k of keys) directCount.set(k, (directCount.get(k) ?? 0) + 1);
  }
  const direct_calls = [...directCount].map(([k, turns]) => {
    const [kind, name] = k.split('\u0000') as [string, string];
    return { kind, name, turns };
  });
  return { docs: [...perDoc.values()], direct_calls, summary };
}

/** 프로젝트 문서 뿌리 → project_name(뿌리의 마지막 폴더 — 세션 project_name 과 같은 규칙). */
export function projectOfRoot(root: string): string {
  return posix.basename(root.replace(/\/+$/, ''));
}
