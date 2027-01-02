/** GET /api/trim 과 POST /api/trim/excluded. 지어낸 폴더와 기록으로, 옮기고 되돌리는 것까지 본다. */
import { afterAll, beforeAll, describe, expect, it, setSystemTime } from 'bun:test';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createProxyRequest, createRequest, createSession, deleteOldData, insertDocLoads, pruneSummaryTables, SpyglassDatabase, splitConversation, storeProxyPayloadChunks } from '@spyglass/storage';
import type { Trim, TrimItem } from '@spyglass/types';
import { apiRouter } from '../api';
import { clearDocsHealthCache, computeDocsHealth, computeTurnHits, setDocsHealthRunner } from '../hit-rate/service';
import { runReadRoute } from '../routes/read-routes';
import { clearTrimMemo, trimRouter } from '../routes/trim';
import { trimDocs, trimFates } from '../trim/docs';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-trim-')));
const DAY = 86_400_000;
const NOW = Date.now();
const noon = (daysAgo: number): number => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); return d.setHours(12, 0, 0, 0); };
const dayOf = (at: number): string => new Date(at).toLocaleDateString('en-CA');
const SAME = ['물을 주기 전에 흙이 말랐는지 손가락 한 마디 깊이까지 먼저 확인합니다.', '화분을 옮긴 날에는 새 자리와 옮긴 까닭을 기록장에 함께 적습니다.'];
const LISTED = '- old-planner: 심을 자리와 날을 정할 때 사용합니다. Use when planning beds for the next season.\n- water-plan: 물 주는 날을 정할 때 사용합니다.';

let seq = 0;
const configDir = process.env.CLAUDE_CONFIG_DIR;
const EMPTY = join(TMP, 'empty.db');
beforeAll(() => {
  process.env.CLAUDE_CONFIG_DIR = join(TMP, 'none'); // 시험을 돌리는 사람의 도는 대화를 읽지 않는다
  const store = new SpyglassDatabase({ dbPath: EMPTY, autoInit: true }); // 표는 한 번만 만들고 베껴 쓴다
  store.instance.run('PRAGMA wal_checkpoint(TRUNCATE)');
  store.close();
}, 30_000); // 표를 모두 만드는 데 붐빌 때는 5초를 넘는다
afterAll(() => {
  if (configDir === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = configDir;
  setDocsHealthRunner(null);
  rmSync(TMP, { recursive: true, force: true });
});

function world(name: string, { since = 120, talkDays = 12 } = {}) {
  const root = join(TMP, name, 'garden');
  copyFileSync(EMPTY, join(TMP, `${name}.db`));
  const store = new SpyglassDatabase({ dbPath: join(TMP, `${name}.db`), autoInit: true });
  const db = store.instance;
  const file = (path: string, text: string): string => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    return full;
  };
  const skill = (id: string, text = `# ${id}\n글`): string => {
    const path = file(`.claude/skills/${id}/SKILL.md`, text);
    db.query(`INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at, frontmatter_json) VALUES ('skill', ?, 'projectSettings', ?, ?, '설명', ?, '{}')`).run(id, root, path, noon(since));
    return path;
  };
  const talk = (id: string, at: number, project = 'garden'): void => void createSession(db, { id, project_name: project, started_at: at });
  const ask = (talkId: string, turn: string, at: number): void =>
    void createRequest(db, { id: `r${++seq}`, session_id: talkId, turn_id: `${talkId}-${turn}`, timestamp: at, type: 'prompt', prompt_origin: 'human', preview: '꽃을 심을 자리를 골라 줘' } as never);
  const tool = (talkId: string, turn: string, at: number, tool_name: string, tool_detail: string, event_type = 'tool'): void =>
    void createRequest(db, { id: `r${++seq}`, session_id: talkId, turn_id: `${talkId}-${turn}`, timestamp: at, type: 'tool_call', tool_name, tool_detail, event_type } as never);
  const load = (talkId: string, at: number, path: string): void => insertDocLoads(db, [{
    source: 'instructions', ref_id: `l${++seq}`, session_id: talkId, agent_id: null, cwd: root, loaded_at: at, file_path: path, content_hash: null, bytes: null, status: 'ok', part: 'full',
  }]);
  const call = (talkId: string, at: number, tokens: number, tools: string[] = ['Read', 'Edit'], listed = LISTED): void => {
    const body = JSON.stringify({ system: '안내', tools: tools.map((t) => ({ name: t, description: '설명', input_schema: {} })), messages: [{ role: 'user', content: [{ type: 'text', text: `<system-reminder>\nThe following skills are available for use:\n\n${listed}\n</system-reminder>` }, { type: 'text', text: '꽃을 심을 자리를 골라 줘' }] }] });
    const id = `c${++seq}`;
    createProxyRequest(db, { id, timestamp: at, method: 'POST', path: '/v1/messages', session_id: talkId, tools_count: tools.length, tool_names: JSON.stringify(tools), messages_count: 1, tokens_input: tokens, system_preview: '안내', payload_manifest_algo: 'chunks/v2' });
    storeProxyPayloadChunks(db, id, splitConversation(body)!.chunks, at);
  };
  // 첫 기록의 날과, 이 프로젝트에서 대화한 날
  db.query(`INSERT INTO usage_by_session_hour (hour, session_id, model, estimated, calls, errors, streams, tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, response_ms_sum, response_ms_count, first_token_ms_sum, first_token_ms_count, cost_usd)
    VALUES (?, 'long-ago', 'm', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)`).run(noon(since));
  for (let d = 1; d <= talkDays; d++) { talk(`t${d}`, noon(d)); ask(`t${d}`, 'a', noon(d) + 1_000); call(`t${d}`, noon(d) + 2_000, 18_000 + d); }
  const counted = { docs: 0 };
  const get = async (): Promise<Trim> => {
    clearDocsHealthCache();
    clearTrimMemo();
    setDocsHealthRunner({
      compute: async (range, t) => computeDocsHealth(db, range, t), computeTurnHits: async (range, t) => computeTurnHits(db, range, t),
      trimDocs: async (input, t) => { counted.docs++; return trimDocs(db, input, t); }, trimFates: async (input, t) => trimFates(db, input, t),
    });
    return read();
  };
  /** 화면을 열어 둔 채 다시 읽는 것. 셈해 둔 것은 그대로다. */
  const read = async (): Promise<Trim> => {
    for (let i = 0; i < 20; i++) {
      const res = await apiRouter(new Request('http://x/api/trim'), db);
      const { data, error } = (await res.json()) as { data: Trim; error?: string };
      if (error) throw new Error(error);
      if (!data.waiting) return data;
      await new Promise((done) => setTimeout(done, 5));
    }
    throw new Error('아직 세는 중');
  };
  const post = async (body: unknown): Promise<number> => (await apiRouter(new Request('http://x/api/trim/excluded', { method: 'POST', body: JSON.stringify(body) }), db)).status;
  return { db, root, file, skill, talk, ask, tool, load, call, get, read, counted, post, close: () => store.close() };
}
const item = (t: Trim, kind: TrimItem['kind']): TrimItem | undefined => t.items.find((i) => i.kind === kind);
const branch = (t: Trim, kind: string) => t.branches.find((b) => b.kind === kind)!.docs;

