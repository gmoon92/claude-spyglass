/**
 * project-filter.test.ts — 메타 문서 카탈로그 프로젝트(source_root) 필터 순수 함수 검증.
 *
 * 버그 회귀 가드: 좌측에서 claude-spyglass 선택 시 demo-app/sample 등 다른 경로의 동명 문서(commit)가
 *   카탈로그에 섞여 노출되던 문제 — source_root basename 기준으로 좁혀 해소한다.
 */
import { describe, it, expect } from 'vitest';
import { countMetaDocsByProject, filterMetaDocsByProject, isGlobalMetaDoc, metaDocProjectKey } from '../project-filter';
import type { MetaDocRow } from '../meta-docs-sort';

const GLOBAL = '__global__';

const rows: MetaDocRow[] = [
  { id: 1, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/Users/x/IdeaProjects/claude-spyglass', invocations: 4 },
  { id: 2, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/Users/x/IdeaProjects/demo-app', invocations: 4 },
  { id: 3, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/Users/x/IdeaProjects/sample/sample', invocations: 4 },
  { id: 4, type: 'agent', name: 'general-purpose', source: 'userSettings', source_root: null, invocations: 30 }, // 전역, 호출됨
  { id: 5, type: 'agent', name: 'architect', source: 'projectSettings', source_root: '/Users/x/IdeaProjects/demo-app', invocations: 0 }, // 타프로젝트 미사용
  { id: 6, type: 'skill', name: 'unused-global', source: 'userSettings', source_root: null, invocations: 0 }, // 전역, 미사용
];

describe('isGlobalMetaDoc', () => {
  it('userSettings 또는 source_root==null 이면 전역', () => {
    expect(isGlobalMetaDoc({ source: 'userSettings', source_root: '/Users/x/.claude' })).toBe(true);
    expect(isGlobalMetaDoc({ source: 'projectSettings', source_root: null })).toBe(true);
    expect(isGlobalMetaDoc({ source: 'projectSettings', source_root: '/p/claude-spyglass' })).toBe(false);
  });
});

describe('metaDocProjectKey', () => {
  it('source_root basename, 전역이면 null', () => {
    expect(metaDocProjectKey({ source: 'projectSettings', source_root: '/Users/x/IdeaProjects/claude-spyglass' })).toBe('claude-spyglass');
    expect(metaDocProjectKey({ source: 'projectSettings', source_root: '/Users/x/IdeaProjects/sample/sample' })).toBe('sample');
    expect(metaDocProjectKey({ source: 'userSettings', source_root: null })).toBeNull();
  });
});

describe('filterMetaDocsByProject', () => {
  it('전체/전역키/null 선택 → 전체 통과(복사본)', () => {
    expect(filterMetaDocsByProject(rows, GLOBAL, GLOBAL)).toHaveLength(rows.length);
    expect(filterMetaDocsByProject(rows, null, GLOBAL)).toHaveLength(rows.length);
    // 복사본(원본 불변)
    expect(filterMetaDocsByProject(rows, GLOBAL, GLOBAL)).not.toBe(rows);
  });

  it('특정 프로젝트 → 그 경로 문서 + 호출된 전역 문서만', () => {
    const out = filterMetaDocsByProject(rows, 'claude-spyglass', GLOBAL);
    const names = out.map((r) => `${r.name}@${r.source_root ?? 'global'}`);
    // claude-spyglass commit + 호출된 전역 general-purpose 포함
    expect(names).toContain('commit@/Users/x/IdeaProjects/claude-spyglass');
    expect(names).toContain('general-purpose@global');
    // demo-app/sample commit, 타프로젝트 architect, 미사용 전역 제외
    expect(names).not.toContain('commit@/Users/x/IdeaProjects/demo-app');
    expect(names).not.toContain('commit@/Users/x/IdeaProjects/sample/sample');
    expect(out.find((r) => r.name === 'architect')).toBeUndefined();
    expect(out.find((r) => r.name === 'unused-global')).toBeUndefined();
  });

  it('demo-app 선택 → demo-app 경로 문서(architect 포함, 미사용이어도 경로 소속) + 호출 전역', () => {
    const out = filterMetaDocsByProject(rows, 'demo-app', GLOBAL);
    const names = out.map((r) => r.name);
    expect(names).toContain('commit'); // demo-app commit
    expect(names).toContain('architect'); // demo-app 소속(미사용이어도 경로 일치)
    expect(names).toContain('general-purpose'); // 호출된 전역
    // claude-spyglass commit 은 1개만 남아야(demo-app commit) — 경로로 구분
    expect(out.filter((r) => r.name === 'commit')).toHaveLength(1);
    expect(out.find((r) => r.name === 'commit')!.source_root).toContain('demo-app');
  });
});

// ux-clarity 점검 M-2·M-11: 서버 group=name 응답(이름당 1행 + sources[]) 기준.
describe('filterMetaDocsByProject — 이름당 1행(group=name)', () => {
  const hub = '/Users/x/IdeaProjects/claude-hub';
  const toy = '/Users/x/IdeaProjects/toy';
  const commit: MetaDocRow = {
    id: 10, type: 'skill', name: 'commit', source: 'projectSettings', source_root: hub,
    file_path: `${hub}/.claude/skills/commit/SKILL.md`, invocations: 26,
    sources: [
      { id: 10, source: 'projectSettings', source_root: hub, file_path: `${hub}/.claude/skills/commit/SKILL.md`, deleted_at: null },
      { id: 11, source: 'projectSettings', source_root: toy, file_path: `${toy}/.claude/skills/commit/SKILL.md`, deleted_at: null },
    ],
  };
  const archOnlyToy: MetaDocRow = {
    id: 12, type: 'agent', name: 'architect', source: 'projectSettings', source_root: toy, invocations: 0,
    sources: [{ id: 12, source: 'projectSettings', source_root: toy, file_path: null, deleted_at: null }],
  };

  it('M-11: 다른 프로젝트 경로의 정의라도 이 프로젝트에서 호출됐으면 남는다', () => {
    const out = filterMetaDocsByProject([commit, archOnlyToy], 'claude-spyglass', GLOBAL);
    expect(out.map((r) => r.name)).toEqual(['commit']);
  });

  it('정의 위치 중 선택 프로젝트가 있으면 그 위치를 대표로 보여 준다', () => {
    const out = filterMetaDocsByProject([commit, archOnlyToy], 'toy', GLOBAL);
    const c = out.find((r) => r.name === 'commit')!;
    expect(c.source_root).toBe(toy);
    expect(c.file_path).toBe(`${toy}/.claude/skills/commit/SKILL.md`);
    expect(c.invocations).toBe(26);
    expect(out.find((r) => r.name === 'architect')).toBeDefined(); // 미사용이어도 이 프로젝트 소속
  });

  it('예전 형태(경로마다 1행)로 와도 같은 이름은 한 행만 남는다', () => {
    const flat: MetaDocRow[] = [
      { id: 1, type: 'skill', name: 'commit', source: 'projectSettings', source_root: hub, invocations: 26 },
      { id: 2, type: 'skill', name: 'commit', source: 'projectSettings', source_root: toy, invocations: 26 },
    ];
    expect(filterMetaDocsByProject(flat, 'claude-spyglass', GLOBAL)).toHaveLength(1);
  });

  it('미등록 호출은 실패만 있어도 남는다(사용 흔적)', () => {
    const ghost: MetaDocRow = { id: null, type: 'agent', name: 'ghost', invocations: 0, failures: 2 };
    expect(filterMetaDocsByProject([ghost], 'claude-spyglass', GLOBAL)).toHaveLength(1);
  });
});

describe('countMetaDocsByProject — 좌측 프로젝트 항목 수', () => {
  it('이름당 1행이라도 정의가 있는 경로마다 1씩 센다', () => {
    const rows: MetaDocRow[] = [
      {
        id: 1, type: 'skill', name: 'commit', source: 'projectSettings', source_root: '/p/hub', invocations: 3,
        sources: [
          { id: 1, source: 'projectSettings', source_root: '/p/hub', file_path: null, deleted_at: null },
          { id: 2, source: 'projectSettings', source_root: '/p/toy', file_path: null, deleted_at: null },
        ],
      },
      { id: 3, type: 'skill', name: 'g', source: 'userSettings', source_root: '/home/.claude', invocations: 0 },
      { id: null, type: 'agent', name: 'Explore', invocations: 4 },
    ];
    const c = countMetaDocsByProject(rows);
    expect(c.projects).toEqual({ hub: 1, toy: 1 });
    expect(c.global).toBe(1);
    expect(c.total).toBe(3);
  });
});
