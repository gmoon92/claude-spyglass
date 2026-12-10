/**
 * 자동 호출 대상이 아닌 문서(K2) — `disable-model-invocation: true` 문서는 놓침을 세지 않는다.
 *
 * 배경(5.1 상세 기획 hitrate-plan.md K2): 모델이 부를 수 없게 만든 문서(사용자가 `/이름` 으로만 부르는 문서)를
 *   "놓쳤다" 고 하면 틀린 지적이다. 표시는 스캐너가 frontmatter 전체를 frontmatter_json 에 이미 저장하므로
 *   마이그레이션 없이 조회에서 읽는다.
 *
 * 운영 조건 그대로: 실제 SKILL.md 를 scanRoot → upsertMetaDocument 로 저장하고, CLAUDE.md 규칙 문장과
 *   훅이 남긴 프롬프트·Bash 행으로 판정한다.
 * 기대:
 *  - /api/meta-docs(원본·group=name)와 /api/docs-health 문서 행에 auto_invocable(true/false)
 *  - auto_invocable=false 문서의 rule_hits 는 놓침을 세지 않는다(manual 0·hit_rate null·근거 없음, 표지 false)
 *  - needs_fix·정리 후보(90일 미사용)에 넣지 않는다
 */

import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession, upsertMetaDocument } from '@spyglass/storage';
import { scanRoot } from '@spyglass/meta-docs';
import { apiRouter } from '../api';
import { clearDocsHealthCache } from '../hit-rate/service';

const DAY = 86_400_000;
const NOW = Date.now();
const TMP = mkdtempSync(join(tmpdir(), 'spyglass-auto-invocable-'));
const ROOT = realpathSync(mkdtempSync(join(TMP, 'hub-')));
let db: SpyglassDatabase;
let seq = 0;

function skill(name: string, extraFrontmatter = ''): void {
  const dir = join(ROOT, '.claude', 'skills', name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} 설명\n${extraFrontmatter}---\nbody\n`);
}
const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, timestamp: NOW - 60_000 + seq * 10, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
const prompt = (turn: string, text: string): void =>
  req({ session_id: 's1', turn_id: turn, type: 'prompt', payload: JSON.stringify({ prompt: text, cwd: ROOT }) });
const bash = (turn: string, command: string): void =>
  req({
    session_id: 's1', turn_id: turn, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
    payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }),
  });

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'));
  writeFileSync(join(ROOT, 'CLAUDE.md'), [
    '# 규칙',
    '',
    '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.',
    '- 배포는 `Skill("release")` 로 합니다. `git tag` 를 직접 실행하지 않습니다.',
    '',
  ].join('\n'));
  skill('commit');
  skill('release', 'disable-model-invocation: true\n');

  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  // 200일 전에 처음 본 문서 — 둘 다 90일 미사용이다.
  for (const c of scanRoot(ROOT, 'projectSettings', ROOT)) upsertMetaDocument(db.instance, { ...c, seen_at: NOW - 200 * DAY });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  // 사람 턴 둘: 손 커밋(놓침), 손 태그(자동 호출 대상 아님 → 놓침 아님).
  prompt('T1', '커밋'); bash('T1', 'git commit -m a');
  prompt('T2', '태그'); bash('T2', 'git tag v1');
});

afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

async function get(path: string): Promise<any> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277${path}`), db.instance);
  return (await res.json()).data;
}

describe('자동 호출 대상 아님(K2)', () => {
  it('카탈로그 목록(원본·group=name)에 auto_invocable 을 싣는다', async () => {
    for (const path of ['/api/meta-docs', '/api/meta-docs?group=name']) {
      const rows = await get(path);
      const flag = Object.fromEntries(rows.map((r: any) => [r.name, r.auto_invocable]));
      expect(flag).toMatchObject({ commit: true, release: false });
    }
  });

  it('docs-health 문서 행에 표시를 남긴다', async () => {
    clearDocsHealthCache();
    const data = await get('/api/docs-health');
    const flag = Object.fromEntries(data.docs.map((d: any) => [d.name, d.auto_invocable]));
    expect(flag).toEqual({ commit: true, release: false });
  });

  it('자동 호출 대상이 아닌 문서는 rule_hits 의 놓침을 세지 않는다', async () => {
    clearDocsHealthCache();
    const data = await get('/api/docs-health');
    const hit = (doc: string) => data.rule_hits.find((h: any) => h.doc === doc);
    expect(hit('commit')).toMatchObject({ manual_turns: 1, auto_invocable: true });
    expect(hit('release')).toMatchObject({ manual_turns: 0, hit_rate: null, evidence: [], auto_invocable: false });
  });

  it('needs_fix·정리 후보에 넣지 않는다', async () => {
    clearDocsHealthCache();
    const data = await get('/api/docs-health');
    expect(data.summary.needs_fix).toBe(1); // commit 만
    const unused = data.cleanup.filter((c: any) => c.reason === 'unused-90d').map((c: any) => c.name);
    expect(unused).toEqual(['commit']);
  });
});
