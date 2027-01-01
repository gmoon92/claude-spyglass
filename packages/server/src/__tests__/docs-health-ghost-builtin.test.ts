/**
 * 문서 건강 개요 — 헛도는 호출(ghost)은 등록이 지워진 이름만이다. 내장·플러그인 호출은 넣지 않고(확인된 버그, 중간 대장
 *   msg_6b9f508af9f7), 등록된 적 없는 이름은 unregistered 로 따로 준다 — 「옛 이름」 이라고 하면 틀린 말이다.
 *
 * 재현(샌드박스 45399): ghost 11개 중 Explore·general-purpose·Plan·claude-code-guide(내장 에이전트), claude-in-chrome
 *   (내장 스킬), `플러그인:이름` 꼴이 섞여 summary.ghost_calls 59. 같은 화면 카탈로그는 이것들을 빼고 '미등록 호출 2' 로
 *   보여 숫자가 어긋났고, 정리 후보(ghost)에 내장 에이전트가 "이름 맞추기 후보" 로 올라왔다.
 * 기대: 카탈로그와 같은 규칙(@spyglass/types isExternalDocName)으로 빼고, 진짜 옛 이름 호출만 ghost 로 남는다. 내장 fork 도 같다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { buildDocsOverview } from '../docs-health/overview';

const TMP = mkdtempSync(join(tmpdir(), 'spyglass-ghost-builtin-'));
const NOW = Date.now();
let db: SpyglassDatabase;
let seq = 0;

function call(tool: 'Skill' | 'Agent', name: string, at = NOW - 60_000): void {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, session_id: 's1', turn_id: `T${seq}`, timestamp: at + seq, type: 'tool_call',
    tool_name: tool, tool_detail: name, tool_use_id: `tu${seq}`, event_type: 'tool',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
  } as never);
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  const doc = (name: string, deletedAt: number | null, root = TMP) =>
    db.instance.query('INSERT INTO meta_documents (type, name, source, source_root, file_path, deleted_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('skill', name, 'projectSettings', root, join(root, name, 'SKILL.md'), deletedAt);
  doc('commit', null);
  doc('cc:fetch', null); // 이름에 ':' 가 든 사용자 문서 — 플러그인이 아니다
  doc('old-name', NOW - 3_600_000);
  doc('old-slash', NOW - 3_600_000);
  doc('report', NOW - 3_600_000);
  doc('tried', NOW - 3_600_000, join(TMP, '.worktrees', 'a')); // 워크트리에서만 시험하고 정리한 이름
  call('Skill', 'tried');
  call('Skill', 'commit');
  call('Skill', 'report');           // 지워진 이름 — 끝이 같은 플러그인 스킬이 있어도 ghost
  call('Skill', 'tools:report');
  call('Agent', 'Explore');          // 내장 에이전트
  call('Skill', 'claude-in-chrome'); // 내장 스킬
  call('Skill', 'git:commit');       // 플러그인
  call('Agent', 'fork');             // 내장 에이전트
  call('Skill', 'old-name');         // 진짜 옛 이름 — ghost
  call('Skill', 'creator');          // 플러그인 스킬을 짧게 부름
  call('Skill', 'tools:creator', NOW - 40 * 86_400_000); // 같은 플러그인 스킬을 기간 밖에서 부름
  call('Skill', 'cc:fetch');
  call('Skill', 'fetch');            // 등록된 적 없는 이름
  call('Agent', 'web-fetch');        // 등록된 적 없는 이름
  createRequest(db.instance, {       // 지워진 스킬을 `/이름` 으로 부름 — 명령으로 남는다
    id: 'slash', session_id: 's1', turn_id: 'TS', timestamp: NOW - 60_000, type: 'prompt', slash_command: 'old-slash',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
  } as never);
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('buildDocsOverview — 내장·플러그인 호출은 ghost 가 아니다', () => {
  it('ghost·정리 후보(ghost)·ghost_calls 에 진짜 옛 이름만 남는다', () => {
    const o = buildDocsOverview(db.instance, { from: NOW - 86_400_000, to: NOW }, NOW);
    expect(o.ghost.map((g) => g.name).sort()).toEqual(['old-name', 'old-slash', 'report']);
    expect(o.cleanup.filter((c) => c.reason === 'ghost').map((c) => c.name).sort()).toEqual(['old-name', 'old-slash', 'report']);
    expect(o.summary.ghost_calls).toBe(3);
  });

  it('등록된 적 없는 이름은 따로 주고 정리 후보에 넣지 않는다', () => {
    const o = buildDocsOverview(db.instance, { from: NOW - 86_400_000, to: NOW }, NOW);
    expect(o.unregistered.map((g) => [g.kind, g.name, g.calls]).sort()).toEqual([['agent', 'web-fetch', 1], ['skill', 'fetch', 1], ['skill', 'tried', 1]]);
    expect(o.cleanup.map((c) => c.name)).not.toContain('fetch');
  });
});
