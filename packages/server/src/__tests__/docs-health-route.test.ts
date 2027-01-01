/**
 * GET /api/docs-health — 규칙 기반 놓침 첫 판(HR2) 계약
 *
 * 운영 조건 그대로 만든다: 카탈로그가 본 프로젝트 루트(.git + CLAUDE.md 규칙 문장), 그 안에 따로 git 인 제품 레포,
 * 훅이 남긴 프롬프트·Skill·Bash 행(Bash 앞 80자 잘림, 원문·cwd 는 payload).
 *  - 규칙 = CLAUDE.md 와 .claude/rules 문장. 응답 rules 에 근거 파일·문장·서명.
 *  - rule_hits: 사람 턴 묶음마다 불림·놓침·보류, 근거 턴. 제품 레포 안 실행은 세지 않는다.
 *  - 같은 매개변수는 5분 캐시(meta.cached).
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createSession, createRequest, upsertMetaDocument } from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearDocsHealthCache } from '../hit-rate/service';
import { warmDocsHealth } from '../routes/docs-health';
import { unpackHealthDocs } from '../../../types/src/packed-strings';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-docs-health-'));
const TEST_DB_PATH = join(TEST_DIR, 'test.db');
const ROOT = join(realpathSync(TEST_DIR), 'hub'); // 폴더 이름 = 세션의 프로젝트 이름
const PRODUCT = join(ROOT, 'workspace', 'product');
let db: SpyglassDatabase;
const NOW = Date.now();
let seq = 0;
// 앞 120자의 끝에 걸리는 지어낸 키. 자른 뒤에 가리면 앞부분이 남는다.
const KEY = `ghp_${'a1'.repeat(18)}`;

const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, timestamp: NOW - 60_000 + seq * 10, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
const prompt = (turn: string, text: string): void =>
  req({ session_id: 's1', turn_id: turn, type: 'prompt', preview: text, payload: JSON.stringify({ prompt: text, cwd: ROOT }) });
const bash = (turn: string, command: string, cwd = ROOT): void =>
  req({
    session_id: 's1', turn_id: turn, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
    payload: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }),
  });
const skill = (turn: string, name: string): void =>
  req({ session_id: 's1', turn_id: turn, type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name });

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  mkdirSync(join(ROOT, '.claude', 'rules'), { recursive: true });
  mkdirSync(join(PRODUCT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '# 규칙\n\n- **Git**: 커밋은 `Skill("commit")`, 푸시는 `Skill("push")` 로 합니다. `git commit`·`git push` 를 직접 실행하지 않습니다.\n');
  writeFileSync(join(ROOT, '.claude', 'rules', 'notify.md'), '- 알림은 `Skill("notify")` 로만 하고 `curl` 로 웹훅을 부르지 않는다.\n');

  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  db.instance.query('INSERT INTO meta_documents (type, name, source, source_root) VALUES (?, ?, ?, ?)').run('skill', 'commit', 'projectSettings', ROOT);
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });

  // T1 사람: 스킬로 커밋(불림). T2 자동 알림: 같은 묶음.
  //   앞 80자를 넘지만 서명이 없는 명령 — 원문 컬럼(082)으로 보이므로 payload 를 풀 필요가 없다.
  prompt('T1', '커밋해 줘'); skill('T1', 'commit'); bash('T1', 'git commit -m a');
  bash('T1', `cd ${ROOT} && bun test ./packages/a.test.ts ./packages/b.test.ts ./packages/c.test.ts ./packages/d.test.ts`);
  prompt('T2', 'You have 1 orchestration message. Run `orca orchestration check`.'); bash('T2', 'git commit -m b');
  // T2 와 T3 사이 컨텍스트 압축 — 없으면 T3 손 커밋은 T1 의 commit 지침이 남은 '지침 적용 중'(불림)이다.
  seq += 1;
  createEvent(db.instance, {
    event_id: `ev-compact-${seq}`, event_type: 'PreCompact', session_id: 's1',
    timestamp: NOW - 60_000 + seq * 10, payload: JSON.stringify({ trigger: 'auto' }),
  });
  // T3 사람: 앞 80자가 cd 로 차서 잘린 손 커밋(놓침) + 제품 레포 안 푸시(세지 않음).
  prompt('T3', `정리하고 올려 줘 ${'가'.repeat(100)} ${KEY}`);
  bash('T3', `cd ${ROOT} && bun test ./packages/server/src/__tests__/a.test.ts ./packages/b.test.ts && git commit -m c`);
  bash('T3', 'git push origin main', PRODUCT);
  // T4 사람: 루트에서 손 푸시(놓침).
  prompt('T4', '푸시'); bash('T4', 'git push');
});
afterAll(() => {
  db.close();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

async function get(query = ''): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277/api/docs-health${query}`), db.instance);
  return { status: res.status, body: await res.json() };
}

describe('GET /api/docs-health — 규칙 기반 놓침', () => {
  it('CLAUDE.md·rules 문장에서 규칙을 뽑아 근거와 함께 준다', async () => {
    clearDocsHealthCache();
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.data.rules.map((r: any) => [r.doc, r.signatures, r.repo_root])).toEqual([
      ['commit', ['git commit'], ROOT],
      ['push', ['git push'], ROOT],
      ['notify', ['curl'], ROOT],
    ]);
    expect(body.data.rules[0].source_file).toBe(join(ROOT, 'CLAUDE.md'));
  });

  it('사람 턴 묶음마다 불림·놓침, 잘린 행은 원문으로, 제품 레포 실행은 제외', async () => {
    clearDocsHealthCache();
    const { body } = await get();
    const hit = (doc: string) => body.data.rule_hits.find((h: any) => h.doc === doc);
    expect(hit('commit')).toMatchObject({ called_turns: 1, manual_turns: 1, held_turns: 0, hit_rate: 0.5 });
    expect(hit('commit').evidence).toEqual([expect.objectContaining({ session_id: 's1', turn_id: 'T3', command_excerpt: 'git commit -m c' })]);
    expect(hit('push')).toMatchObject({ called_turns: 0, manual_turns: 1, held_turns: 0 });
    expect(hit('push').evidence.map((e: any) => e.turn_id)).toEqual(['T4']);
    expect(hit('notify')).toMatchObject({ called_turns: 0, manual_turns: 0, hit_rate: null });
    expect(body.data.rule_summary).toMatchObject({ human_turns: 3, auto_only_turns: 0, unknown_turns: 0 });
  });

  it('문서 하나의 부탁 — 안 부른 부탁의 수가 목록과 같고, 자르기 전에 비밀값을 가린다', async () => {
    clearDocsHealthCache();
    const { body } = await get();
    const { manual_turns, missed_days } = body.data.rule_hits.find((h: any) => h.doc === 'commit');
    expect(missed_days.reduce((n: number, d: any) => n + d.n, 0)).toBe(manual_turns);
    const { id } = body.data.docs.find((d: any) => d.name === 'commit');
    const res = await apiRouter(new Request(`http://127.0.0.1:45277/api/docs-health/docs/${id}/asks`), db.instance);
    const { data } = (await res.json()) as any;
    expect(data.missed.map((a: any) => a.turnId)).toEqual(['T3']);
    expect(data.missed).toHaveLength(manual_turns);
    expect(data.called.map((a: any) => [a.turnId, a.text])).toEqual([['T1', '커밋해 줘']]);
    expect(data.missed[0].text).toStartWith('정리하고 올려 줘');
    expect(data.missed[0].text).not.toContain('ghp_');
  });

  it('payload 는 서명이 맞은 Bash 행(저장소 판정용 cwd)만 푼다 — 원문은 tool_command 로 본다(082)', async () => {
    clearDocsHealthCache();
    const { body } = await get();
    // Bash 6행 중 서명(git commit·git push·curl)이 맞은 5행만. 서명 없는 긴 명령은 풀지 않는다.
    expect(body.data.rule_summary.decoded_commands).toBe(5);
  });

  it('기간 밖이면 묶음이 없다', async () => {
    const { body } = await get(`?from=${NOW + 1}&to=${NOW + 2}`);
    expect(body.data.rule_summary.human_turns).toBe(0);
    expect(body.data.range).toEqual({ from: NOW + 1, to: NOW + 2 });
  });

  it('같은 매개변수는 캐시에서 준다', async () => {
    clearDocsHealthCache();
    const first = await get('?project=hub');
    const second = await get('?project=hub');
    expect(first.body.meta.cached).toBe(false);
    expect(second.body.meta.cached).toBe(true);
    expect(second.body.data).toEqual(first.body.data);
  });

  it('HR2 필드는 그대로 두고 문서 건강 필드(docs·summary·ghost·unregistered·cleanup·copy_only_docs·interrupts_since·rules_unread)를 더한다', async () => {
    clearDocsHealthCache();
    const { body } = await get();
    expect(Object.keys(body.data).sort()).toEqual(
      ['cleanup', 'copy_only_docs', 'docs', 'ghost', 'interrupts_since', 'project_alias_no', 'range', 'rule_hits', 'rule_summary', 'rules', 'rules_unread', 'summary', 'unregistered'],
    );
    // 카탈로그에 있는 commit 문서 행에 규칙 결과가 붙는다(이름으로).
    const commit = body.data.docs.find((d: any) => d.name === 'commit');
    expect(commit.rule).toMatchObject({ called_turns: 1, manual_turns: 1, held_turns: 0, hit_rate: 0.5 });
    expect(body.data.summary.needs_fix).toBe(2); // commit·push 놓침
  });

  it('shape=packed 는 docs 모양만 다르고 풀면 기본 응답과 같다 — 작업 복사본에만 있는 문서의 이름도 실린다', async () => {
    const copy = join(ROOT, '.worktrees', 'a');
    for (const [type, name] of [['skill', 'only-b'], ['agent', 'only-a']] as const) {
      upsertMetaDocument(db.instance, {
        type, name, source: 'projectSettings', source_root: copy, file_path: join(copy, '.claude', name),
        description: '', user_invocable: false, frontmatter_json: null, seen_at: NOW,
      });
    }
    clearDocsHealthCache();
    const { body: full } = await get();
    expect(full.data.copy_only_docs).toEqual([{ kind: 'agent', name: 'only-a' }, { kind: 'skill', name: 'only-b' }]);
    expect(full.data.summary.copy_only).toBe(2);
    const { body } = await get('?shape=packed');
    expect(full.data.docs.length).toBeGreaterThan(0);
    expect(Array.isArray(body.data.docs)).toBe(false);
    expect({ ...body.data, docs: unpackHealthDocs(body.data.docs) }).toEqual(full.data);
  });

  it('세션이 없는 프로젝트의 문서 위치도 project_alias_no 에 번호가 있다(5.0.1 E5 빈틈)', async () => {
    // 카탈로그 스캔이 기록한 위치 — 이 프로젝트에서 세션이 열린 적은 없다.
    const lonely = join(TEST_DIR, 'lonely-proj');
    upsertMetaDocument(db.instance, {
      type: 'skill', name: 'tidy', source: 'projectSettings', source_root: lonely, file_path: join(lonely, '.claude/skills/tidy/SKILL.md'),
      description: '정리', user_invocable: false, frontmatter_json: null, seen_at: NOW,
    });
    clearDocsHealthCache();
    const { body } = await get();
    const tidy = body.data.docs.find((d: any) => d.name === 'tidy');
    expect(tidy.locations.map((l: any) => l.project)).toEqual(['lonely-proj']);
    expect(body.data.project_alias_no['lonely-proj']).toBeNumber();
  });

  it('서명이 한 단어(curl)인 규칙은 rules·rule_hits 행에 broad: true', async () => {
    clearDocsHealthCache();
    const { body } = await get();
    const broadOf = (rows: any[]) => Object.fromEntries(rows.map((r) => [r.doc, r.broad]));
    expect(broadOf(body.data.rules)).toEqual({ commit: false, push: false, notify: true });
    expect(broadOf(body.data.rule_hits)).toEqual({ commit: false, push: false, notify: true });
  });

  it('캐시된 응답도 문서 건강 필드를 함께 준다(같은 cacheKey)', async () => {
    clearDocsHealthCache();
    await get('?project=hub');
    const second = await get('?project=hub');
    expect(second.body.meta.cached).toBe(true);
    expect(second.body.data.docs).toBeArray();
    expect(second.body.data.summary).toHaveProperty('needs_fix');
  });

  // 콜드 2초(개발 대장 결정, 5.0.0): 서버가 뜬 뒤 배경에서 기본 매개변수로 한 번 계산해 메모·5분 캐시를 채운다.
  it('예열하면 기본 매개변수의 첫 요청이 캐시에서 나간다', async () => {
    clearDocsHealthCache();
    warmDocsHealth(db.instance);
    const { body } = await get();
    expect(body.meta.cached).toBe(true);
    expect(body.data.docs).toBeArray();
  });

  // 콜드 응답 시간(ADR-009 5): 잘린 Bash 행 payload 풀기가 대부분이다. 원본 행은 바뀌지 않으므로 푼 명령을
  //   요청 id 로 메모해, 결과 캐시(5분)가 지난 뒤 다시 계산할 때는 새 행만 푼다. (이 테스트는 payload 를 지우므로 맨 끝)
  it('결과 캐시가 지나도 이미 푼 Bash 명령은 다시 읽지 않는다(요청 id 메모)', async () => {
    clearDocsHealthCache();
    await get();
    const t3 = db.instance.query(
      "SELECT id FROM requests WHERE turn_id = 'T3' AND tool_name = 'Bash' AND tool_detail LIKE 'cd %'",
    ).get() as { id: string };
    db.instance.query('DELETE FROM request_payloads WHERE request_id = ?').run(t3.id);
    clearDocsHealthCache();
    const { body } = await get();
    const commit = body.data.rule_hits.find((h: any) => h.doc === 'commit');
    expect(commit.evidence.map((e: any) => e.turn_id)).toEqual(['T3']);
  });

  it('콜드 계산 진단 — 푼 프롬프트 수와 압축을 읽은 세션 수를 rule_summary 에 싣는다', async () => {
    clearDocsHealthCache();
    const { body } = await get('?project=hub&from=0');
    // 프롬프트 4행 모두 출처 미분류(createRequest 는 prompt_origin 을 쓰지 않는다)라 4행을 푼다.
    expect(body.data.rule_summary.decoded_prompts).toBe(4);
    // 규칙 스킬을 부른 세션(s1)만 압축을 읽는다.
    expect(body.data.rule_summary.compaction_sessions).toBe(1);
  });

  it('GET 이외는 처리하지 않는다', async () => {
    const res = await apiRouter(new Request('http://127.0.0.1:45277/api/docs-health', { method: 'POST' }), db.instance);
    expect(res.status).toBe(404);
  });
});
