/**
 * hit-rate/judge.ts — 사람 턴 묶음 단위 규칙 기반 놓침 판정 (HR2, ADR-009 2·3·4)
 *
 * 묶음 = 사람 턴 + 다음 사람 턴 전까지의 자동 턴. 다른 세션 메시지·예약 실행은 출처가 자동이지만 하던 일의 이어짐이 아니라
 * 새 지시라서 사람 턴처럼 새 묶음을 시작하고 똑같이 판정한다('instructed'). 규칙 문서마다:
 *  - 묶음에 규칙 스킬 호출 또는 `/이름` 직접 호출이 있으면 **불림**(명령이 함께 있어도 — 스킬이 실행한 것).
 *  - 없고 규칙 저장소 안에서 서명 명령을 실행했으면 **놓침**. 단, 같은 세션에서 앞서 그 문서를 불렀고 글이 아직 실려 있으면
 *    **불림(지침 적용 중, guided)**, 압축되어 실려 있는지 모르면 **보류(까닭 compacted)** 로 센다(standing.ts).
 *  - 대상이 로컬 주소(localhost·127.0.0.1·[::1])인 실행은 서명 판정에서 뺀다(결정 2, rules.ts targetsLocalAddress).
 *  - 출처를 모르는 묶음, 저장소를 못 정한 명령은 **보류**(CON-030). 자동 턴만 있는 묶음은 제외.
 * 파일 시스템은 `gitRootOf` 로 주입받는다 — 이 파일은 순수하다.
 *
 * 응답의 "턴" 은 사람 턴 묶음이다(called_turns·guided_turns·manual_turns·held_turns). called_turns 는 guided_turns 를 포함한다.
 *
 * @module server/hit-rate/judge
 */

import { posix } from 'node:path';
import type { HitRule } from './rules';
import { makeSignatureMatcher, targetsLocalAddress, type SignatureMatch } from './rules';
import type { PromptInstruction, PromptOrigin } from '../hook/prompt-origin';
import type { CompactionTime } from '@spyglass/storage';
import { makeStanding, type StandingInput } from './standing';

export interface JudgePrompt {
  session_id: string;
  turn_id: string;
  timestamp: number;
  origin: PromptOrigin;
  /** 사람이 치지 않은 새 지시(다른 세션 메시지·예약 실행)면 그 종류 — 자동 턴이지만 새 묶음을 시작한다. */
  instruction?: PromptInstruction | null;
  /** `/이름` 으로 시작한 프롬프트면 그 이름. */
  direct_doc: string | null;
}

export interface JudgeSkill {
  session_id: string;
  turn_id: string;
  name: string;
  /** 호출 시각(ms). 없으면 그 묶음의 시작 시각으로 본다. */
  timestamp?: number;
  /** 갈라 실행됐다. 그 묶음에서 부른 것이지만 뒤 묶음의 근거는 아니다. */
  forked?: boolean;
}

export interface JudgeCommand {
  session_id: string;
  turn_id: string;
  timestamp: number;
  /** 실행한 명령 원문. null = 원문 만료(판정에 쓰지 않음). */
  command: string | null;
  /** 훅이 남긴 실행 디렉터리. null = 모름. */
  cwd: string | null;
}

export interface JudgeInput {
  prompts: JudgePrompt[];
  skills: JudgeSkill[];
  commands: JudgeCommand[];
  /** 압축 기록. 없으면 압축이 없었던 것으로 본다. */
  compactions?: CompactionTime[];
  /** 기간보다 앞에서 부른 문서. */
  earlier?: ReadonlyArray<{ session_id: string; name: string; at: number }>;
}

export interface JudgeDeps {
  /** 디렉터리 → 저장소 루트. 경로가 없거나 저장소를 못 정하면 null/undefined(보류). */
  gitRootOf: (dir: string) => string | null | undefined;
  /** `cd ~/…` 를 풀 홈 디렉터리. 없으면 `~` 경로는 판정 불가. */
  homeDir?: string;
  /** 압축 뒤 다시 실린 스킬. 없으면 모른다고 본다. */
  reloaded?: StandingInput['reloaded'];
  /** 이 앞의 압축 기록은 지워져 없을 수 있다. 기본 0. */
  knownFrom?: number;
  /** 문서마다 근거 턴 최대 수(최근 것부터). 기본 20. */
  evidenceLimit?: number;
}

export interface RuleEvidence {
  session_id: string;
  turn_id: string;
  at: number;
  /** 맞은 명령 조각(최대 120자) — 화면은 가리기 대상 클래스로 그린다(CON-031). */
  command_excerpt: string;
}

