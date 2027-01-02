/**
 * docs-health/overview.ts — 문서 건강 첫 판(4.17 HR1·HR7)의 문서 행·요약·헛도는 호출·정리 후보.
 *
 * 책임:
 *  - buildDocsOverview: 카탈로그(listMetaDocsWithUsage)를 (종류, 이름) 하나에 한 행으로 접고(카탈로그 group=name 과 같은 식·같은 번호),
 *    불린 턴·중단(기간), 365일 마지막 호출, 에이전트의 실제 모델을 붙인다. 지워진 등록 행이 있는 이름의 호출은 ghost,
 *    등록된 적 없는 이름의 호출은 unregistered(손볼 일이 아니라 정리 후보에 넣지 않는다),
 *    90일 넘게 안 불린 문서(생긴 지 90일 넘은 것만)와 ghost 는 cleanup 후보 목록이다 — 파일은 고치지 않는다.
 *  - mergeDocsHealth: 규칙 기반 놓침(HR2, hit-rate/service — meta 워커)의 응답을 그대로 두고 docs·summary·ghost·cleanup 을
 *    **추가만** 한다. 규칙 결과는 이름으로 문서 행에 붙이고(rule), 놓침이 있는 규칙 문서 수를 needs_fix 로 낸다.
 *
 * 이름 정리(DF2): 목록 라우트의 source_roots·sources 는 웹 카탈로그가 쓰므로 그대로 두고, 여기서는
 *   real_path(기준 벌의 실제 파일) · projects(걸린 프로젝트 폴더 이름) · locations(위치마다 id·project·source·file_path)로 준다.
 * 호출은 이름으로 붙는다(requests 에 작업 경로가 없다) — 벌마다 같은 수가 복사돼 있어 더하지 않는다. 프로젝트로 좁히면 그 프로젝트
 *   세션의 호출만 센다. 작업 복사본은 위치에만 남기고, 복사본에만 있는 이름은 수(copy_only)와 목록(copy_only_docs)으로만 준다. 규칙은 doc-copies.ts.
 *
 * 의존성: @spyglass/storage(listMetaDocsWithUsage·getMetaDocTurnStats·getMetaDocLastCalls·getSubagentUsage·docKey),
 *   routes/meta-docs(groupMetaDocsByName·makeRealpathOf·buildSourceRootExistsCache), ./doc-copies(작업 복사본·기준 벌).
 * 호출 흐름: routes/docs-health.ts → hit-rate/service getDocsHealth(computeRuleMisses + buildDocsOverview → mergeDocsHealth, 5분 캐시) → 응답.
 */
import type { Database } from 'bun:sqlite';
import { basename } from 'node:path';
import { isExternalDocName } from '@spyglass/types';
import {
  docKey, getInterruptSourceSince, getMetaDocLastCalls, getMetaDocTurnStats, getSubagentUsage, listMetaDocsWithUsage,
} from '@spyglass/storage';
import { buildSourceRootExistsCache, groupMetaDocsByName, makeRealpathOf } from '../routes/meta-docs';
import { docCopyRules, latestContentHashes, type DocCopyRules } from './doc-copies';

const DAY_MS = 86_400_000;
/** 정리 후보 기준 — 이 기간 동안 한 번도 안 불렸고, 생긴 지도 이만큼 넘은 문서(최종본 HR7 "90일 동안 한 번도 안 불린 문서"). */
export const CLEANUP_UNUSED_DAYS = 90;

export interface DocLocation {
  /** 이 위치의 카탈로그 행 id — 접힌 사본의 번호로 연 주소(/docs/:id)를 이 문서로 푼다. */
  id: number;
  /** source_root 의 폴더 이름(가리기 대상). 사용자 설정 등 루트가 없으면 null. */
  project: string | null;
  source: string | null;
  file_path: string | null;
  /** 작업 복사본(워크트리·임시 폴더)의 위치. */
  work_copy: boolean;
}

