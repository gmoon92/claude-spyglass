/**
 * listMetaDocsWithUsage — 호출 수 정의·실패 수·폴더명 별칭 (ux-clarity 점검 M-5·M-12)
 *
 * 운영에서 본 조건을 그대로 재현한다:
 *  - M-5: 실패한 호출은 PostToolUse 가 오지 않아 requests 에 pre_tool 행으로만 남는다. 카탈로그 '호출' 은
 *         이 행까지 세어 도구 탭(완료만)·일별 요약(calls)과 숫자가 달랐다(blog-editor 14 vs 13).
 *         실패 수는 stats_meta_usage_hourly.failures(PostToolUseFailure)에만 있다.
 *  - M-12: 스킬 폴더 이름(claudecode-fetch)과 frontmatter name(cc:fetch)이 다르면, 폴더 이름으로 부른 호출이
 *          카탈로그 행과 매칭되지 않아 '미등록 호출 1' + '미사용 1' 로 두 번 잡혔다.
 */

import { describe, it, expect, beforeEach, afterEach, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SpyglassDatabase,
  closeDatabase,
  createSession,
  createRequest,
  listMetaDocsWithUsage,
  recordMetaUsageFailure,
  upsertMetaDocument,
} from '../index';

// 실행마다 따로 만든 임시 폴더 — 같은 ms 에 시작한 다른 run 과 DB 파일을 나눠 쓰면 상대 정리가 이쪽 DB 를 지운다.
const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-meta-usage-counts-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');

