/**
 * docs-health-verdicts.test.ts — 놓침 후보 판정 API 와 히트율 구성(5.1 HR3a, K1·K4·K5).
 *
 *  POST   /api/docs-health/verdicts { turn_id, doc_id, verdict } → 200 { success: true, data: { verdict, judged_at } }
 *         doc_id 는 카탈로그 행 id — 서버가 (kind, name) 으로 바꿔 저장한다(합치기·재스캔으로 id 가 바뀌어도 판정이 남게).
 *         모르는 doc_id·찾을 수 없는 턴 404, verdict 가 yes|no|unknown 밖이면 400.
 *  DELETE /api/docs-health/verdicts?turn_id=&doc_id= → 200 { success: true, data: { deleted } } (없어도 200).
 *  응답 봉투는 다른 /api 와 같다(routes/_shared jsonResponse — 실패는 { success: false, error }).
 *  GET    /api/docs-health — docs[].rate = { called, rule_miss, recall_miss, judged_miss, denominator } 를 모든 행에 준다(K5 계약:
 *         분모 0 도 숫자 0 으로 — 필드가 없으면 옛 서버). judged_miss 는 응답 때 붙여 판정 직후 캐시를 지우지 않아도 반영된다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createRequest, createSession, listDocVerdicts } from '@spyglass/storage';
import { apiRouter } from '../api';
import { clearDocsHealthCache } from '../hit-rate/service';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-verdicts-')));
const ROOT = join(TMP, 'hub');
const NOW = Date.now();
let db: SpyglassDatabase;
let seq = 0;
let commitId = 0;
let tidyId = 0;

const req = (p: Record<string, unknown>): void => {
  seq += 1;
  createRequest(db.instance, {
    id: `r${seq}`, session_id: 's1', timestamp: NOW - 60_000 + seq * 10, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p,
  } as never);
};
const prompt = (turn: string, text: string): void =>
  req({ turn_id: turn, type: 'prompt', preview: text, payload: JSON.stringify({ prompt: text, cwd: ROOT }) });
const bash = (turn: string, command: string): void =>
  req({
    turn_id: turn, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command.slice(0, 80),
    payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command } }),
  });
const skill = (turn: string, name: string): void =>
  req({ turn_id: turn, type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name });

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await apiRouter(new Request(`http://127.0.0.1:45491${path}`, {
    method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
  }), db.instance);
  return { status: res.status, body: await res.json() };
}
const docRow = (body: any, name: string) => body.data.docs.find((d: any) => d.name === name);

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n');
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  const ins = db.instance.query('INSERT INTO meta_documents (type, name, source, source_root, description) VALUES (?, ?, ?, ?, ?) RETURNING id');
  commitId = (ins.get('skill', 'commit', 'projectSettings', ROOT, '변경을 커밋한다') as { id: number }).id;
  tidyId = (ins.get('skill', 'tidy', 'projectSettings', ROOT, '정리한다') as { id: number }).id;
  createSession(db.instance, { id: 's1', project_name: 'hub', started_at: NOW - 3_600_000 });
  // T1 불림, (압축), T2 손 커밋(규칙 놓침), T3 설명 매칭 후보가 될 부탁(판정 대상).
  prompt('s1-T1', '커밋해 줘'); skill('s1-T1', 'commit');
  // 압축 — 없으면 T2 손 커밋은 T1 의 commit 지침이 남은 '지침 적용 중'(불림, K11)이다.
  seq += 1;
  createEvent(db.instance, {
    event_id: `ev-compact-${seq}`, event_type: 'PreCompact', session_id: 's1', timestamp: NOW - 60_000 + seq * 10, payload: JSON.stringify({ trigger: 'auto' }),
  });
  prompt('s1-T2', '정리하고 올려'); bash('s1-T2', 'git commit -m a');
  prompt('s1-T3', '변경 저장해 줘 /Users/someone/hub/a.ts');
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('POST /api/docs-health/verdicts', () => {
  it('판정을 (turn_id, kind, name) 으로 저장하고 verdict·judged_at 을 준다', async () => {
    const { status, body } = await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: commitId, verdict: 'yes' });
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: true, data: { verdict: 'yes' } });
    expect(body.data.judged_at).toBeNumber();
    expect(listDocVerdicts(db.instance, { kind: 'skill', name: 'commit' })).toEqual([
      expect.objectContaining({ turn_id: 's1-T3', verdict: 'yes', excerpt: '변경 저장해 줘 {path}' }),
    ]);
  });

  it('같은 사례를 다시 보내면 판정이 바뀐다(K4)', async () => {
    await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: tidyId, verdict: 'no' });
    await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: tidyId, verdict: 'unknown' });
    expect(listDocVerdicts(db.instance, { kind: 'skill', name: 'tidy' }).map((r) => r.verdict)).toEqual(['unknown']);
  });

  it('verdict 가 yes|no|unknown 밖이면 400, 필드가 빠져도 400', async () => {
    expect((await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: commitId, verdict: 'maybe' })).status).toBe(400);
    expect((await call('POST', '/api/docs-health/verdicts', { doc_id: commitId, verdict: 'yes' })).status).toBe(400);
    expect((await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: 'x', verdict: 'yes' })).status).toBe(400);
  });

  it('모르는 doc_id·찾을 수 없는 턴은 404', async () => {
    expect((await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: 999_999, verdict: 'yes' })).status).toBe(404);
    expect((await call('POST', '/api/docs-health/verdicts', { turn_id: 'gone-T1', doc_id: commitId, verdict: 'yes' })).status).toBe(404);
  });
});

describe('DELETE /api/docs-health/verdicts', () => {
  it('되돌리면 지워지고, 없는 것을 지워도 200', async () => {
    await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T1', doc_id: tidyId, verdict: 'no' });
    const first = await call('DELETE', `/api/docs-health/verdicts?turn_id=s1-T1&doc_id=${tidyId}`);
    expect(first).toEqual({ status: 200, body: { success: true, data: { deleted: true } } });
    expect(listDocVerdicts(db.instance, { kind: 'skill', name: 'tidy' }).map((r) => r.turn_id)).toEqual(['s1-T3']);
    expect((await call('DELETE', `/api/docs-health/verdicts?turn_id=s1-T1&doc_id=${tidyId}`))).toEqual({ status: 200, body: { success: true, data: { deleted: false } } });
  });

  it('turn_id·doc_id 가 없으면 400, 모르는 doc_id 는 404', async () => {
    expect((await call('DELETE', '/api/docs-health/verdicts?turn_id=s1-T1')).status).toBe(400);
    expect((await call('DELETE', '/api/docs-health/verdicts?turn_id=s1-T1&doc_id=999999')).status).toBe(404);
  });
});

describe('GET /api/docs-health — docs[].rate (K1·K5)', () => {
  it('모든 문서 행에 rate 를 주고, 사례가 없으면 분모 0 을 숫자로 준다', async () => {
    clearDocsHealthCache();
    await call('DELETE', `/api/docs-health/verdicts?turn_id=s1-T3&doc_id=${commitId}`);
    const { body } = await call('GET', '/api/docs-health');
    for (const d of body.data.docs) expect(Object.keys(d.rate).sort()).toEqual(['called', 'denominator', 'judged_miss', 'recall_miss', 'rule_miss']);
    expect(docRow(body, 'tidy').rate).toEqual({ called: 0, rule_miss: 0, recall_miss: 0, judged_miss: 0, denominator: 0 });
    expect(docRow(body, 'commit').rate).toEqual({ called: 1, rule_miss: 1, recall_miss: 0, judged_miss: 0, denominator: 2 });
  });

  it('판정 "맞음" 은 분모에 더해지고, 캐시된 응답에도 바로 반영된다', async () => {
    clearDocsHealthCache();
    await call('GET', '/api/docs-health');
    await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: commitId, verdict: 'yes' });
    const { body } = await call('GET', '/api/docs-health');
    expect(body.meta.cached).toBe(true);
    expect(docRow(body, 'commit').rate).toEqual({ called: 1, rule_miss: 1, recall_miss: 0, judged_miss: 1, denominator: 3 });
  });

  it('"아님"·"모름" 은 분모에 들어가지 않는다', async () => {
    await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: commitId, verdict: 'no' });
    const { body } = await call('GET', '/api/docs-health');
    expect(docRow(body, 'commit').rate.judged_miss).toBe(0);
    expect(docRow(body, 'tidy').rate.judged_miss).toBe(0); // tidy 는 unknown
  });

  it('프로젝트를 고르면 그 프로젝트의 판정만 센다', async () => {
    await call('POST', '/api/docs-health/verdicts', { turn_id: 's1-T3', doc_id: commitId, verdict: 'yes' });
    clearDocsHealthCache();
    expect(docRow((await call('GET', '/api/docs-health?project=hub')).body, 'commit').rate.judged_miss).toBe(1);
    expect(docRow((await call('GET', '/api/docs-health?project=shop')).body, 'commit')?.rate.judged_miss ?? 0).toBe(0);
  });
});