export interface RuleHit {
  doc: string;
  kind: 'skill';
  signatures: string[];
  called_turns: number;
  /** 불린 묶음 중 손으로 했지만 지침 적용 중(같은 세션에서 앞서 불렀고 글이 실려 있음)이라 불림으로 센 수. */
  guided_turns: number;
  /** 불린 묶음 중 `/이름` 직접 호출로 불린 수. */
  direct_turns: number;
  manual_turns: number;
  held_turns: number;
  /** 보류한 묶음 중 앞서 불렀지만 압축되어 실려 있는지 모르는 수. */
  compacted_turns: number;
  /** called / (called + manual). 분모 0 이면 null. */
  hit_rate: number | null;
  evidence: RuleEvidence[];
}

/** 묶음 하나 × 규칙 문서 하나의 판정(5.1 E4 턴 단위 히트 요약의 원천). 판정이 없는 조합은 행이 없다. */
export interface TurnVerdict {
  session_id: string;
  /** 묶음의 사람 턴(근거 턴 링크가 여는 곳, Q-B2) — 출처 모름 묶음이면 그 첫 턴 */
  turn_id: string;
  /** 묶음 첫 프롬프트 시각(ms) */
  at: number;
  /** 'human' 에는 새 지시 묶음(다른 세션 메시지·예약 실행)도 든다 — 'unknown' 만 보류다. */
  origin: 'human' | 'unknown';
  /** 규칙 문서 이름. '' = 규칙과 엮이지 않은 출처 모름 묶음(보류 묶음 수 held_groups 를 맞추는 묶음 행) */
  doc: string;
  kind: 'skill' | '';
  verdict: 'called' | 'guided' | 'direct' | 'manual' | 'held';
  /** 보류한 까닭이 압축이면 'compacted'. */
  held_why: 'compacted' | null;
  /** called 가 갈라 실행된 것뿐이라 뒤 차례의 근거가 아니다. */
  forked?: boolean;
  /** manual 의 명령 조각(최대 120자, 가리기 대상 — 원문은 다시 저장하지 않는다 CON-031). 그 밖은 null */
  excerpt: string | null;
}

export interface JudgeResult {
  docs: RuleHit[];
  /** 묶음별 판정 — docs·summary 와 같은 판정에서 나온다(verdict 별 수 = 문서 집계, 보류 묶음 수 = held_groups). */
  turns: TurnVerdict[];
  summary: {
    /** 사람 턴으로 시작한 묶음 수. */
    human_turns: number;
    /** 다른 세션 메시지·예약 실행으로 시작한 묶음 수 — 히트율 표본은 human_turns 와 이것의 합이다. */
    instructed_turns: number;
    /** 첫 사람 턴 전 자동 턴만 있는 묶음 수(제외). */
    auto_only_turns: number;
    /** 출처를 모르는 턴으로 시작한 묶음 수(보류). */
    unknown_turns: number;
    /**
     * 서로 다른 보류 묶음 수 — 출처 모름 묶음 ∪ 어느 규칙에서든 보류된 묶음. 화면의 "판정 보류 n턴" 은 이 값 하나를 쓴다.
     * 규칙별 held_turns 를 더하고 unknown_turns 를 또 더하면 같은 묶음을 여러 번 센다(한 묶음이 규칙 둘에 걸리거나,
     * 출처 모름 묶음은 규칙 held 에도 들어간다).
     */
    held_groups: number;
  };
}

export interface Group {
  origin: PromptOrigin | 'auto-only' | 'instructed';
  session_id: string;
  turn_id: string;
  /** 묶음 첫 프롬프트 시각 */
  at: number;
  skills: Set<string>;
  /** 문서 이름 → 이 묶음에서 마지막으로 부른 시각(스킬 시각, 없으면 묶음 시작). 갈라 실행된 것은 글이 실리지 않아 없다. */
  calledAt: Map<string, number>;
  directDocs: Set<string>;
  /** 규칙 서명이 하나라도 맞은 명령만 — 나머지는 판정에 쓰이지 않는다. */
  commands: MatchedCommand[];
}

/** 서명이 맞은 명령 — 맞은 서명마다 조각과 `cd` 경로. */
export interface MatchedCommand {
  timestamp: number;
  cwd: string | null;
  matches: ReadonlyMap<string, SignatureMatch>;
}

const EXCERPT_MAX = 120;

/** 세션별로 턴을 시간순에 놓고 사람 턴마다 묶음을 연다. 턴 → 묶음 지도를 돌려준다. 연계 흐름(docs-health/flow)도 같은 묶음을 쓴다(K8 한 곳). */
export function buildGroups(prompts: JudgePrompt[]): { groups: Group[]; byTurn: Map<string, Group> } {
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
      // 한 턴에 프롬프트가 둘 이상이면 같은 묶음 — 직접 호출만 보탠다.
      if (p.direct_doc) existing.directDocs.add(p.direct_doc);
      continue;
    }
    const newSession = cur === null || cur.session_id !== p.session_id;
    if (p.origin !== 'auto' || p.instruction || newSession) {
      cur = {
        origin: p.origin !== 'auto' ? p.origin : p.instruction ? 'instructed' : 'auto-only',
        session_id: p.session_id,
        turn_id: p.turn_id,
        at: p.timestamp,
        skills: new Set(),
        calledAt: new Map(),
        directDocs: new Set(),
        commands: [],
      };
      groups.push(cur);
    }
    if (p.direct_doc) cur!.directDocs.add(p.direct_doc);
    byTurn.set(key, cur!);
  }
  return { groups, byTurn };
}