export interface DocRuleResult {
  called_turns: number;
  manual_turns: number;
  held_turns: number;
  /** 보류한 것 가운데 압축되어 문서가 실려 있는지 모르는 수. */
  compacted_turns: number;
  hit_rate: number | null;
  /** 서명이 모두 한 단어인 규칙 — 놓침을 세지 않는다(hit-rate/rules isBroadRule). */
  broad: boolean;
}

export interface DocHealthRow {
  /** 대표 번호 — 작업 복사본이 아닌 벌의 카탈로그 행 id(doc-copies representativeOf). */
  id: number;
  kind: string;
  name: string;
  /** 기준 벌의 실제 파일 — 설명(has_description)도 이 벌의 값이다. 프로젝트로 좁히면 그 프로젝트의 벌. */
  real_path: string | null;
  projects: string[];
  /** 등록된 위치 전부(작업 복사본 포함). 기준 벌이 맨 앞. */
  locations: DocLocation[];
  /** 내용이 서로 다른 벌 수(작업 복사본 제외, 1 이면 모두 같다). 저장된 내용 해시가 없으면 null. */
  content_variants: number | null;
  /** 실제 파일이 real_path 와 같은 위치 수(링크 포함, 작업 복사본 제외). 내용만 같고 따로 있는 파일은 세지 않는다. */
  same_file_locations: number;
  /**
   * 모델이 스스로 부를 수 있나 — 모든 벌이 `disable-model-invocation: true` 면 false(놓침 판정과 같은 기준). false 문서는 놓침을 세지 않고
   * 손볼 문서 수·정리 후보에 넣지 않는다(5.1 기획 K2). 표시는 행에 남긴다.
   */
  auto_invocable: boolean;
  /** 설명이 있나(빈 값·옛 파싱의 '|'·'>' 는 없음) — 설명이 없으면 자동으로 불리기 어렵다. */
  has_description: boolean;
  /** 기간 안 완료된 호출 수(카탈로그 "호출" 과 같다). */
  calls: number;
  failures: number;
  /**
   * 사용자 중단 수(오발 신호, 5.1 K12). 고른 기간이 전부 중단 출처 시작(interrupts_since) 전이면 null — 0 이 아니라
   * '셀 수 없음' 이다. 걸치면 시작 뒤 값만 들어 있다.
   */
  interrupts: number | null;
  /** 기간 안 불린 서로 다른 턴 수. */
  turns: number;
  /** 기간 안 마지막 호출. */
  last_used_at: number | null;
  /** 365일 요약 기준 마지막 호출(시 단위). 한 번도 없으면 null. */
  last_called_at: number | null;
  /** 마지막 호출(없으면 카탈로그 등록)부터 지난 날 수. */
  unused_days: number | null;
  first_seen_at: number | null;
  /** 에이전트가 실제로 돈 모델(실행 수 많은 순). 스킬·명령은 빈 배열. */
  actual_models: Array<{ model: string; runs: number }>;
  /** 규칙 기반 놓침 결과(mergeDocsHealth 뒤). 규칙이 없는 문서는 null. */
  rule: DocRuleResult | null;
  /**
   * 다시 부름 — 안 불린 묶음 바로 다음에 `/이름` 으로 직접 부른 수(강한 신호, 5.1 K1 분모). 놓침 후보 계산
   * (hit-rate/miss-service attachMissCandidates) 뒤에 채운다. 개요만 만든 단계에서는 없다.
   */
  recall_miss?: number;
  /** 이 문서를 쓸 수 있었던 사람 턴 묶음 중 불린 수(놓침 후보 계산 뒤). 후보 계산 대상이 아닌 문서는 없다. */
  called_groups?: number;
}

export interface DocsHealthSummary {
  docs: number;
  called: number;
  unused: number;
  unused_90d: number;
  ghost_calls: number;
  /** 작업 복사본에만 있는 이름 수 — docs·called·unused 에 넣지 않는다. */
  copy_only: number;
  /** 놓침이 있는 규칙 문서 수 — 규칙 결과를 합치기 전(buildDocsOverview)에는 null. */
  needs_fix: number | null;
}

