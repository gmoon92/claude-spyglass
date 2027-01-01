import { describe, expect, it } from 'bun:test';
import { packHealthDocs, packSources, unpackHealthDocs, unpackSources } from '../packed-strings';

const PATHS = ['/a/.claude/skills/x/SKILL.md', '/b/.claude/skills/x/SKILL.md', '/a/.claude/w/.claude/agents/y.md', '/no/marker.md', '', null];
/** 응답을 오가며 JSON 이 된 뒤에도 같아야 한다. */
const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('packed-strings', () => {
  it('카탈로그 위치 — 풀면 원래와 같고 되풀이되는 글은 한 번만 적는다', () => {
    const sources = PATHS.map((file_path, i) => ({
      id: i || null, source: i % 2 ? 'userSettings' : null, source_root: i % 2 ? null : '/a', file_path, deleted_at: i === 3 ? 5 : null,
    }));
    const p = wire(packSources([{ name: 'x', sources }, { name: 'none', sources: [] }]));
    expect(p.rows.map((r) => ({ ...r, sources: unpackSources(p.strings, r.sources) }))).toEqual([{ name: 'x', sources }, { name: 'none', sources: [] }]);
    expect(new Set(p.strings).size).toBe(p.strings.length);
    expect(p.strings).toContain('/.claude/skills/x/SKILL.md');
  });

  it('문서 건강 행 — 숫자·참거짓·없음·목록·객체가 모두 원래와 같다', () => {
    const docs = PATHS.map((real_path, i) => ({
      id: i, name: `n${i}`, kind: 'skill', real_path, projects: i ? ['a', 'b'] : [], has_description: i > 2, interrupts: i ? 0 : null,
      rate: { called: i, denominator: 0 }, rule: null,
      locations: PATHS.slice(0, i).map((file_path) => ({ project: 'a', source: null, file_path })),
    }));
    expect(unpackHealthDocs(wire(packHealthDocs(docs))) as unknown).toEqual(docs);
    expect(unpackHealthDocs(wire(packHealthDocs([])))).toEqual([]);
  });

  it('문서 건강 위치의 번호·작업 복사본 표지 — 앞 네 칸은 그대로라 옛 화면도 읽는다', () => {
    const locations = [
      { id: 7, project: 'a', source: 'projectSettings', file_path: PATHS[0]!, work_copy: false },
      { id: 9, project: 'b', source: 'projectSettings', file_path: PATHS[1]!, work_copy: true },
    ];
    const old = locations.map(({ project, source, file_path }) => ({ project, source, file_path }));
    const now = wire(packHealthDocs([{ name: 'x', real_path: null, locations }]));
    expect(unpackHealthDocs(now)[0]!.locations).toEqual(locations);
    const before = wire(packHealthDocs([{ name: 'x', real_path: null, locations: old }]));
    expect(now.rows[0]![3].map((l) => l.slice(0, 4))).toEqual(before.rows[0]![3]);
    expect(unpackHealthDocs(before)[0]!.locations).toEqual(old);
  });
});