describe('후보', () => {
  it('사용되지 않은 스킬의 까닭과 크기, 겹친 문장의 두 자리를 준다', async () => {
    const w = world('found');
    const place = w.skill('old-planner');
    w.skill('water-plan');
    w.tool('t2', 'a', noon(2) + 3_000, 'Skill', 'water-plan');
    const a = w.file('CLAUDE.md', `# 규칙\n- ${SAME[0]}\n- ${SAME[1]}\n`);
    const b = w.file('.claude/rules/watering.md', `1. ${SAME[1]}\n2. ${SAME[0]}\n`);
    for (const path of [a, b]) w.load('t1', noon(1), path);
    const t = await w.get();
    expect(item(t, 'unused-doc')).toMatchObject({ key: 'unused-doc:skill:old-planner', place, doc: { kind: 'skill' }, why: { talk_days: 12, last_used: null, old_name: null }, saves: { per: 'start' } });
    const rule = item(t, 'repeated-rule')!;
    expect(rule).toMatchObject({ doc: null, why: { count: 2 } });
    expect(rule.kind === 'repeated-rule' && [...rule.why.places].sort()).toEqual([a, b].sort());
    expect(t.items.map((i) => i.name)).not.toContain('water-plan');
    expect(t.unused).toBe(t.items.filter((i) => i.kind === 'unused-doc').length + t.excluded.length + t.left_out!.total);
    expect(t.start).toMatchObject({ tokens: 18_004, before_tokens: null });
    expect(branch(t, 'skill').map((d) => [d.name, d.days_30, d.item])).toEqual([['old-planner', 0, 'unused-doc:skill:old-planner'], ['water-plan', 1, null]]);
    w.close();
  });

  it('어디서나 쓰는 스킬의 크기는 프로젝트마다 실린 줄의 가운데 값이다', async () => {
    const w = world('sizes');
    w.skill('old-planner');
    const size = async () => { const saves = item(await w.get(), 'unused-doc')!.saves; return saves && 'tokens' in saves ? saves.tokens : null; };
    const whole = await size();
    w.db.query("UPDATE meta_documents SET source = 'userSettings'").run();
    // 스킬이 많은 프로젝트에서는 이름만 실린다. 가장 새 대화가 거기여도 그 값이 되지 않는다.
    w.talk('pond', noon(0) - 2 * DAY, 'pond');
    w.call('pond', noon(0) - 2 * DAY + 1_000, 18_000, undefined, '- old-planner\n- water-plan');
    w.talk('roof', noon(0) - DAY + 60_000, 'roof');
    w.call('roof', noon(0) - DAY + 61_000, 18_000, undefined, '- old-planner\n- water-plan');
    expect(whole).toBeGreaterThan(20);
    expect(await size()).toBeLessThan(10);
    for (const [project, isWhole] of [['yard', false], ['shed', true]] as const) { // 가운데가 둘이면 작은 쪽이다
      w.talk(project, noon(3), project);
      w.call(project, noon(3) + 1_000, 18_000);
      const tokens = await size();
      if (isWhole) expect(tokens).toBe(whole); else expect(tokens).toBeLessThan(10);
    }
    w.close();
  });

  it('링크로 이어진 같은 문서는 겹친 것이 아니다', async () => {
    const w = world('linked');
    const own = w.file('CLAUDE.md', `- ${SAME[0]}\n`);
    const link = join(dirname(own), 'AGENTS.md');
    symlinkSync(own, link);
    for (const path of [own, link]) w.load('t1', noon(1), path);
    expect(item(await w.get(), 'repeated-rule')).toBeUndefined();
    w.close();
  });

  it('읽은 적이 있는 규칙을 다음 셈에서 열지 못해도 셈이 끝나고 겹친 문장은 그대로다', async () => {
    const w = world('refused');
    const paths = ['CLAUDE.md', '.claude/rules/watering.md'].map((p, i) => w.file(p, `- ${SAME[0]}\n- ${i}번째 규칙의 글\n`));
    for (const path of paths) w.load('t1', noon(1), path);
    const before = item(await w.get(), 'repeated-rule');
    expect(before).toBeDefined();
    try {
      for (const path of paths) chmodSync(path, 0);
      expect(item(await w.get(), 'repeated-rule')).toEqual(before!);
    } finally {
      for (const path of paths) chmodSync(path, 0o644);
      w.close();
    }
  });

  it('읽지 못한 규칙이 하나 있으면 나머지로 겹친 문장을 세고, 빠진 것이 있다고 알린다', async () => {
    const w = world('one-closed');
    w.skill('old-planner');
    const [a, b, closed] = ['CLAUDE.md', '.claude/rules/watering.md', '.claude/rules/closed.md'].map((p, i) => w.file(p, `- ${SAME[0]}\n- ${i}번째 규칙의 글\n`));
    for (const path of [a, b, closed]) w.load('t1', noon(1), path);
    chmodSync(closed, 0);
    try {
      const t = await w.get();
      expect(t).toMatchObject({ waiting: false, gap: 'unread', unused: null, left_out: null });
      expect(item(t, 'unused-doc')).toBeUndefined(); // 못 읽은 글에 이름이 있을 수 있다
      const rules = t.items.flatMap((i) => (i.kind === 'repeated-rule' ? [[...i.why.places].sort()] : []));
      expect(rules).toEqual([[a, b].sort()]);
    } finally {
      chmodSync(closed, 0o644);
    }
    const t = await w.get();
    expect(t.gap).toBeNull();
    expect(item(t, 'unused-doc')?.name).toBe('old-planner');
    expect(t.items.filter((i) => i.kind === 'repeated-rule')).toHaveLength(3);
    w.close();
  });

  it('함께 실린 적이 없는 두 문서의 같은 문장은 겹친 것이 아니다', async () => {
    const w = world('apart');
    w.load('t1', noon(1), w.file('CLAUDE.md', `- ${SAME[0]}\n`));
    w.load('t2', noon(2), w.file('.claude/rules/watering.md', `- ${SAME[0]}\n- 다른 글\n`));
    expect(item(await w.get(), 'repeated-rule')).toBeUndefined();
    w.close();
  });

  it('기록이 30일이 안 되면 사용되지 않은 것은 가리지 않고 그날을 주며, 겹친 문장은 나온다', async () => {
    const w = world('young', { since: 12, talkDays: 11 });
    w.skill('old-planner');
    for (const path of [w.file('CLAUDE.md', `- ${SAME[0]}\n`), w.file('.claude/rules/watering.md', `- ${SAME[0]}\n- 다른 글\n`)]) w.load('t1', noon(1), path);
    const t = await w.get();
    expect(t).toMatchObject({ since: dayOf(noon(12)), unused_from: dayOf(noon(-18)), unused: null, left_out: null });
    expect(t.items.map((i) => i.kind)).toEqual(['repeated-rule']);
    w.close();
  });

  it('제외하면 목록에서 빠지고 정리한 뒤에도 그대로이며, 되돌리면 다시 나온다', async () => {
    const w = world('excluded');
    w.skill('old-planner');
    const key = 'unused-doc:skill:old-planner';
    const whole = (await w.get()).unused;
    expect(await w.post({ key, on: true })).toBe(200);
    deleteOldData(w.db, NOW + DAY - 30 * DAY);
    const t = await w.get();
    expect([item(t, 'unused-doc'), t.excluded.map((i) => [i.key, i.excluded]), t.unused]).toEqual([undefined, [[key, true]], whole]);
    await w.post({ key, on: false });
    expect(item(await w.get(), 'unused-doc')?.key).toBe(key);
    for (const bad of [{ key: '', on: true }, { key: 'repeat:x', on: true }, { key, on: 1 }, null]) expect(await w.post(bad)).toBe(400);
    w.close();
  });
});