export interface GhostCall {
  kind: string;
  name: string;
  calls: number;
  last_used_at: number | null;
}

export interface CleanupCandidate {
  kind: string;
  name: string;
  /** 카탈로그 행 id. ghost 는 null. */
  id: number | null;
  reason: 'unused-90d' | 'ghost';
  last_called_at: number | null;
}

export interface DocsOverview {
  docs: DocHealthRow[];
  /** 중단 출처가 켜진 시각(ms) — 화면이 머리 툴팁 날짜로 쓴다. 아직 안 켜졌으면 null(모든 행 interrupts null). */
  interrupts_since: number | null;
  summary: DocsHealthSummary;
  /** 이름이 바뀌었거나 지워진 문서의 이름으로 불린 호출. */
  ghost: GhostCall[];
  /** 등록된 적 없는 이름으로 불린 호출 — 어디서 정의했는지 모른다. 작업 복사본에만 있다가 지워진 이름도 여기다. */
  unregistered: GhostCall[];
  cleanup: CleanupCandidate[];
  /** 작업 복사본에만 있는 문서(이름순) — docs 에 없다. 수는 summary.copy_only. */
  copy_only_docs: Array<{ kind: string; name: string }>;
}

export interface DocsOverviewArgs {
  from: number;
  to: number;
  project?: string;
}

/** 옛 파싱이 여러 줄 YAML 의 기호만 남긴 값('|'·'>')과 빈 값은 설명이 없는 것으로 본다. */
function hasDescription(d: string | null): boolean {
  const t = (d ?? '').trim();
  return t !== '' && t !== '|' && t !== '>' && t !== '|-' && t !== '>-';
}

/** 이름을 견줄 때의 종류 — 스킬은 `/이름` 으로도 불려 명령으로 남을 수 있다(등록이 지워지면 어느 쪽인지 모른다). */
export const nameKey = (kind: string, name: string): string => docKey(kind === 'command' ? 'skill' : kind, name);

/** 지워진 등록 행. */
function listDeletedRows(db: Database): Array<{ type: string; name: string; source: string; source_root: string | null }> {
  return db.query('SELECT type, name, source, source_root FROM meta_documents WHERE deleted_at IS NOT NULL').all() as ReturnType<typeof listDeletedRows>;
}

/** 지운 문서의 이름(nameKey). 워크트리에서만 시험한 이름은 등록이 지워진 것이 아니다. */
export const listDeletedNames = (db: Database, isWorkCopy: DocCopyRules['isWorkCopy']): Set<string> =>
  new Set(listDeletedRows(db).filter((r) => !isWorkCopy(r)).map((r) => nameKey(r.type, r.name)));

const projectOf = (root: string | null): string | null => (root ? basename(root) : null);

