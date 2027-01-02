/**
 * 같은 요청에서 함께 사용된 문서(GET /api/docs-health/pairs): 적힌 수와 나오는 요청이 같고, 그 요청마다 두 문서가 적힌 차례로 사용됐다.
 *
 * 저장된 기록에서 거꾸로 읽어 견준다. 값을 만든 함수의 셈을 시험이 되풀이하지 않는다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createRequest, createSession } from '@spyglass/storage';
import type { DocAround, DocAsks, DocDays, DocLink, DocPairs } from '@spyglass/types';
import { apiRouter } from '../api';
import { aroundOf, buildPairs, type PairUse } from '../docs-health/doc-pairs';
import { clearDocsHealthCache } from '../hit-rate/service';
import { recordForkedSkills } from '../hook/forked-skills';
import { resolveSlashCommand } from '../hook/slash-command';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-pairs-')));
const ROOT = join(TMP, 'hub');
const MIN = 60_000;
const START = Date.now() - 300 * MIN;
let wrapper: SpyglassDatabase;
let db: SpyglassDatabase['instance'];
let seq = 0;

const req = (talk: string, at: number, p: Record<string, unknown>): void => {
  createRequest(db, { id: `r${++seq}`, session_id: talk, timestamp: at, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
};
const say = (talk: string, turn: string, at: number, text = '정리해 줘', prompt_origin = 'human'): void =>
  req(talk, at, { turn_id: turn, type: 'prompt', preview: text, prompt_origin, slash_command: resolveSlashCommand(db, text), payload: JSON.stringify({ prompt: text, cwd: ROOT }) });
const call = (talk: string, turn: string, at: number, name: string, p: Record<string, unknown> = {}): void =>
  req(talk, at, { turn_id: turn, type: 'tool_call', tool_name: 'Skill', event_type: 'tool', tool_detail: name, tool_use_id: `t${++seq}`, ...p });
const batch = (talk: string, at: number, agent_id: string | null = null, ids: string[] = []): void =>
  createEvent(db, { event_id: `e${++seq}`, event_type: 'PostToolBatch', session_id: talk, timestamp: at, agent_id, payload: JSON.stringify({ tool_calls: ids.map((tool_use_id) => ({ tool_name: 'Skill', tool_use_id })) }) } as never);
/** withIds 는 같은 묶음에서 함께 부른 것이다. */
const forked = (talk: string, at: number, name: string, agent_id: string | null = null, withIds: string[] = []): void => {
  const tool_use_id = `f${++seq}`;
  recordForkedSkills(db, { session_id: talk, timestamp: at }, { tool_calls: [{ tool_name: 'Skill', tool_use_id, tool_input: { skill: name }, tool_response: `Skill "${name}" completed (forked execution).\n\nResult:\n끝` }] });
  batch(talk, at, agent_id, [tool_use_id, ...withIds]);
};
const read = async <T>(path: string): Promise<T> => ((await (await apiRouter(new Request(`http://x/api/docs-health/${path}`), db)).json()) as { data: T }).data;
const short = ({ from, to, ordered, turns }: DocLink): string => `${from.name}${ordered ? '>' : '~'}${to.name} ${turns}`;
const linksOf = async (...names: string[]): Promise<string[]> =>
  (await read<DocPairs>('pairs')).links.filter((l) => [l.from, l.to].every((d) => names.includes(d.name))).map(short).sort();
interface Evidence { total: number; turns: Array<{ session_id: string; turn_id: string }> }
const requestsOf = (key: string): Promise<Evidence> => read(`flow/evidence?${new URLSearchParams({ key, limit: '100' })}`);