function resolveDir(cwd: string | null, cdPath: string | null, homeDir: string | undefined): string | null {
  let target = cdPath;
  if (target?.startsWith('~')) {
    if (!homeDir) return null;
    target = homeDir + target.slice(1);
  }
  if (target?.startsWith('/')) return posix.normalize(target);
  if (!cwd) return null;
  return target ? posix.resolve(cwd, target) : posix.normalize(cwd);
}

type CommandVerdict = { kind: 'in'; excerpt: string; at: number } | { kind: 'unsure' } | null;

/** 묶음의 명령들에서 규칙 서명을 찾는다 — 저장소 안 실행이 하나라도 있으면 in, 못 정한 것만 있으면 unsure. */
function judgeCommands(group: Group, rule: HitRule, deps: JudgeDeps): CommandVerdict {
  let unsure = false;
  for (const c of group.commands) {
    for (const sig of rule.signatures) {
      const m = c.matches.get(sig);
      if (!m || targetsLocalAddress(m.segment)) continue;
      if (rule.repo_root === null) return { kind: 'in', excerpt: m.segment.slice(0, EXCERPT_MAX), at: c.timestamp };
      const dir = resolveDir(c.cwd, m.cdPath, deps.homeDir);
      const root = dir === null ? null : deps.gitRootOf(dir);
      if (root === null || root === undefined) unsure = true;
      else if (root === rule.repo_root) return { kind: 'in', excerpt: m.segment.slice(0, EXCERPT_MAX), at: c.timestamp };
    }
  }
  return unsure ? { kind: 'unsure' } : null;
}

/** 한 문서의 저장소별 규칙을 함께 본다 — 어느 저장소든 in 이면 가장 이른 실행, 없고 못 정한 것이 있으면 unsure. */
function judgeDocCommands(group: Group, rules: HitRule[], deps: JudgeDeps): CommandVerdict {
  let result: CommandVerdict = null;
  for (const rule of rules) {
    const v = judgeCommands(group, rule, deps);
    if (v?.kind === 'in' && (result?.kind !== 'in' || v.at < result.at)) result = v;
    else result ??= v;
  }
  return result;
}

/**
 * 규칙 문서마다 묶음을 판정해 불림·놓침·보류와 근거 턴을 낸다.
 * 같은 문서의 규칙이 저장소(워크트리)마다 있어도 문서 하나로 센다 — 묶음 하나에 판정도 하나다.
 */