export function buildDocsOverview(db: Database, args: DocsOverviewArgs, now: number = Date.now()): DocsOverview {
  const rows = listMetaDocsWithUsage(db, { fromTs: args.from, toTs: args.to, project: args.project });
  const exists = buildSourceRootExistsCache(rows);
  const withExists = rows.map((r) => ({
    ...r,
    source_root_exists: r.source_root != null ? (exists.get(r.source_root) ?? false) : null,
  }));
  const realpathOf = makeRealpathOf();
  const folded = groupMetaDocsByName(withExists, realpathOf);
  const byId = new Map(withExists.map((r) => [r.id, r]));
  const { isWorkCopy, definitionOf, representativeOf } = docCopyRules(db, args.project, realpathOf);
  const hashes = latestContentHashes(db);

  const turnStats = getMetaDocTurnStats(db, { fromTs: args.from, toTs: args.to, project: args.project });
  // 중단은 출처가 켜진 뒤에만 셀 수 있다(5.1 K12) — 기간이 전부 그 전이면 행 값을 null 로 둔다.
  const interruptsSince = getInterruptSourceSince(db);
  const interruptsCountable = interruptsSince != null && args.to >= interruptsSince;
  const lastCalls = getMetaDocLastCalls(db);
  const models = new Map<string, Array<{ model: string; runs: number }>>();
  for (const u of getSubagentUsage(db, { from: args.from, to: args.to, project: args.project ?? null })) {
    const list = models.get(u.agent_type) ?? [];
    list.push({ model: u.model, runs: u.runs });
    models.set(u.agent_type, list);
  }
  for (const list of models.values()) list.sort((a, b) => b.runs - a.runs);

  const cleanupBefore = now - CLEANUP_UNUSED_DAYS * DAY_MS;
  const docs: DocHealthRow[] = [];
  const ghost: GhostCall[] = [];
  const unregistered: GhostCall[] = [];
  const deletedNames = listDeletedNames(db, isWorkCopy);
  // 등록된 적 없는데 `플러그인:이름` 으로도 불린 이름은 그 플러그인 문서를 짧게 부른 것이다. 기간 밖에서 불렸어도 안다(365일 요약).
  //   이름에 ':' 가 든 사용자 문서(등록된 이름)는 플러그인이 아니다.
  const registered = new Set(folded.filter((r) => r.id != null).map((r) => docKey(r.type, r.name)));
  const pluginNames = new Set<string>();
  for (const key of lastCalls.keys()) {
    const [kind, name] = key.split('\u0000') as [string, string];
    if (name.includes(':') && !registered.has(key)) pluginNames.add(nameKey(kind, name.slice(name.lastIndexOf(':') + 1)));
  }
  const cleanup: CleanupCandidate[] = [];
  const copyOnly: DocsOverview['copy_only_docs'] = [];

  for (const r of folded) {
    const key = docKey(r.type, r.name);
    if (r.id == null) {
      // 빌트인·플러그인 정의 호출은 정상 사용이라 헛도는 호출이 아니다(카탈로그와 같은 규칙 — @spyglass/types).
      if (r.invocations === 0 || isExternalDocName(r.type, r.name)) continue;
      const call: GhostCall = { kind: r.type, name: r.name, calls: r.invocations, last_used_at: r.last_used_at };
      if (deletedNames.has(nameKey(r.type, r.name))) {
        ghost.push(call);
        cleanup.push({ kind: r.type, name: r.name, id: null, reason: 'ghost', last_called_at: lastCalls.get(key)?.last_called_at ?? r.last_used_at });
      } else if (!pluginNames.has(nameKey(r.type, r.name))) {
        unregistered.push(call);
      }
      continue;
    }
    const own = r.sources.filter((s) => !isWorkCopy(s));
    if (own.length === 0) {
      copyOnly.push({ kind: r.type, name: r.name });
      continue;
    }
    const definition = byId.get(definitionOf(own).id)!;
    const firstSeenAt = own.reduce<number | null>((min, s) => {
      const at = byId.get(s.id)!.first_seen_at;
      return at == null || (min != null && min <= at) ? min : at;
    }, null);
    const variants = new Set(own.map((s) => hashes.get(s.id!)).filter((h) => h !== undefined)).size;
    const last = lastCalls.get(key)?.last_called_at ?? null;
    const since = last ?? firstSeenAt;
    const t = turnStats.get(key);
    const realPath = definition.file_path ? realpathOf(definition.file_path) : null;
    const row: DocHealthRow = {
      id: representativeOf(own).id!,
      kind: r.type,
      name: r.name,
      real_path: realPath,
      projects: [...new Set(own.map((s) => projectOf(s.source_root)).filter((p): p is string => p != null))],
      locations: [...r.sources]
        .sort((a, b) => Number(b.id === definition.id) - Number(a.id === definition.id))
        .map((s) => ({ id: s.id!, project: projectOf(s.source_root), source: s.source, file_path: s.file_path, work_copy: isWorkCopy(s) })),
      content_variants: variants || null,
      same_file_locations: own.filter((s) => s.file_path != null && realpathOf(s.file_path) === realPath).length,
      auto_invocable: r.sources.some((s) => byId.get(s.id)!.auto_invocable !== false),
      has_description: hasDescription(definition.description),
      calls: r.invocations,
      failures: r.failures,
      interrupts: interruptsCountable ? (t?.interrupts ?? 0) : null,
      turns: t?.turns ?? 0,
      last_used_at: r.last_used_at,
      last_called_at: last,
      unused_days: since != null ? Math.floor((now - since) / DAY_MS) : null,
      first_seen_at: firstSeenAt,
      actual_models: r.type === 'agent' ? (models.get(r.name) ?? []) : [],
      rule: null,
    };
    docs.push(row);
    const oldEnough = firstSeenAt != null && firstSeenAt <= cleanupBefore;
    // 사용자가 `/이름` 으로만 부르는 문서는 오래 안 불려도 정리 후보로 단정하지 않는다(K2).
    if (row.auto_invocable && oldEnough && (last == null || last <= cleanupBefore)) {
      cleanup.push({ kind: r.type, name: r.name, id: row.id, reason: 'unused-90d', last_called_at: last });
    }
  }

  copyOnly.sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
  const called = docs.filter((d) => d.calls > 0).length;
  return {
    docs,
    interrupts_since: interruptsSince,
    summary: {
      docs: docs.length,
      called,
      unused: docs.length - called,
      unused_90d: cleanup.filter((c) => c.reason === 'unused-90d').length,
      ghost_calls: ghost.length,
      copy_only: copyOnly.length,
      needs_fix: null,
    },
    ghost,
    unregistered,
    cleanup,
    copy_only_docs: copyOnly,
  };
}