beforeAll(() => {
  mkdirSync(join(ROOT, '.git'), { recursive: true });
  writeFileSync(join(ROOT, 'CLAUDE.md'), '- 올릴 때는 `Skill("push")` 로 합니다. `git push` 를 직접 실행하지 않습니다.\n');
  wrapper = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  db = wrapper.instance;
  const ins = db.query("INSERT INTO meta_documents (type, name, source, source_root, file_path, description) VALUES ('skill', ?, 'projectSettings', ?, ?, '글')");
  for (const name of ['commit', 'push', 'table', 'report', 'words', 'graph']) ins.run(name, ROOT, join(ROOT, '.claude/skills', name === 'words' ? 'word-list' : name, 'SKILL.md'));
  for (const id of ['hand', 'parent', 'agent', 'fork', 'slash', 'same', 'auto', 'back']) createSession(db, { id, project_name: 'hub', started_at: START });

  // 손으로 올린 요청과, 글이 실려 있어 그대로 따른 요청에는 push 가 없다.
  say('hand', 'hand-1', START); call('hand', 'hand-1', START + 1, 'commit');
  req('hand', START + 2, { turn_id: 'hand-1', type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: 'git push', payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command: 'git push' } }) });
  say('hand', 'hand-2', START + MIN); call('hand', 'hand-2', START + MIN + 1, 'commit'); call('hand', 'hand-2', START + MIN + 2, 'push');
  say('hand', 'hand-3', START + 2 * MIN); call('hand', 'hand-3', START + 2 * MIN + 1, 'commit');
  req('hand', START + 2 * MIN + 2, { turn_id: 'hand-3', type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: 'git push', payload: JSON.stringify({ cwd: ROOT, tool_name: 'Bash', tool_input: { command: 'git push' } }) });

  // 앞 요청에서 시작한 에이전트가 뒤 요청에서 부른 것.
  say('parent', 'parent-1', START); call('parent', 'parent-1', START + 1, 'writer', { tool_name: 'Agent', tool_use_id: 'up' });
  say('parent', 'parent-2', START + MIN); call('parent', 'parent-2', START + MIN + 1, 'table', { parent_tool_use_id: 'up' });

  // 에이전트 하나는 아직 돈다.
  say('agent', 'agent-1', START); call('agent', 'agent-1', START + 1, 'graph');
  call('agent', 'agent-1', START + 2, 'Plan', { tool_name: 'Agent', event_type: 'pre_tool' });
  call('agent', 'agent-1', START + 3, 'Explore', { tool_name: 'Agent' });
});
afterAll(() => {
  wrapper.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('그 문서를 쓰지 않은 요청은 세지 않는다', () => {
  it('손으로 했거나 글이 실려 있어 따른 요청', async () => {
    clearDocsHealthCache();
    expect(await linksOf('commit', 'push')).toEqual(['commit>push 1']);
    expect((await requestsOf('then:skill:commit>skill:push')).turns.map((r) => r.turn_id)).toEqual(['hand-2']);
    const mixed = await requestsOf('same:skill:commit>skill:push');
    expect(mixed.total).toBe(3); // 옛 그래프의 이음에는 그대로 섞여 있다
  });

  it('부른 쪽이 다른 요청에 있는 것', async () => {
    expect(await linksOf('writer', 'table')).toEqual([]);
  });

  it('도는 중이거나 멈춘 에이전트', async () => {
    expect(await linksOf('graph', 'Plan', 'Explore')).toEqual(['graph>Explore 1']);
  });
});

describe('사용으로 세는 것', () => {
  it('갈라 실행된 스킬. 부른 때를 몰라도 차례가 분명하면 가른다', async () => {
    say('fork', 'fork-1', START);
    call('fork', 'fork-1', START + 10, 'commit'); batch('fork', START + 11);
    call('fork', 'fork-1', START + 20, 'table', { agent_id: 'in' }); batch('fork', START + 21, 'in');
    forked('fork', START + 30, 'report');
    call('fork', 'fork-1', START + 40, 'graph');
    clearDocsHealthCache();
    expect(await linksOf('commit', 'report')).toEqual(['commit>report 1']);
    expect(await linksOf('report', 'table')).toEqual(['report~table 1']);
    expect(await linksOf('report', 'graph')).toEqual(['report>graph 1']);
  });

  it('에이전트가 갈라 부른 스킬은 그사이 끝난 내 대화의 묶음으로 차례를 가르지 않는다', async () => {
    say('back', 'back-1', START);
    call('back', 'back-1', START + 10, 'push', { agent_id: 'bg' }); batch('back', START + 11, 'bg');
    call('back', 'back-1', START + 30, 'table'); batch('back', START + 31);
    forked('back', START + 50, 'report', 'bg'); // 부른 때는 21
    clearDocsHealthCache();
    expect(await linksOf('table', 'report')).toEqual(['report~table 2']); // 하나는 fork-1
    expect(await linksOf('push', 'report')).toEqual(['push>report 1']);
  });

  it('「/폴더이름」이나 폴더 이름으로 부른 것은 그 문서다. 「/이름」은 갈라 실행된 것보다 먼저다', async () => {
    say('slash', 'slash-1', START, '/word-list 고쳐 줘'); forked('slash', START + 5, 'push');
    say('slash', 'slash-2', START + MIN); call('slash', 'slash-2', START + MIN + 1, 'push'); call('slash', 'slash-2', START + MIN + 2, 'word-list');
    clearDocsHealthCache();
    expect(await linksOf('words', 'push')).toEqual(['push>words 1', 'words>push 1']);
  });

  it('사람의 말과 새 지시로 시작하지 않은 것은 세지 않는다', async () => {
    say('auto', 'auto-1', START, '알림', 'auto'); call('auto', 'auto-1', START + 1, 'words'); call('auto', 'auto-1', START + 2, 'report');
    clearDocsHealthCache();
    expect(await linksOf('words', 'report')).toEqual([]);
  });
});

describe('문서 하나의 요청 목록', () => {
  const DAY = 24 * 60 * MIN;
  const dayOf = (at: number): string => new Date(at).toLocaleDateString('en-CA');
  const seen = async (): Promise<{ asks: DocAsks; of: number; days: Record<string, number> }> => {
    clearDocsHealthCache();
    const { id } = db.query("SELECT id FROM meta_documents WHERE name = 'memo'").get() as { id: number };
    const res = await apiRouter(new Request('http://x/api/picture/docs'), db);
    const row = ((await res!.json()) as { data: DocDays }).data.docs.find((d) => d.name === 'memo')!;
    return { asks: await read<DocAsks>(`docs/${id}/asks`), of: (await read<DocAround>('pairs?doc=skill:memo')).turns, days: Object.fromEntries(row.days.map((d) => [d.date, d.calls])) };
  };
  /** 목록의 부를 때마다의 때를 날마다 센 것. */
  const daysOf = ({ called }: DocAsks): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const at of called.flatMap((a) => a.times)) out[dayOf(at)] = (out[dayOf(at)] ?? 0) + 1;
    return out;
  };

  it('도구, 「/이름」, 「/폴더이름」, 갈라 실행으로 부른 것이 모두 있고, 부른 수와 사용된 날과 그림의 수가 같다', async () => {
    createSession(db, { id: 'memo', project_name: 'hub', started_at: START - 3 * DAY });
    db.query("INSERT INTO meta_documents (type, name, source, source_root, file_path, description) VALUES ('skill', 'memo', 'projectSettings', ?, ?, '글')").run(ROOT, join(ROOT, '.claude/skills/memo-pad/SKILL.md'));
    say('memo', 'memo-1', START - 2 * DAY); for (const i of [1, 2, 3]) call('memo', 'memo-1', START - 2 * DAY + i, 'memo');
    say('memo', 'memo-2', START, '/memo 적어 줘');
    say('memo', 'memo-3', START + MIN, '/memo-pad 적어 줘');
    say('memo', 'memo-4', START + 2 * MIN); forked('memo', START + 2 * MIN + 9, 'memo');
    say('memo', 'memo-5', START + 3 * MIN); call('memo', 'memo-5', START + 3 * MIN + 1, 'memo'); call('memo', 'memo-5', START + 3 * MIN + DAY / 1e4, 'memo');
    const { asks, of, days } = await seen();
    expect(asks.called.map((a) => [a.turnId, a.times.length])).toEqual([['memo-5', 2], ['memo-4', 1], ['memo-3', 1], ['memo-2', 1], ['memo-1', 3]]);
    expect(asks.called.map((a) => a.at)).toEqual(asks.called.map((a) => a.times[0]!));
    expect(asks.called[1]!.times).toEqual([START + 2 * MIN + 9]); // 갈라 실행된 것은 날짜 칸처럼 끝난 때다
    expect(of).toBe(asks.called.length);
    expect(daysOf(asks)).toEqual(days);
  });

  it('어느 요청에서 불렀는지 모르거나 저절로 시작한 것은 넣지 않고, 요청 표에 줄을 더하지 않는다', async () => {
    const before = await seen();
    createSession(db, { id: 'lost', project_name: 'hub', started_at: START });
    forked('lost', START + 9, 'memo');
    say('auto', 'auto-2', START + MIN, '알림', 'auto'); call('auto', 'auto-2', START + MIN + 1, 'memo');
    const rows = (): unknown => db.query('SELECT COUNT(*) AS n FROM requests').get();
    const was = rows();
    const after = await seen();
    expect([after.asks.called, after.of, rows()]).toEqual([before.asks.called, before.of, was]);
  });
});

