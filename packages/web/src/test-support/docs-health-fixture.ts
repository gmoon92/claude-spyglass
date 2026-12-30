/**
 * test-support/docs-health-fixture.ts — GET /api/docs-health 응답 견본 (lib/docs-health-api 계약 테스트용)
 *
 * 모양의 출처(서버):
 *  - HR2 규칙 기반 놓침: server/src/hit-rate/service.ts RuleMissesResult(range·rules·rule_hits·rule_summary),
 *    hit-rate/judge.ts RuleHit·RuleEvidence, hit-rate/rules.ts HitRule.
 *  - 문서 건강 개요: server/src/docs-health/overview.ts DocsOverview(docs·summary·ghost·cleanup).
 *  - broad(한 단어 서명 규칙 표지)·auto_invocable(K2)·guided_turns(지침 적용 중, called 에 포함)는 feat/docs-health-merge 가 더했다.
 * 수치는 기획 문서 6-1 의 예(push 스킬 29번 중 4번)를 본뜬 가짜 값이다.
 */

const DAY = 86_400_000;
export const FIXTURE_TO = 1_765_400_000_000;
export const FIXTURE_FROM = FIXTURE_TO - 30 * DAY;

/** 지금 main(HR2 만) 응답의 data. */
export function ruleOnlyData(): Record<string, unknown> {
  return {
    range: { from: FIXTURE_FROM, to: FIXTURE_TO },
    rules: [
      {
        doc: 'push', kind: 'skill', signatures: ['git push'],
        source_file: '/repo/hub/CLAUDE.md', sentence: '푸시는 Skill("push") 로 합니다. `git push` 를 직접 실행하지 않습니다.',
        repo_root: '/repo/hub',
      },
      {
        doc: 'gchat', kind: 'skill', signatures: ['curl'],
        source_file: '/repo/hub/CLAUDE.md', sentence: 'Google Chat 발송은 Skill("gchat") 으로만 하고 `curl` 로 웹훅을 부르지 않습니다.',
        repo_root: '/repo/hub',
      },
    ],
    rule_hits: [
      {
        doc: 'push', kind: 'skill', signatures: ['git push'],
        called_turns: 4, direct_turns: 1, manual_turns: 25, held_turns: 2, hit_rate: 4 / 29,
        evidence: [
          { session_id: 's-1', turn_id: 't-9', at: FIXTURE_TO - DAY, command_excerpt: 'git push origin main' },
        ],
      },
      {
        doc: 'gchat', kind: 'skill', signatures: ['curl'],
        called_turns: 1, direct_turns: 0, manual_turns: 3, held_turns: 0, hit_rate: 0.25,
        evidence: [],
      },
    ],
    rule_summary: { human_turns: 500, instructed_turns: 0, auto_only_turns: 12, unknown_turns: 7, decoded_commands: 140 },
  };
}

/** feat/docs-health-merge 뒤 응답의 data — HR2 필드 + broad + 문서 건강 개요. */
export function mergedData(): Record<string, unknown> {
  const base = ruleOnlyData();
  const rules = (base.rules as Array<Record<string, unknown>>).map((r) => ({ ...r, broad: r.doc === 'gchat', auto_invocable: true }));
  const ruleHits = (base.rule_hits as Array<Record<string, unknown>>).map((h) => ({
    ...h, broad: h.doc === 'gchat', auto_invocable: true, guided_turns: h.doc === 'push' ? 1 : 0,
  }));
  return {
    ...base,
    rules,
    rule_hits: ruleHits,
    docs: [
      {
        id: 11, kind: 'skill', name: 'push', real_path: '/repo/hub/.claude/skills/push/SKILL.md',
        projects: ['hub', 'toy'],
        locations: [
          { project: 'hub', source: 'project', file_path: '/repo/hub/.claude/skills/push/SKILL.md' },
          { project: 'toy', source: 'project', file_path: '/repo/toy/.claude/skills/push/SKILL.md' },
        ],
        auto_invocable: true, has_description: true, calls: 4, failures: 0, interrupts: 1, turns: 4,
        last_used_at: FIXTURE_TO - DAY, last_called_at: FIXTURE_TO - DAY, unused_days: 1, first_seen_at: FIXTURE_FROM,
        actual_models: [],
        rule: { called_turns: 4, manual_turns: 25, held_turns: 2, hit_rate: 4 / 29, broad: false },
      },
      {
        id: 12, kind: 'agent', name: 'pm', real_path: '/repo/hub/.claude/agents/pm.md', projects: ['hub'],
        locations: [{ project: 'hub', source: 'project', file_path: '/repo/hub/.claude/agents/pm.md' }],
        has_description: true, calls: 9, failures: 1, interrupts: 0, turns: 7,
        last_used_at: FIXTURE_TO - 2 * DAY, last_called_at: FIXTURE_TO - 2 * DAY, unused_days: 2, first_seen_at: FIXTURE_FROM,
        actual_models: [{ model: 'claude-sonnet-5-5', runs: 9 }],
        rule: null,
      },
      {
        id: 13, kind: 'skill', name: 'old-report', real_path: null, projects: [],
        locations: [{ project: null, source: 'user', file_path: null }],
        has_description: false, calls: 0, failures: 0, interrupts: 0, turns: 0,
        last_used_at: null, last_called_at: null, unused_days: 120, first_seen_at: FIXTURE_FROM - 200 * DAY,
        actual_models: [],
        rule: null,
      },
    ],
    interrupts_since: FIXTURE_FROM, // 5.1 K12 — 고른 기간 전체가 중단 출처 안
    summary: { docs: 3, called: 2, unused: 1, unused_90d: 1, ghost_calls: 2, needs_fix: 1 },
    ghost: [{ kind: 'skill', name: 'commit-old', calls: 2, last_used_at: FIXTURE_TO - 3 * DAY }],
    cleanup: [
      { kind: 'skill', name: 'old-report', id: 13, reason: 'unused-90d', last_called_at: null },
      { kind: 'skill', name: 'commit-old', id: null, reason: 'ghost', last_called_at: FIXTURE_TO - 3 * DAY },
    ],
  };
}

/** API 봉투({ success, data, meta }). */
export function docsHealthEnvelope(data: unknown = mergedData()): Record<string, unknown> {
  return { success: true, data, meta: { cached: false, computed_ms: 42 } };
}
