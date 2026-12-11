/**
 * 문서 건강 docs[].rate — 다시 부름(recall_miss)과 묶음 기준 불림(K1·K8, 5.1) 계약
 *
 * 개발 대장 지시(2026-12-11): 모델이 안 부른 묶음 뒤 사용자가 `/이름` 으로 다시 부르면 그 앞 묶음은 놓침(recall_miss)이고,
 * `/이름` 묶음은 불림에서 뺀다 — 같은 부탁이 called·recall_miss 에 두 번 세어지지 않게. 규칙 없는 문서의 called 는
 * 불린 턴 수(자동 턴 포함)가 아니라 사람 턴 묶음 수. 자동 호출 대상이 아닌 문서(K2)는 recall_miss 가 없다.
 * cases 응답 rate 도 같은 값(overview docRate 한 곳).
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearDocsHealthCache } from '../hit-rate/service';

const TEST_DIR = mkdtempSync(join(tmpdir(), 'spyglass-recall-rate-'));
let db: SpyglassDatabase;
const NOW = Date.now();
let seq = 0;
const ids: Record<string, number> = {};

const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, timestamp: NOW - 600_000 + seq * 1000, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
const prompt = (turn: string, text: string, origin = 'human'): void =>
  req({ session_id: 's1', turn_id: turn, type: 'prompt', preview: text, prompt_origin: origin });
const skill = (turn: string, name: string): void =>
  req({ session_id: 's1', turn_id: turn, type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name });
const addDoc = (name: string, description: string, frontmatter: string | null = null): void => {
  ids[name] = (
    db.instance
      .query(
        `INSERT INTO meta_documents (type, name, source, source_root, file_path, description, frontmatter_json, first_seen_at)
         VALUES ('skill', ?, 'userSettings', '/home/u/.claude', ?, ?, ?, 0) RETURNING id`,
      )
      .get(name, `/home/u/.claude/skills/${name}/SKILL.md`, description, frontmatter) as { id: number }
  ).id;
};

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TEST_DIR, 'test.db'), autoInit: true });
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  addDoc('commit', '변경사항을 분석해 커밋 메시지를 쓰고 커밋합니다. 커밋 나누기 요청에 사용하세요.');
  addDoc('release', '릴리스 노트를 쓰고 배포 버전을 올립니다.', JSON.stringify({ 'disable-model-invocation': true }));
  // T1 사람: 커밋 부탁 — 모델이 안 부름. T2 사람: /commit 으로 다시 부름 → T1 은 recall_miss, T2 는 불림에서 뺀다.
  prompt('T1', '변경사항 커밋 메시지 써서 커밋 나눠줘');
  prompt('T2', '/commit');
  skill('T2', 'commit');
  // T3 사람: 스킬로 불림 + 같은 묶음의 자동 턴 T4 에서도 불림 → 불린 턴은 2 지만 묶음은 1.
  prompt('T3', '커밋해줘');
  skill('T3', 'commit');
  prompt('T4', '알림', 'auto');
  skill('T4', 'commit');
  // T5 사람: 배포 이야기 — 모델이 안 부름. T6 사람: /release (K2 문서 — 직접 부르는 문서라 다시 부름이 아니다).
  prompt('T5', '릴리스 노트 쓰고 배포 버전 올려');
  prompt('T6', '/release');
});
afterAll(() => {
  db.close();
  clearDocsHealthCache();
  rmSync(TEST_DIR, { recursive: true, force: true });
});

async function get(path: string): Promise<any> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45277${path}`), db.instance);
  return (await res.json()).data;
}

describe('docs[].rate — 다시 부름과 묶음 기준 불림', () => {
  it('다시 부른 /이름 묶음은 불림에서 빠지고 앞 묶음이 recall_miss — 자동 턴의 호출은 묶음 하나로', async () => {
    clearDocsHealthCache();
    const data = await get('/api/docs-health');
    const commit = data.docs.find((d: any) => d.name === 'commit');
    // 불린 묶음: T2(/commit, 다시 부름이라 뺌)·T3 묶음(T3+T4) → 1. 놓침: T1(다시 부름) → 1.
    expect(commit.rate).toEqual({ called: 1, rule_miss: 0, recall_miss: 1, judged_miss: 0, denominator: 2 });
  });

  it('자동 호출 대상이 아닌 문서(K2)는 /이름 으로 불러도 recall_miss 가 없다', async () => {
    const data = await get('/api/docs-health');
    const release = data.docs.find((d: any) => d.name === 'release');
    expect(release.rate.recall_miss).toBe(0);
  });

  it('cases 응답 rate 는 개요 표와 같은 값', async () => {
    const data = await get(`/api/docs-health/docs/${ids.commit}/cases`);
    expect(data.rate).toMatchObject({ called: 1, rule_miss: 0, recall_miss: 1, judged_miss: 0 });
    expect(data.direct_calls).toBe(1);
    // 자동 턴 T4 는 사람 턴에서 빠짐 — 개발자 표에 수로만. T6(/release) 는 K2 문서라 겹침 없음 수도 없다.
    expect(data.excluded).toEqual({ auto_turns: 1, recall_no_overlap: 0 });
    // 다시 부름으로 센 T1 은 판정 대기에 다시 나오지 않는다.
    expect(data.pending.map((p: any) => p.turn_id)).not.toContain('T1');
  });
});