describe('차례와 수', () => {
  it('같은 때 부른 것은 차례를 모른다. 여러 번 불러도 처음 것으로 가른다', async () => {
    say('same', 'same-1', START); call('same', 'same-1', START + 5, 'table'); call('same', 'same-1', START + 5, 'graph'); call('same', 'same-1', START + 9, 'table');
    say('same', 'same-2', START + MIN); call('same', 'same-2', START + MIN + 1, 'graph'); call('same', 'same-2', START + MIN + 2, 'table'); call('same', 'same-2', START + MIN + 3, 'graph');
    clearDocsHealthCache();
    expect(await linksOf('table', 'graph')).toEqual(['graph>table 1', 'graph~table 1', 'table>graph 1']); // 마지막 것은 fork-1
  });

  describe('한 응답에서 나란히 부른 것은 차례를 모른다', () => {
    /** 부름마다 [문서, 시작한 때]. 한 묶음이다. */
    const together = (talk: string, turn: string, ends: number, calls: Array<[string, number]>, p: Record<string, unknown> = {}): void => {
      const ids = calls.map(([name, at]) => { const id = `b${++seq}`; call(talk, turn, at, name, { tool_use_id: id, ...p }); return id; });
      batch(talk, ends, (p.agent_id as string | undefined) ?? null, ids);
    };
    const talkOf = (id: string): string => { createSession(db, { id, project_name: 'hub', started_at: START }); return id; };
    beforeAll(() => {
      const ins = db.query("INSERT INTO meta_documents (type, name, source, source_root, file_path, description) VALUES ('skill', ?, 'projectSettings', ?, ?, '글')");
      for (const n of ['pa', 'pb', 'pc', 'pd', 'pe', 'pf', 'pg']) ins.run(n, ROOT, join(ROOT, '.claude/skills', n, 'SKILL.md'));
    });

    it('시작한 때가 수십 초 달라도 그렇고, 다른 요청에서 차례로 부른 것은 그대로 앞이나 뒤다', async () => {
      const t = talkOf('par');
      say(t, 'par-1', START); together(t, 'par-1', START + 60_000, [['pa', START + 1], ['pb', START + 40_000]]);
      say(t, 'par-2', START + 2 * MIN); together(t, 'par-2', START + 2 * MIN + 9, [['pa', START + 2 * MIN + 1], ['pb', START + 2 * MIN + 2]]);
      say(t, 'par-3', START + 4 * MIN); together(t, 'par-3', START + 4 * MIN + 5, [['pb', START + 4 * MIN + 1]]); together(t, 'par-3', START + 4 * MIN + 9, [['pa', START + 4 * MIN + 6]]);
      clearDocsHealthCache();
      expect(await linksOf('pa', 'pb')).toEqual(['pa~pb 2', 'pb>pa 1']);
    });

    it('처음 사용된 때로 가른다. 앞에서 이미 썼으면 뒤에 나란히 불러도 차례가 있다', async () => {
      const t = talkOf('first');
      say(t, 'first-1', START); together(t, 'first-1', START + 5, [['pc', START + 1]]); together(t, 'first-1', START + 9, [['pd', START + 6], ['pc', START + 7]]);
      clearDocsHealthCache();
      expect(await linksOf('pc', 'pd')).toEqual(['pc>pd 1']);
    });

    it('에이전트와 그 안에서 부른 스킬은 나란히가 아니다. 등록되지 않은 에이전트도 이름이 나온다', async () => {
      const t = talkOf('inside');
      say(t, 'inside-1', START);
      call(t, 'inside-1', START + 1, 'Explore', { tool_name: 'Agent', tool_use_id: 'outer' });
      together(t, 'inside-1', START + 20, [['pe', START + 10], ['pf', START + 11]], { agent_id: 'sub' });
      batch(t, START + 50, null, ['outer']);
      clearDocsHealthCache();
      expect(await linksOf('Explore', 'pe', 'pf')).toEqual(['Explore>pe 1', 'Explore>pf 1', 'pe~pf 1']);
    });

    it('갈라 실행된 스킬도 함께 부른 것과는 차례가 없다. 함께 부른 것이 묶음보다 늦게 적혔어도 그렇다', async () => {
      const t = talkOf('forks');
      say(t, 'forks-1', START); call(t, 'forks-1', START + 31, 'pa', { tool_use_id: 'beside' }); forked(t, START + 30, 'pg', null, ['beside']);
      clearDocsHealthCache();
      expect(await linksOf('pg', 'pa')).toEqual(['pa~pg 1']);
    });

    it('처음 부른 것이 갈라 실행된 것이면 그때로 가른다. 뒤에 다른 문서와 나란히 불러도 차례가 있다', async () => {
      const t = talkOf('fork-first');
      say(t, 'fork-first-1', START); forked(t, START + 30, 'pe'); together(t, 'fork-first-1', START + 60, [['pb', START + 50], ['pe', START + 51]]);
      clearDocsHealthCache();
      expect(await linksOf('pe', 'pb')).toEqual(['pe>pb 1']);
    });

    it('나란히 부른 에이전트가 도는 사이 그 안의 묶음이 여럿 끝나도 제 묶음을 찾는다', async () => {
      const t = talkOf('long');
      say(t, 'long-1', START); call(t, 'long-1', START + 1, 'Plan', { tool_name: 'Agent', tool_use_id: 'slow' }); call(t, 'long-1', START + 2, 'pf', { tool_use_id: 'quick' });
      for (let i = 1; i <= 5; i++) batch(t, START + 10 * i, 'in-slow', [`안의 부름 ${i}`]);
      batch(t, START + 90, null, ['slow', 'quick']);
      clearDocsHealthCache();
      expect(await linksOf('Plan', 'pf')).toEqual(['Plan~pf 1']);
    });

    it('제 묶음이 남지 않았으면 시각으로 가르고, 제 묶음보다 늦게 적힌 부름도 그 묶음을 찾는다', async () => {
      const t = talkOf('odd');
      say(t, 'odd-1', START); call(t, 'odd-1', START + 1, 'pg'); call(t, 'odd-1', START + 2, 'pa'); batch(t, START + 9, null, ['다른 부름']);
      say(t, 'odd-2', START + MIN); together(t, 'odd-2', START + MIN + 5, [['pg', START + MIN + 1], ['pd', START + MIN + 6]]);
      clearDocsHealthCache();
      expect(await linksOf('pg', 'pa')).toEqual(['pa~pg 1', 'pg>pa 1']); // 앞의 것은 forks-1
      expect(await linksOf('pg', 'pd')).toEqual(['pd~pg 1']);
    });
  });

  it('줄마다 적힌 수와 나온 요청의 수가 같고, 요청마다 두 문서가 적힌 차례로 있다', async () => {
    const { links } = await read<DocPairs>('pairs');
    expect(links.length).toBeGreaterThan(8);
    const folder: Record<string, string> = { words: 'word-list' };
    const at = (r: { session_id: string; turn_id: string }, name: string): number =>
      (db.query(`SELECT MIN(at) AS at FROM (
        SELECT timestamp AS at FROM requests WHERE session_id = ?1 AND turn_id = ?2 AND (tool_detail IN (?3, ?4) OR slash_command = ?3)
        UNION ALL SELECT called_at FROM forked_skill_calls WHERE session_id = ?1 AND turn_id = ?2 AND name = ?3)`).get(r.session_id, r.turn_id, name, folder[name] ?? name) as { at: number | null }).at ?? NaN;
    for (const link of links) {
      const { total, turns } = await requestsOf(link.key);
      expect([link.key, total, turns.length]).toEqual([link.key, link.turns, link.turns]);
      for (const r of turns) {
        const [from, to] = [at(r, link.from.name), at(r, link.to.name)];
        expect(from + to).not.toBeNaN();
        if (link.ordered) expect(from).toBeLessThan(to);
      }
    }
  });

  it('요청 하나는 두 문서마다 한 줄에만 들고, 문서의 요청 수를 넘지 않는다', () => {
    const names = ['가', '나', '다', '라'];
    let roll = 7;
    const rand = (n: number): number => (roll = (roll * 48_271) % 2_147_483_647) % n;
    const groups = Array.from({ length: 300 }, (_, i) => ({
      session_id: 's', turn_id: `t${i}`, at: i, origin: 'human' as const,
      uses: Array.from({ length: rand(6) }, (): PairUse => { const from = rand(5); return { kind: 'skill', name: names[rand(4)]!, from, to: from + (rand(4) === 0 ? rand(4) : 0) }; }),
    }));
    const { docs, links } = buildPairs(groups);
    for (const a of names) {
      expect(docs.find((d) => d.name === a)!.turns).toBe(groups.filter((g) => g.uses.some((u) => u.name === a)).length);
      for (const b of names.filter((n) => n > a)) {
        const both = groups.filter((g) => [a, b].every((n) => g.uses.some((u) => u.name === n))).length;
        expect(links.filter((l) => [l.from.name, l.to.name].sort().join() === [a, b].sort().join()).reduce((n, l) => n + l.turns, 0)).toBe(both);
      }
    }
  });

  it('100개를 넘으면 새것부터 100개만 주고 전체 수를 함께 준다', async () => {
    createSession(db, { id: 'many', project_name: 'hub', started_at: START });
    for (let i = 0; i < 130; i += 1) {
      say('many', `many-${i}`, START + i * MIN); call('many', `many-${i}`, START + i * MIN + 1, 'first'); call('many', `many-${i}`, START + i * MIN + 2, 'second');
    }
    clearDocsHealthCache();
    const { total, turns } = await requestsOf('then:skill:first>skill:second');
    expect([total, turns.length, turns[0]!.turn_id]).toEqual([130, 100, 'many-129']);
  });
});