/** HR2 rule_hits 한 행에서 쓰는 필드(구조적 — hit-rate 모듈 타입에 기대지 않는다). */
export interface RuleHitLike {
  doc: string;
  kind: string;
  called_turns: number;
  manual_turns: number;
  held_turns?: number;
  compacted_turns?: number;
  hit_rate: number | null;
  broad?: boolean;
  /** false 면 자동 호출 대상이 아닌 문서 — 놓침을 세지 않는다(hit-rate/service 가 manual 0 으로 준다). */
  auto_invocable?: boolean;
}

/** 부를 만한 때 안 불린 적이 있어 「문서」의 맨 위에 고칠 것으로 나오는 문서. */
export const isToFix = ({ rule, auto_invocable }: Pick<DocHealthRow, 'rule' | 'auto_invocable'>): boolean => auto_invocable && rule !== null && !rule.broad && rule.manual_turns > 0;

/**
 * 규칙 기반 놓침 응답(range·rules·rule_hits·rule_summary)에 문서 건강 필드를 더한다. HR2 필드는 바꾸지 않는다.
 * 작업 복사본에만 있는 문서는 열 수 없어 손볼 문서로 세지 않는다.
 * 문서 순서: 놓침 많은 규칙 문서 → 호출 많은 문서 → 이름. 한 단어 서명 규칙(broad)은 놓침을 세지 않는다.
 */