describe('다듬은 것', () => {
  const moveAway = (w: ReturnType<typeof world>): { from: string; to: string; back: () => void } => {
    const [from, to] = ['skills', 'archive/skills'].map((dir) => join(w.root, '.claude', dir, 'old-planner')) as [string, string];
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
    return { from: join(from, 'SKILL.md'), to: join(to, 'SKILL.md'), back: () => renameSync(to, from) };
  };

  it('보관 폴더로 옮기면 목록을 맞추기 전에도 알아채고, 되돌리면 전의 모습이다', async () => {
    const w = world('moved');
    w.skill('old-planner');
    const before = await w.get();
    const { from, to, back } = moveAway(w);
    const t = await w.get();
    expect(item(t, 'unused-doc')).toBeUndefined();
    expect(t.done).toMatchObject([{ key: 'unused-doc:skill:old-planner', on: dayOf(NOW), how: 'moved', from, to, state: 'watching', quiet_days: 0, after: 0 }]);
    expect(t.saved).toBe(t.done[0]!.before);
    expect(t.start.before_tokens).toBe(before.start.tokens);
    expect(branch(t, 'skill')).toMatchObject([{ name: 'old-planner', done: 'unused-doc:skill:old-planner', item: null }]);
    expect(readFileSync(to, 'utf8')).toContain('old-planner'); // 앱은 파일을 건드리지 않는다
    back();
    const again = await w.get();
    expect([again.done, again.items, again.branches]).toEqual([before.done, before.items, before.branches]);
    w.close();
  });

  it('이름만 바꾼 것과 폴더가 통째로 없는 것은 다듬은 것이 아니다', async () => {
    const w = world('renamed');
    w.skill('old-planner');
    await w.get();
    renameSync(join(w.root, '.claude/skills/old-planner'), join(w.root, '.claude/skills/bed-planner'));
    expect((await w.get()).done).toEqual([]);
    w.close();

    const gone = world('unplugged');
    gone.skill('old-planner');
    await gone.get();
    renameSync(gone.root, `${gone.root}-away`);
    expect((await gone.get()).done).toEqual([]);
    gone.close();
  });

  it('같은 이름의 사본이 전에 지워졌거나 보관 폴더에 이미 있어도 옮긴 날은 오늘이다', async () => {
    const w = world('old-copies');
    w.skill('old-planner');
    w.db.query(`INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at, frontmatter_json, deleted_at)
      VALUES ('skill', 'old-planner', 'projectSettings', '/gone/garden', '/gone/garden/.claude/skills/old-planner/SKILL.md', '설명', ?, '{}', ?)`).run(noon(110), noon(60));
    await w.get();
    mkdirSync(join(w.root, 'elsewhere'));
    renameSync(join(w.root, '.claude/skills/old-planner'), join(w.root, 'elsewhere/old-planner'));
    expect((await w.get()).done).toMatchObject([{ on: dayOf(NOW), to: null, state: 'watching', quiet_days: 0 }]);
    w.close();
  });

  it('옮긴 뒤에 시작한 요청에서 부르거나 열려고 한 것만 다시 찾은 것이다', async () => {
    const w = world('wanted');
    w.skill('old-planner');
    await w.get();
    const { from } = moveAway(w);
    await w.get();
    const at = (w.db.query('SELECT gone_at FROM trim_seen').get() as { gone_at: number }).gone_at;
    // 옮긴 날을 사흘 앞으로 당겨 그 뒤의 기록을 지어낸다.
    const gone = at - 3 * DAY;
    w.db.query('UPDATE trim_seen SET gone_at = ?').run(gone);
    w.talk('same', gone - 60_000);
    w.ask('same', 'move', gone - 50_000);
    w.tool('same', 'move', gone + 5_000, 'Read', from); // 옮긴 그 요청
    expect((await w.get()).done[0]).toMatchObject({ state: 'watching', quiet_days: 3, wanted_again: null });
    for (const [i, [tool, what, type]] of ([['Skill', 'old-planner', 'pre_tool'], ['Read', from, 'tool'], ['Grep', 'old-planner', 'tool']] as const).entries()) {
      w.talk(`later${i}`, gone + DAY);
      w.ask(`later${i}`, 'a', gone + DAY + 1_000);
      w.tool(`later${i}`, 'a', gone + DAY + 2_000, tool, what, type);
    }
    expect((await w.get()).done[0]).toMatchObject({ state: 'wanted', wanted_again: { on: dayOf(gone + DAY), talks: 2 } });
    w.close();
  });

  it('겹친 문장은 한쪽에만 남았을 때만 다듬은 것이고, 둘 다 지우면 아니다', async () => {
    const both = `- ${SAME[0]}\n- ${SAME[1]}\n`;
    const make = (name: string) => {
      const w = world(name);
      const paths = [w.file('CLAUDE.md', both), w.file('.claude/rules/watering.md', `${both}\n- 다른 글`)] as const;
      for (const path of paths) w.load('t1', noon(1), path);
      return { w, paths };
    };
    const one = make('cut');
    await one.w.get();
    writeFileSync(one.paths[1], '- 다른 글\n');
    const t = await one.w.get();
    expect(t.done).toMatchObject([{ kind: 'repeated-rule', how: 'sentences_cut', from: one.paths[1], to: null, state: null, quiet_days: null }]);
    one.w.close();

    const two = make('cut-both');
    await two.w.get();
    for (const path of two.paths) writeFileSync(path, '- 다른 글\n');
    expect((await two.w.get()).done).toEqual([]);
    two.w.close();
  });

  it('겹친 문장을 새 파일로 떼어 내면 줄인 것이 아니고, 셋에 있던 것을 하나에서 지우면 줄인 것이다', async () => {
    const both = `- ${SAME[0]}\n- ${SAME[1]}\n`;
    const w = world('split-out');
    const [a, b] = [w.file('CLAUDE.md', both), w.file('.claude/rules/watering.md', `${both}\n- 다른 글`)];
    for (const path of [a, b]) w.load('t1', noon(1), path);
    await w.get();
    writeFileSync(b, '- 다른 글\n');
    w.file('.claude/rules/shared.md', both);
    const split = await w.get();
    expect([split.done, split.saved]).toEqual([[], null]);
    w.close();

    const three = world('three');
    const paths = ['CLAUDE.md', '.claude/rules/watering.md', '.claude/rules/soil.md'].map((path, i) => three.file(path, `${both}\n- ${i}번째 글`));
    for (const path of paths) three.load('t1', noon(1), path);
    expect((await three.get()).items.filter((i) => i.kind === 'repeated-rule')).toHaveLength(3);
    writeFileSync(paths[1]!, '- 다른 글\n');
    const t = await three.get();
    expect(t.done.map((d) => d.from)).toEqual([paths[1]!, paths[1]!]);
    expect(t.saved).toBe(t.done[0]!.before); // 한 번 지운 문장은 한 번만 센다
    expect(t.items.filter((i) => i.kind === 'repeated-rule')).toHaveLength(1);
    three.close();
  });

  it('저장소 옆에 작업 복사본이 있어도 원본이 후보이고, 거기에 줄이기 전의 글이 남아 있어도 줄인 것이다', async () => {
    const both = `- ${SAME[0]}\n- ${SAME[1]}\n`;
    const w = world('beside');
    const [a, b] = [w.file('CLAUDE.md', both), w.file('.claude/rules/watering.md', `${both}\n- 다른 글`)];
    for (const path of [a, b]) w.load('t1', noon(1), path);
    w.load('t2', noon(2), w.file('../garden.worktrees/look/.claude/rules/watering.md', `${both}\n- 다른 글`));
    expect(item(await w.get(), 'repeated-rule')?.why).toMatchObject({ places: [b, a] });
    w.db.query('UPDATE trim_seen SET seen_day = ?').run(dayOf(NOW + DAY)); // 복사본을 만든 다음 날까지 후보였다
    writeFileSync(b, '- 다른 글\n');
    for (let i = 0; i < 2; i++) expect((await w.get()).done).toMatchObject([{ kind: 'repeated-rule', from: b }]);
    w.close();
  });

  it('규칙 파일의 이름만 바꾸면 문장을 줄인 것이 아니고, 파일을 지우면 줄인 것이다', async () => {
    const w = world('rule-renamed');
    const both = `- ${SAME[0]}\n- ${SAME[1]}\n`;
    const [a, b, c] = [w.file('CLAUDE.md', both), w.file('.claude/rules/watering.md', `${both}\n- 다른 글`), join(w.root, '.claude/rules/water.md')];
    for (const path of [a, b]) w.load('t1', noon(1), path);
    await w.get();
    renameSync(b, c);
    expect((await w.get()).done).toEqual([]);
    w.load('t1', noon(1) + 5_000, c);
    const t = await w.get();
    expect([t.done, t.items.filter((i) => i.kind === 'repeated-rule').length]).toEqual([[], 1]);
    rmSync(c);
    expect((await w.get()).done).toMatchObject([{ kind: 'repeated-rule', from: c, on: dayOf(NOW) }]);
    w.close();
  });
});

