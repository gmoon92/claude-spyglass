/**
 * 문서 건강 개요 — 헛도는 호출(ghost)에 내장·플러그인 호출을 넣지 않는다(확인된 버그, 중간 대장 msg_6b9f508af9f7).
 *
 * 재현(샌드박스 45399): ghost 11개 중 Explore·general-purpose·Plan·claude-code-guide(내장 에이전트), claude-in-chrome
 *   (내장 스킬), `플러그인:이름` 꼴이 섞여 summary.ghost_calls 59. 같은 화면 카탈로그는 이것들을 빼고 '미등록 호출 2' 로
 *   보여 숫자가 어긋났고, 정리 후보(ghost)에 내장 에이전트가 "이름 맞추기 후보" 로 올라왔다.
 * 기대: 카탈로그와 같은 규칙(@spyglass/types isExternalDocName)으로 빼고, 진짜 옛 이름 호출만 ghost 로 남는다.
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

function call(tool: 'Skill' | 'Agent', name: string): void {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, session_id: 's1', turn_id: `T${seq}`, timestamp: NOW - 60_000 + seq, type: 'tool_call',
    tool_name: tool, tool_detail: name, tool_use_id: `tu${seq}`, event_type: 'tool',
    tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 1,
  } as never);
}

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  db.instance.query('INSERT INTO meta_documents (type, name, source, source_root, file_path) VALUES (?, ?, ?, ?, ?)')
    .run('skill', 'commit', 'projectSettings', TMP, join(TMP, 'commit', 'SKILL.md'));
  call('Skill', 'commit');
  call('Agent', 'Explore');          // 내장 에이전트
  call('Skill', 'claude-in-chrome'); // 내장 스킬
  call('Skill', 'git:commit');       // 플러그인
  call('Skill', 'old-name');         // 진짜 옛 이름 — ghost
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('buildDocsOverview — 내장·플러그인 호출은 ghost 가 아니다', () => {
  it('ghost·정리 후보(ghost)·ghost_calls 에 진짜 옛 이름만 남는다', () => {
    const o = buildDocsOverview(db.instance, { from: NOW - 86_400_000, to: NOW }, NOW);
    expect(o.ghost.map((g) => g.name)).toEqual(['old-name']);
    expect(o.cleanup.filter((c) => c.reason === 'ghost').map((c) => c.name)).toEqual(['old-name']);
    expect(o.summary.ghost_calls).toBe(1);
  });
});