describe('문서 하나의 앞뒤', () => {
  const of = (...requests: string[][]): ReturnType<typeof aroundOf> => aroundOf(buildPairs(requests.map((names, i) => ({
    session_id: 's', turn_id: `t${i}`, at: i, origin: 'human' as const,
    uses: names.flatMap((name, n) => name.split('=').map((one): PairUse => ({ kind: 'skill', name: one, from: n, to: n }))),
  }))), 'skill:이것');
  const words = (docs: Array<{ name: string; turns: number }>): string[] => docs.map((d) => `${d.name} ${d.turns}`);

  it('먼저와 나중을 가르고, 한 번뿐인 것과 차례를 모르는 것은 따로 낸다. 더하면 함께 쓴 요청의 수다', () => {
    const at = of(['앞', '이것', '뒤'], ['앞', '이것', '뒤'], ['뒤', '이것'], ['이것', '한번'], ['이것=같은때'], ['이것', '같은때'], ['이것'], ['앞', '뒤']);
    expect(at.turns).toBe(7);
    expect([words(at.before.docs), words(at.after.docs)]).toEqual([['앞 2', '뒤 1'], ['뒤 2', '같은때 1']]);
    expect([words(at.once), words(at.unordered), at.before.rest, at.after.rest]).toEqual([['한번 1'], ['같은때 1'], null, null]);
  });

  it('한쪽에 다섯까지 주고, 나머지의 요청은 겹치면 한 번만 센다', () => {
    const many = ['가', '나', '다', '라', '마'];
    const at = of(['이것', ...many, '바', '사'], ['이것', ...many, '바', '사'], ['이것', ...many, '바'], ['이것', ...many], ['이것', '사']);
    expect(words(at.after.docs)).toEqual(many.map((name) => `${name} 4`));
    expect([words(at.after.rest!.docs), at.after.rest!.turns]).toEqual([['바 3', '사 3'], 4]);
  });

  it('함께 쓴 것이 없으면 모두 비어 있다', () => {
    expect(of(['이것'], ['앞', '뒤'])).toEqual({ turns: 1, before: { docs: [], rest: null }, after: { docs: [], rest: null }, once: [], unordered: [] });
  });
});