describe('열어 둔 화면', () => {
  it('1분 동안 5초마다 읽고 제외하고 옮겨도 무거운 셈은 한 번이고, 옮긴 것과 되돌린 것은 다음에 읽을 때 안다', async () => {
    const w = world('kept-open');
    w.skill('old-planner');
    const other = w.skill('bed-planner');
    const [from, to] = ['skills', 'archive/skills'].map((dir) => join(w.root, '.claude', dir, 'old-planner')) as [string, string];
    const start = Date.now();
    const at = async (sec: number): Promise<Trim> => {
      setSystemTime(new Date(start + sec * 1_000));
      await w.read(); // 지난 값을 받으면서 가벼운 셈을 맡긴다
      await new Promise((done) => setTimeout(done, 20));
      return w.read();
    };
    const names = (t: Trim) => t.items.filter((i) => i.kind === 'unused-doc').map((i) => i.name).sort();
    try {
      expect(names(await w.get())).toEqual(['bed-planner', 'old-planner']);
      for (let sec = 5; sec <= 60; sec += 5) {
        if (sec === 15) expect(await w.post({ key: 'unused-doc:skill:bed-planner', on: true })).toBe(200);
        if (sec === 25) expect(await w.post({ key: 'unused-doc:skill:bed-planner', on: false })).toBe(200);
        if (sec === 30) { mkdirSync(dirname(to), { recursive: true }); renameSync(from, to); }
        if (sec === 45) renameSync(to, from);
        if (sec === 55) renameSync(dirname(other), join(w.root, '.claude/skills/new-planner'));
        const t = await at(sec);
        expect([sec, names(t), t.done.map((d) => d.name), t.excluded.length]).toEqual([
          sec, [...(sec >= 15 && sec < 25 || sec >= 55 ? [] : ['bed-planner']), ...(sec >= 30 && sec < 45 ? [] : ['old-planner'])], sec >= 30 && sec < 45 ? ['old-planner'] : [], sec >= 15 && sec < 25 ? 1 : 0,
        ]);
        expect(branch(t, 'skill').some((d) => d.item === null && d.done === null && d.name === 'old-planner')).toBe(false);
      }
      expect(w.counted.docs).toBe(1);
      await at(400); // 「문서」의 셈이 새로 나온다
      await at(401);
      expect(w.counted.docs).toBe(2);
    } finally {
      setSystemTime();
      w.close();
    }
  });

  it('다시 세다 실패하면 지난 값을 보이고, 읽을 때마다 다시 맡기지 않는다', async () => {
    const w = world('failing');
    w.skill('old-planner');
    const start = Date.now();
    try {
      await w.get();
      let tried = 0;
      setDocsHealthRunner({
        compute: async (range, t) => computeDocsHealth(w.db, range, t), computeTurnHits: async (range, t) => computeTurnHits(w.db, range, t),
        trimDocs: async () => { tried++; throw new Error('읽지 못함'); }, trimFates: async (input, t) => trimFates(w.db, input, t),
      });
      for (let sec = 400; sec < 430; sec++) {
        setSystemTime(new Date(start + sec * 1_000));
        expect(item(await w.read(), 'unused-doc')?.name).toBe('old-planner');
        await new Promise((done) => setTimeout(done, 1));
      }
      expect(tried).toBe(3); // 5초, 10초, 20초를 쉰다
    } finally {
      setSystemTime();
      w.close();
    }
  });

  it('한 번만 물어도 문서 건강에 이어 끝까지 센다', async () => {
    const w = world('asked-once');
    w.skill('old-planner');
    const ran: string[] = [];
    clearDocsHealthCache();
    clearTrimMemo();
    setDocsHealthRunner({
      compute: async (range, t) => { ran.push('문서 건강'); return computeDocsHealth(w.db, range, t); }, computeTurnHits: async (range, t) => computeTurnHits(w.db, range, t),
      trimDocs: async (input, t) => { ran.push('다듬기'); return trimDocs(w.db, input, t); }, trimFates: async (input, t) => { ran.push('지금 있나'); return trimFates(w.db, input, t); },
    });
    try {
      await apiRouter(new Request('http://x/api/trim'), w.db);
      for (let i = 0; i < 200 && ran.length < 3; i++) await new Promise((done) => setTimeout(done, 5));
      expect(ran).toEqual(['문서 건강', '다듬기', '지금 있나']);
      expect(item(await w.read(), 'unused-doc')?.name).toBe('old-planner');
      expect(ran).toHaveLength(3);
    } finally {
      w.close();
    }
  });

  it('처음 세는 동안에는 1초마다 묻게 하고 기록은 한 번만 세며, 다 세면 기록도 새로 센다', async () => {
    const w = world('counting');
    w.skill('old-planner');
    const start = Date.now();
    let finish = (): void => {};
    const held = new Promise<void>((done) => { finish = done; });
    clearDocsHealthCache();
    clearTrimMemo();
    setDocsHealthRunner({
      compute: async (range, t) => { await held; return computeDocsHealth(w.db, range, t); }, computeTurnHits: async (range, t) => computeTurnHits(w.db, range, t),
      trimDocs: async (input, t) => trimDocs(w.db, input, t), trimFates: async (input, t) => trimFates(w.db, input, t),
    });
    let records = 0;
    const ask = async (sec: number) => {
      setSystemTime(new Date(start + sec * 1_000));
      const res = await trimRouter(new Request('http://x/api/trim'), w.db, async (url) => { if (url.pathname === '/api/trim/records') records++; return runReadRoute(new Request(url), w.db); });
      return (await res!.json()) as { data: Trim; status?: string; retry_after_ms?: number; computed_at?: number };
    };
    try {
      for (const sec of [0, 1, 2]) expect(await ask(sec)).toMatchObject({ status: 'stale', retry_after_ms: 1_000, computed_at: start + sec * 1_000, data: { waiting: true } });
      expect(records).toBe(1);
      await ask(40); // 오래 걸리면 기록은 다시 센다
      expect(records).toBe(2);
      finish();
      let last = await ask(41);
      for (let i = 0; i < 200 && last.data.waiting; i++) { await new Promise((done) => setTimeout(done, 5)); last = await ask(41); }
      expect(last.data.waiting).toBe(false);
      expect(last.computed_at).toBeUndefined();
      expect(records).toBe(3);
    } finally {
      setSystemTime();
      w.close();
    }
  });

  it('처음부터 세지 못하면 사이를 두고 두 번 더 센 뒤 못 셌다고 알리고, 다시 읽으면 또 센다', async () => {
    const w = world('never-counted');
    w.skill('old-planner');
    w.db.query('INSERT INTO talk_tools (session_id, at, tools) VALUES (?, ?, ?)').run('t1', noon(1), JSON.stringify([['mcp__tide__table', 1_000, 0, noon(100), 200]]));
    let tried = 0;
    let broken = true;
    clearDocsHealthCache();
    clearTrimMemo();
    setDocsHealthRunner({
      compute: async (range, t) => computeDocsHealth(w.db, range, t), computeTurnHits: async (range, t) => computeTurnHits(w.db, range, t),
      trimDocs: async (input, t) => { tried++; if (broken) throw new Error('읽지 못함'); return trimDocs(w.db, input, t); }, trimFates: async (input, t) => trimFates(w.db, input, t),
    });
    /** 셈 하나가 끝나 답이 달라질 때까지 읽는다. */
    const next = async () => {
      for (let i = 0; i < 50; i++) {
        const before = tried;
        const res = await apiRouter(new Request('http://x/api/trim'), w.db);
        expect(res.status).toBe(200);
        const { data, status, retry_after_ms } = (await res.json()) as { data: Trim; status?: string; retry_after_ms?: number };
        const counting = data.waiting && (retry_after_ms ?? 0) < 5_000;
        if (!counting) return { waiting: data.waiting, gap: data.gap, status, retry_after_ms, tried: before, tools: branch(data, 'tool').length };
        await new Promise((done) => setTimeout(done, 5));
      }
      throw new Error('아직 세는 중');
    };
    try {
      const first = await next();
      expect(first).toMatchObject({ waiting: true, gap: null, status: 'stale', retry_after_ms: 5_000, tried: 1 });
      expect(first.tools).toBeGreaterThan(0); // 문서가 아닌 것은 보인다
      expect(await next()).toMatchObject({ waiting: true, retry_after_ms: 10_000, tried: 2 });
      const last = await next();
      expect(last).toMatchObject({ waiting: false, gap: 'failed', tried: 3 });
      expect(last.status).toBeUndefined(); // 화면이 스스로 다시 읽지 않는다
      broken = false;
      expect(await next()).toMatchObject({ waiting: false, gap: null, tried: 4 });
    } finally {
      w.close();
    }
  });
});