describe('listMetaDocsWithUsage — 호출 수·실패 수·별칭', () => {
  let db: SpyglassDatabase;
  const now = Date.now();
  const sessionId = 'sess-counts';

  function skillDoc(name: string, dir: string, root = '/repo/hub') {
    upsertMetaDocument(db.instance, {
      type: 'skill',
      name,
      source: 'projectSettings',
      source_root: root,
      file_path: `${root}/.claude/skills/${dir}/SKILL.md`,
      description: null,
      user_invocable: true,
      frontmatter_json: null,
      seen_at: now,
    });
  }

  function call(id: string, toolName: 'Skill' | 'Agent', detail: string, eventType: 'tool' | 'pre_tool', ts = now - 60_000) {
    createRequest(db.instance, {
      id,
      session_id: sessionId,
      timestamp: ts,
      type: 'tool_call',
      tool_name: toolName,
      tool_detail: detail,
      tool_use_id: `tu-${id}`,
      event_type: eventType,
      tokens_total: 10,
      duration_ms: 5,
    });
  }

  beforeEach(() => {
    db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
    createSession(db.instance, { id: sessionId, project_name: 'hub', started_at: now - 3_600_000 });
  });

  afterEach(() => {
    closeDatabase();
    for (const s of ['', '-wal', '-shm']) { try { require('fs').unlinkSync(TEST_DB_PATH + s); } catch { /* ignore */ } }
  });

  it('M-5: 호출 수는 완료된 호출만 센다 — 실패로 남은 pre_tool 행은 빠지고 failures 로 따로 나온다', () => {
    skillDoc('blog-editor', 'blog-editor');
    call('ok-1', 'Skill', 'blog-editor', 'tool');
    call('ok-2', 'Skill', 'blog-editor', 'tool');
    call('fail-1', 'Skill', 'blog-editor', 'pre_tool'); // PostToolUse 없이 남은 실패 시도
    recordMetaUsageFailure(db.instance, { sessionId, timestamp: now - 60_000, kind: 'skill', name: 'blog-editor' });

    const row = listMetaDocsWithUsage(db.instance).find((r) => r.name === 'blog-editor');
    expect(row?.invocations).toBe(2);
    expect(row?.failures).toBe(1);
  });

  it('M-5: 기간·프로젝트 필터가 있어도 같은 정의다', () => {
    skillDoc('blog-editor', 'blog-editor');
    call('ok-1', 'Skill', 'blog-editor', 'tool');
    call('fail-1', 'Skill', 'blog-editor', 'pre_tool');
    recordMetaUsageFailure(db.instance, { sessionId, timestamp: now - 60_000, kind: 'skill', name: 'blog-editor' });

    const row = listMetaDocsWithUsage(db.instance, { fromTs: now - 86_400_000, toTs: now, project: 'hub' })
      .find((r) => r.name === 'blog-editor');
    expect(row?.invocations).toBe(1);
    expect(row?.failures).toBe(1);

    const other = listMetaDocsWithUsage(db.instance, { project: 'other' }).find((r) => r.name === 'blog-editor');
    expect(other?.invocations).toBe(0);
    expect(other?.failures).toBe(0);
  });

  it('M-12: 폴더 이름으로 부른 호출은 frontmatter 이름 행에 합쳐지고 미등록 호출로 남지 않는다', () => {
    skillDoc('cc:fetch', 'claudecode-fetch');
    call('by-name', 'Skill', 'cc:fetch', 'tool', now - 120_000);
    call('by-dir', 'Skill', 'claudecode-fetch', 'tool', now - 60_000);

    const rows = listMetaDocsWithUsage(db.instance);
    const doc = rows.find((r) => r.name === 'cc:fetch');
    expect(doc?.invocations).toBe(2);
    expect(doc?.last_used_at).toBe(now - 60_000);
    expect(doc?.first_used_at).toBe(now - 120_000);
    expect(rows.find((r) => r.name === 'claudecode-fetch')).toBeUndefined();
  });

  it('M-12: 같은 이름 정의가 경로마다 있어도 별칭 호출은 그 행들 모두에 같은 값으로 붙는다', () => {
    skillDoc('cc:fetch', 'claudecode-fetch', '/repo/hub');
    skillDoc('cc:fetch', 'claudecode-fetch', '/repo/toy');
    call('by-dir', 'Skill', 'claudecode-fetch', 'tool');

    const rows = listMetaDocsWithUsage(db.instance).filter((r) => r.name === 'cc:fetch');
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.invocations)).toEqual([1, 1]);
  });

  it('M-12: 폴더 이름의 실패도 정의 행으로 간다', () => {
    skillDoc('cc:fetch', 'claudecode-fetch');
    recordMetaUsageFailure(db.instance, { sessionId, timestamp: now - 60_000, kind: 'skill', name: 'claudecode-fetch' });

    const rows = listMetaDocsWithUsage(db.instance);
    expect(rows.find((r) => r.name === 'cc:fetch')?.failures).toBe(1);
    expect(rows.find((r) => r.name === 'claudecode-fetch')).toBeUndefined();
  });

  it('별칭과 같은 이름의 정의가 따로 있으면 그 정의가 이긴다(합치지 않는다)', () => {
    skillDoc('cc:fetch', 'claudecode-fetch');
    skillDoc('claudecode-fetch', 'other-dir');
    call('by-dir', 'Skill', 'claudecode-fetch', 'tool');

    const rows = listMetaDocsWithUsage(db.instance);
    expect(rows.find((r) => r.name === 'claudecode-fetch')?.invocations).toBe(1);
    expect(rows.find((r) => r.name === 'cc:fetch')?.invocations).toBe(0);
  });

  it('정의가 없는 실패만 있는 이름은 미등록 행으로 나온다(실패도 사용 흔적)', () => {
    recordMetaUsageFailure(db.instance, { sessionId, timestamp: now - 60_000, kind: 'agent', name: 'ghost' });

    const ghost = listMetaDocsWithUsage(db.instance).find((r) => r.name === 'ghost');
    expect(ghost?.id).toBeNull();
    expect(ghost?.invocations).toBe(0);
    expect(ghost?.failures).toBe(1);
  });
});

// 임시 폴더 정리 — 파일 끝에 두어 다른 정리(DB 닫기) 뒤에 돈다.
afterAll(() => { rmSync(TEST_DIR, { recursive: true, force: true }); });