export function judgeRuleMisses(input: JudgeInput, rules: HitRule[], deps: JudgeDeps): JudgeResult {
  const { groups, byTurn } = buildGroups(input.prompts);
  for (const s of input.skills) {
    const g = byTurn.get(`${s.session_id}\u0000${s.turn_id}`);
    if (!g) continue;
    g.skills.add(s.name);
    if (!s.forked) g.calledAt.set(s.name, Math.max(g.calledAt.get(s.name) ?? 0, s.timestamp ?? g.at));
  }
  for (const g of groups) for (const d of g.directDocs) if (!g.calledAt.has(d)) g.calledAt.set(d, g.at);
  const standingOf = makeStanding({ compactions: input.compactions ?? [], knownFrom: deps.knownFrom ?? 0, reloaded: deps.reloaded ?? (() => null) });
  const earlierOf = Map.groupBy(input.earlier ?? [], (c) => c.name);
  // 명령은 여기서 한 번만 자른다 — 규칙 × 묶음마다 다시 자르지 않는다.
  const matcher = makeSignatureMatcher(rules.flatMap((r) => r.signatures));
  for (const c of input.commands) {
    const g = c.command === null ? undefined : byTurn.get(`${c.session_id}\u0000${c.turn_id}`);
    if (!g) continue;
    const matches = matcher(c.command!);
    if (matches) g.commands.push({ timestamp: c.timestamp, cwd: c.cwd, matches });
  }

  const limit = deps.evidenceLimit ?? 20;
  // 보류된 묶음(규칙과 무관하게 한 번만) — 출처 모름 묶음은 규칙 후보가 없어도 보류다(CON-030).
  const heldGroups = new Set<Group>(groups.filter((g) => g.origin === 'unknown'));
  const turns: TurnVerdict[] = [];
  const turnOf = (g: Group, rule: HitRule, verdict: TurnVerdict['verdict'], { excerpt = null, held_why = null, forked = false }: Partial<Pick<TurnVerdict, 'excerpt' | 'held_why' | 'forked'>> = {}): void => {
    turns.push({
      session_id: g.session_id, turn_id: g.turn_id, at: g.at, origin: g.origin === 'unknown' ? 'unknown' : 'human',
      doc: rule.doc, kind: rule.kind, verdict, held_why, forked, excerpt,
    });
  };
  const rulesByDoc = new Map<string, HitRule[]>();
  for (const rule of rules) rulesByDoc.set(rule.doc, [...(rulesByDoc.get(rule.doc) ?? []), rule]);
  const docs: RuleHit[] = [...rulesByDoc.values()].map((docRules) => {
    const rule = docRules[0]!;
    const hit: RuleHit = {
      doc: rule.doc, kind: rule.kind, signatures: [...new Set(docRules.flatMap((r) => r.signatures))],
      called_turns: 0, guided_turns: 0, direct_turns: 0, manual_turns: 0, held_turns: 0, compacted_turns: 0, hit_rate: null, evidence: [],
    };
    // 세션별 이 문서를 마지막으로 부른 시각 — 묶음은 세션·시간순이라 앞 묶음의 호출만 들어 있다.
    const lastCalled = new Map<string, number>();
    for (const c of earlierOf.get(rule.doc) ?? []) lastCalled.set(c.session_id, Math.max(lastCalled.get(c.session_id) ?? 0, c.at));
    for (const g of groups) {
      const priorCall = lastCalled.get(g.session_id);
      const calledHere = g.calledAt.get(rule.doc);
      if (calledHere !== undefined) lastCalled.set(g.session_id, calledHere);
      if (g.origin === 'auto-only') continue;
      const direct = g.directDocs.has(rule.doc);
      const called = direct || g.skills.has(rule.doc);
      if (g.origin === 'unknown') {
        if (called || judgeDocCommands(g, docRules, deps) !== null) {
          hit.held_turns += 1;
          turnOf(g, rule, 'held');
        }
        continue; // 출처 모름 묶음은 이미 heldGroups 에 있다
      }
      if (called) {
        hit.called_turns += 1;
        if (direct) hit.direct_turns += 1;
        turnOf(g, rule, direct ? 'direct' : 'called', { forked: calledHere === undefined });
        continue;
      }
      const v = judgeDocCommands(g, docRules, deps);
      const standing = v?.kind === 'in' ? standingOf(g.session_id, rule.doc, priorCall, v.at) : null;
      if (standing === 'loaded') {
        hit.called_turns += 1;
        hit.guided_turns += 1;
        turnOf(g, rule, 'guided');
      } else if (standing === 'unsure') {
        hit.held_turns += 1;
        hit.compacted_turns += 1;
        heldGroups.add(g);
        turnOf(g, rule, 'held', { held_why: 'compacted' });
      } else if (v?.kind === 'in') {
        hit.manual_turns += 1;
        hit.evidence.push({ session_id: g.session_id, turn_id: g.turn_id, at: v.at, command_excerpt: v.excerpt });
        turnOf(g, rule, 'manual', { excerpt: v.excerpt.slice(0, EXCERPT_MAX) });
      } else if (v?.kind === 'unsure') {
        hit.held_turns += 1;
        heldGroups.add(g);
        turnOf(g, rule, 'held');
      }
    }
    const denom = hit.called_turns + hit.manual_turns;
    hit.hit_rate = denom > 0 ? hit.called_turns / denom : null;
    hit.evidence = hit.evidence.sort((a, b) => b.at - a.at).slice(0, limit);
    return hit;
  });

  // 규칙과 엮이지 않은 출처 모름 묶음도 보류 묶음이다 — 묶음 행 하나(doc '')로 남겨 보류 묶음 수를 held_groups 와 맞춘다.
  const heldInTurns = new Set(turns.filter((t) => t.verdict === 'held').map((t) => `${t.session_id}\u0000${t.turn_id}`));
  for (const g of heldGroups) {
    if (heldInTurns.has(`${g.session_id}\u0000${g.turn_id}`)) continue;
    turns.push({ session_id: g.session_id, turn_id: g.turn_id, at: g.at, origin: g.origin === 'unknown' ? 'unknown' : 'human', doc: '', kind: '', verdict: 'held', held_why: null, excerpt: null });
  }

  return {
    docs,
    turns,
    summary: {
      human_turns: groups.filter((g) => g.origin === 'human').length,
      instructed_turns: groups.filter((g) => g.origin === 'instructed').length,
      auto_only_turns: groups.filter((g) => g.origin === 'auto-only').length,
      unknown_turns: groups.filter((g) => g.origin === 'unknown').length,
      held_groups: heldGroups.size,
    },
  };
}