describe('서버', () => {
  const TOOLS = ['Read', 'mcp__tide__table'];
  const loaded = (w: ReturnType<typeof world>, talkId: string, at: number): void => void w.db.query('INSERT OR REPLACE INTO talk_tools (session_id, at, tools) VALUES (?, ?, ?)')
    .run(talkId, at, JSON.stringify([['Read', 100, 0, noon(100), 20], ['mcp__tide__table', 1_000, 0, noon(100), 200]]));

  it('실린 대화에서의 크기를 주고, 그 프로젝트의 뒤 대화 둘에 이름조차 없을 때만 끈 것이다', async () => {
    const w = world('server');
    for (const d of [4, 5]) { loaded(w, `t${d}`, noon(d) + 5_000); w.db.query('UPDATE proxy_requests SET tool_names = ? WHERE session_id = ?').run(JSON.stringify(TOOLS), `t${d}`); }
    w.db.query("INSERT INTO talk_tools (session_id, at, tools) VALUES ('t6', ?, ?)").run(noon(6), JSON.stringify([['Read', 100, 0, noon(100), 20]]));
    w.db.query('UPDATE proxy_requests SET tool_names = ? WHERE session_id IN (?, ?, ?)').run(JSON.stringify(TOOLS), 't1', 't2', 't3'); // 미뤄 두어 실리지 않았지만 연결은 그대로다
    const t = await w.get();
    expect(item(t, 'unused-tool')).toMatchObject({ key: 'unused-tool:tide', name: 'tide', why: { talks: 2, last_used: null }, saves: { per: 'request', tokens: 252 } });
    expect(t.done).toEqual([]);
    w.db.query("UPDATE proxy_requests SET tool_names = '[\"Read\"]' WHERE session_id IN ('t1', 't2', 't3')").run();
    const off = await w.get();
    expect(off.done).toMatchObject([{ key: 'unused-tool:tide', how: 'unloaded', from: null, to: null, on: dayOf(noon(3)), quiet_days: 3, state: 'watching' }]);
    expect(item(off, 'unused-tool')).toBeUndefined();
    w.close();
  });
});

it('남긴 줄은 요약의 보존 기간이 지나면 지운다', () => {
  const w = world('kept');
  const put = w.db.query("INSERT INTO trim_seen (key, kind, name, seen_day, gone_at) VALUES (?, 'unused-doc', 'x', ?, ?)");
  put.run('old', dayOf(noon(400)), null);
  put.run('old-but-trimmed-later', dayOf(noon(400)), noon(300));
  put.run('new', dayOf(noon(3)), null);
  pruneSummaryTables(w.db, NOW, 365);
  expect(w.db.query('SELECT key FROM trim_seen ORDER BY key').values().flat()).toEqual(['new', 'old-but-trimmed-later']);
  expect(existsSync(w.root)).toBe(false);
  w.close();
});