export function mergeDocsHealth<T extends { rule_hits?: RuleHitLike[] }>(
  ruleData: T,
  overview: DocsOverview,
): T & DocsOverview {
  const hits = new Map<string, RuleHitLike>();
  for (const h of ruleData.rule_hits ?? []) hits.set(docKey(h.kind, h.doc), h);
  const docs = overview.docs.map((d) => {
    const h = hits.get(docKey(d.kind, d.name));
    return {
      ...d,
      rule: h
        ? { called_turns: h.called_turns, manual_turns: h.manual_turns, held_turns: h.held_turns ?? 0, compacted_turns: h.compacted_turns ?? 0, hit_rate: h.hit_rate, broad: h.broad === true }
        : null,
    };
  });
  const rankedMisses = (r: DocRuleResult | null): number => (r && !r.broad ? r.manual_turns : 0);
  docs.sort((a, b) => rankedMisses(b.rule) - rankedMisses(a.rule) || b.calls - a.calls || a.name.localeCompare(b.name));
  const copyOnly = new Set(overview.copy_only_docs.map((d) => docKey(d.kind, d.name)));
  const needsFix = [...hits].filter(([key, h]) => h.manual_turns > 0 && h.broad !== true && h.auto_invocable !== false && !copyOnly.has(key)).length;
  return {
    ...ruleData,
    docs,
    interrupts_since: overview.interrupts_since,
    summary: { ...overview.summary, needs_fix: needsFix },
    ghost: overview.ghost,
    unregistered: overview.unregistered,
    cleanup: overview.cleanup,
    copy_only_docs: overview.copy_only_docs,
  };
}

// =============================================================================
// 히트율 구성 (5.1 K1·K5) — 응답 때 붙인다
// =============================================================================

/**
 * 문서 한 행의 히트율 구성. 히트율 = called ÷ denominator(K1). denominator 가 0 이면 사례 없음 — 숫자 0 으로 주어
 * 필드가 없는 옛 서버 응답과 구분한다(K5). 표시(사례 n/10·사례 없음·% )는 웹이 정한다.
 *  - called      : 불린 사람 턴 묶음 — 규칙이 있으면 규칙 판정의 called_turns(지침 적용 중 포함), 없으면 놓침 후보
 *                  계산이 센 불린 묶음 수(called_groups), 그것도 없으면 불린 턴 수. 다시 부른 `/이름` 묶음은 뺀다(아래).
 *  - rule_miss   : 규칙 기반 놓침(강한 신호). 넓은 규칙(K9)은 판정으로만 세므로 0.
 *  - recall_miss : 다시 부름(강한 신호) — 안 불린 묶음 바로 다음에 `/이름` 으로 부른 것. 그 `/이름` 묶음은 앞 묶음의 놓침을
 *                  손으로 메운 것이라 called 에서 뺀다(한 부탁을 불림 1·놓침 1 로 두 번 세지 않게 — 메타 조수와 합의).
 *  - judged_miss : 설명 매칭 후보 중 사람이 "맞음" 으로 판정한 것(miss_judgments, 기간·프로젝트 안).
 */
export interface DocRate {
  called: number;
  rule_miss: number;
  recall_miss: number;
  judged_miss: number;
  denominator: number;
}

export function docRate(
  row: Pick<DocHealthRow, 'turns' | 'rule' | 'recall_miss' | 'called_groups'>,
  judgedMiss: number,
): DocRate {
  const recallMiss = row.recall_miss ?? 0;
  const called = Math.max(0, (row.rule ? row.rule.called_turns : (row.called_groups ?? row.turns)) - recallMiss);
  const ruleMiss = row.rule && !row.rule.broad ? row.rule.manual_turns : 0;
  return {
    called,
    rule_miss: ruleMiss,
    recall_miss: recallMiss,
    judged_miss: judgedMiss,
    denominator: called + ruleMiss + recallMiss + judgedMiss,
  };
}

/**
 * docs[] 행마다 rate 를 붙인다. 판정 수는 캐시된 계산과 따로 매 요청 읽는다 — 판정 직후 캐시를 지우지 않아도 반영되게.
 * @param judged countJudgedMisses 결과(`${kind}:${name}` → 맞음 수)
 */
export function withDocRates<T extends { docs: DocHealthRow[] }>(value: T, judged: ReadonlyMap<string, number>): T & { docs: Array<DocHealthRow & { rate: DocRate }> } {
  return { ...value, docs: value.docs.map((d) => ({ ...d, rate: docRate(d, judged.get(`${d.kind}:${d.name}`) ?? 0) })) };
}
