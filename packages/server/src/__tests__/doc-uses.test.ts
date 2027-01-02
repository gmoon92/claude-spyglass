/**
 * 문서마다 사용된 날(doc-uses)과 사용되지 않아 다듬을 문서(unused-docs).
 *
 * 부른 것과 실려 있어 따른 것을 합치고, 아직 적히지 않은 오늘은 지금 판정해 채운다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SpyglassDatabase, createEvent, createRequest, createSession, deleteOldData, setMetadata, useWindowStart } from '@spyglass/storage';
import { docUses, type DocUse } from '../docs-health/doc-uses';
import { buildDocsOverview, type DocsOverview } from '../docs-health/overview';
import { SLASH_BACKFILL_DONE_KEY, backfillSlashCommands } from '../hook/slash-command-backfill';
import { snapshotTurnHits } from '../docs-health/turn-snapshot';
import { unusedDocs } from '../docs-health/unused-docs';
import { computeDocsHealth, computeTurnHits, setDocsHealthRunner } from '../hit-rate/service';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'spyglass-doc-uses-')));
const DAY = 86_400_000;
const SEC = 1_000;
const MIN = 60 * SEC;
const NOW = new Date().setHours(15, 0, 0, 0);
/** n일 전 그날의 시각. 기본은 낮 12시. */
const at = (daysAgo: number, h = 12, m = 0): number => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - daysAgo);
  return d.setHours(h, m, 0, 0);
};
const day = (daysAgo: number): string => new Date(at(daysAgo)).toLocaleDateString('en-CA');

let seq = 0;
const world = (name: string) => {
  const root = join(TMP, name, 'hub');
  const db = new SpyglassDatabase({ dbPath: join(TMP, `${name}.db`), autoInit: true });
  const file = (path: string, text: string): string => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, text);
    return full;
  };
  mkdirSync(join(root, '.git'), { recursive: true });
  setMetadata(db.instance, SLASH_BACKFILL_DONE_KEY, String(NOW - 2 * DAY));
  const req = (session: string, ts: number, p: Record<string, unknown>): void => {
    createSession(db.instance, { id: session, project_name: 'hub', started_at: ts });
    createRequest(db.instance, { id: `r${++seq}`, session_id: session, timestamp: ts, tokens_input: 0, tokens_output: 0, tokens_total: 0, duration_ms: 0, ...p } as never);
  };
  return {
    db: db.instance, close: () => db.close(), file,
    doc: (type: string, docName: string, p: { dir?: string; text?: string; seen?: number; gone?: boolean; byHand?: boolean; project?: string } = {}): void => {
      const path = type === 'skill' ? `.claude/skills/${p.dir ?? docName}/SKILL.md` : `.claude/${type}s/${p.dir ?? docName}.md`;
      db.instance.query(`INSERT INTO meta_documents (type, name, source, source_root, file_path, description, first_seen_at, deleted_at, frontmatter_json)
        VALUES (?, ?, 'projectSettings', ?, ?, '설명', ?, ?, ?)`).run(type, docName, p.project ?? root, file(path, p.text ?? '글'), p.seen ?? at(200), p.gone ? at(5) : null,
        p.byHand ? '{"disable-model-invocation":true}' : '{}');
    },
    prompt: (session: string, turn: string, ts: number, text = '정리해 줘', slash?: string): void =>
      req(session, ts, { turn_id: `${session}-${turn}`, type: 'prompt', preview: text, prompt_origin: 'human', payload: JSON.stringify({ prompt: text, cwd: root }), slash_command: slash }),
    call: (session: string, turn: string, ts: number, called: string, tool = 'Skill'): void =>
      req(session, ts, { turn_id: `${session}-${turn}`, type: 'tool_call', tool_name: tool, event_type: 'tool', tool_detail: called }),
    bash: (session: string, turn: string, ts: number, command: string, cwd = root): void =>
      req(session, ts, { turn_id: `${session}-${turn}`, type: 'tool_call', tool_name: 'Bash', event_type: 'tool', tool_detail: command, payload: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }) }),
    compact: (session: string, ts: number): void => {
      for (const [type, source] of [['PreCompact', undefined], ['SessionStart', 'compact'], ['PostCompact', undefined]] as const) {
        createEvent(db.instance, { event_id: `e${++seq}`, event_type: type, session_id: session, timestamp: ts + seq, source, payload: JSON.stringify(source ? { source } : {}) } as never);
      }
    },
  };
};
type World = ReturnType<typeof world>;
const listOf = (w: World): DocsOverview => buildDocsOverview(w.db, { from: useWindowStart(NOW), to: NOW }, NOW);
const usesOf = (w: World): Record<string, DocUse> => Object.fromEntries(docUses(w.db, listOf(w), NOW).docs.map((d) => [d.name, d]));
const judge = async (w: World, now: number): Promise<void> => {
  setDocsHealthRunner({ compute: async (range, t) => computeDocsHealth(w.db, range, t), computeTurnHits: async (range, t) => computeTurnHits(w.db, range, t) });
  await snapshotTurnHits(w.db, { now, retentionCutoff: now - 30 * DAY });
};
const RULE = '- 커밋은 `Skill("commit")` 로 합니다. `git commit` 을 직접 실행하지 않습니다.\n';

afterAll(() => {
  setDocsHealthRunner(null);
  rmSync(TMP, { recursive: true, force: true });
});

describe('문서마다 사용된 날', () => {
  let w: World;
  beforeAll(async () => {
    w = world('days');
    w.file('CLAUDE.md', RULE);
    w.doc('skill', 'commit');
    for (const name of ['today-only', 'by-slash', 'edge', 'd29', 'd30', 'd31', 'never']) w.doc('skill', name);
    w.doc('skill', 'pretty-name', { dir: 'folder-name' });
    w.doc('skill', 'new-name', { dir: 'moved' });
    w.doc('skill', 'old-name', { dir: 'moved-away', gone: true });
    w.doc('skill', 'gone-quiet', { dir: 'gone-quiet', gone: true });
    w.doc('agent', 'reader');
    w.doc('command', 'note');
    w.db.query("INSERT INTO meta_documents (type, name, source, source_root, file_path, first_seen_at) VALUES ('skill', 'copied', 'projectSettings', ?, '/x/SKILL.md', 1)").run(join(TMP, 'days', 'hub', '.worktrees', 'a'));

    w.prompt('s', 'T1', at(9)); w.call('s', 'T1', at(9) + SEC, 'commit');
    w.prompt('s', 'T2', at(8)); w.bash('s', 'T2', at(8) + SEC, 'git commit -m a'); // 실려 있어 따른 것만 있는 날
    w.prompt('s', 'T3', at(7, 23, 59)); w.bash('s', 'T3', at(6, 0, 1), 'git commit -m b'); // 자정을 넘겨 실행했다
    w.prompt('a', 'T1', at(4)); w.call('a', 'T1', at(4) + SEC, 'folder-name'); w.call('a', 'T1', at(4) + MIN, 'pretty-name'); w.call('a', 'T1', at(4) + MIN, 'reader', 'Agent');
    w.prompt('a', 'T2', at(3), '/by-slash', 'by-slash'); w.prompt('a', 'T3', at(3) + MIN, '/note', 'note');
    w.prompt('a', 'T4', at(12)); w.call('a', 'T4', at(12) + SEC, 'old-name');
    w.prompt('a', 'T5', at(2, 23, 59)); w.call('a', 'T5', at(2, 23, 59) + SEC, 'edge'); w.call('a', 'T5', at(1, 0, 1), 'edge');
    for (const n of [29, 30, 31]) { w.prompt(`d${n}`, 'T1', at(n, 9)); w.call(`d${n}`, 'T1', at(n, 9) + SEC, `d${n}`); }
    await judge(w, at(1, 4));
    w.prompt('s', 'T4', at(0)); w.bash('s', 'T4', at(0) + SEC, 'git commit -m c'); // 마지막으로 적은 뒤의 것
    w.prompt('a', 'T6', at(0)); w.call('a', 'T6', at(0) + SEC, 'today-only');
  });
  afterAll(() => w.close());

  it('부른 날과 실려 있어 따른 날을 합친다. 아직 적히지 않은 오늘도 있고, 같은 날은 한 번이다', () => {
    expect(usesOf(w).commit).toEqual({ kind: 'skill', name: 'commit', state: 'used', days: [day(9), day(8), day(7), day(0)], renamed_to: null });
    expect(usesOf(w)['today-only']!.days).toEqual([day(0)]);
  });

  it('자정 앞뒤에 부른 것은 부른 시각의 날이다', () => {
    expect(usesOf(w).edge!.days).toEqual([day(2), day(1)]);
  });

  it('폴더 이름과 「/이름」으로 부른 것도 그 문서의 것이다. 지운 이름으로 부른 것은 지금 없는 것이다', () => {
    const uses = usesOf(w);
    expect(uses['pretty-name']).toMatchObject({ state: 'used', days: [day(4)] });
    expect(uses['by-slash']).toMatchObject({ kind: 'skill', state: 'used', days: [day(3)] });
    expect([uses.note!.kind, uses.reader!.kind]).toEqual(['command', 'agent']);
    expect(uses['old-name']).toMatchObject({ state: 'gone', days: [day(12)] });
    expect(uses['new-name']).toMatchObject({ state: 'unused', days: [] });
    expect(uses).not.toHaveProperty('gone-quiet');
    expect(uses).not.toHaveProperty('copied');
  });

  it('오늘을 넣은 30일의 경계: 29일 전은 사용됨, 30일 전부터는 사용되지 않음이고 그날이 남는다', () => {
    const uses = usesOf(w);
    expect([uses.d29!.state, uses.d30!.state, uses.d31!.state, uses.never!.state]).toEqual(['used', 'unused', 'unused', 'unused']);
    expect(uses.d30!.days).toEqual([day(30)]);
    expect(uses.d31!.days).toEqual([day(31)]);
  });

  it('줄마다 한 곳에만 들고, 목록에 섞여 온 규칙은 뺀다', () => {
    const list = listOf(w);
    const { docs } = docUses(w.db, { ...list, docs: [...list.docs, { ...list.docs[0]!, kind: 'rule', name: 'CLAUDE.md' }] }, NOW);
    expect(docs).toHaveLength(list.docs.length + list.ghost.length);
    expect(new Set(docs.map((d) => `${d.kind} ${d.name}`)).size).toBe(docs.length);
  });

  it('읽기만 한다. 원본이 지워져도 적힌 날은 그대로다', () => {
    const changes = (): number => (w.db.query('SELECT total_changes() AS n').get() as { n: number }).n;
    const list = listOf(w);
    const before = changes();
    const whole = docUses(w.db, list, NOW).docs;
    expect(changes()).toBe(before);
    w.db.query('DELETE FROM requests WHERE timestamp < ?').run(at(1, 0));
    expect(docUses(w.db, list, NOW).docs.map((d) => d.days.filter((x) => x < day(1)))).toEqual(whole.map((d) => d.days.filter((x) => x < day(1))));
  });
});

describe('모르는 것은 사용되지 않음이 아니다', () => {
  it('지워진 폴더에서 돌린 명령처럼 어디의 것인지 모르면 알 수 없음이고, 저장된 판정에서도 같다', async () => {
    const w = world('where');
    try {
      w.file('CLAUDE.md', RULE);
      w.doc('skill', 'commit');
      w.prompt('s', 'T1', at(33)); w.call('s', 'T1', at(33) + SEC, 'commit');
      w.prompt('s', 'T2', at(5)); w.bash('s', 'T2', at(5) + SEC, 'git commit -m a', join(TMP, 'where', 'removed'));
      expect(usesOf(w).commit).toMatchObject({ state: 'unsure', days: [day(33)] });
      await judge(w, at(1));
      expect(usesOf(w).commit!.state).toBe('unsure');
      // 글이 실려 있지 않았던 것은 사용이 아닌 줄 안다
      w.db.query("UPDATE turn_hit_summary SET held_why = 'broad' WHERE verdict = 'held'").run();
      expect(usesOf(w).commit!.state).toBe('unused');
    } finally {
      w.close();
    }
  });

  it('폴더 이름으로 부른 지난 기록은 원본에서 찾아 채우고, 채우지 못한 때가 있으면 알 수 없음이다', () => {
    const w = world('folder');
    try {
      for (const [name, dir] of [['pretty-name', 'folder-name'], ['quiet-name', 'quiet'], ['plain', 'plain']] as const) w.doc('skill', name, { dir });
      w.prompt('s', 'T1', at(6), '/folder-name 정리');
      w.db.query('DELETE FROM metadata WHERE key = ?').run(SLASH_BACKFILL_DONE_KEY);
      const states = () => Object.values(usesOf(w)).map((d) => [d.name, d.state]).sort();
      expect(states()).toEqual([['plain', 'unused'], ['pretty-name', 'unsure'], ['quiet-name', 'unsure']]);
      backfillSlashCommands(w.db, { key: null });
      setMetadata(w.db, SLASH_BACKFILL_DONE_KEY, String(NOW - 2 * DAY));
      expect(states()).toEqual([['plain', 'unused'], ['pretty-name', 'used'], ['quiet-name', 'unused']]);
      expect(usesOf(w)['pretty-name']!.days).toEqual([day(6)]);
    } finally {
      w.close();
    }
  });
});

describe('「문서」의 거르기가 읽는 값', () => {
  const health = (w: World) => computeDocsHealth(w.db, { from: useWindowStart(NOW), to: NOW }, NOW);

  it('지운 문서는 원본을 정리한 뒤에도 지금 없는 것이다', () => {
    const w = world('purged');
    try {
      w.doc('skill', 'dropped', { gone: true });
      w.prompt('s', 'T1', at(12)); w.call('s', 'T1', at(12) + SEC, 'dropped'); w.call('s', 'T1', at(12) + SEC, 'Explore', 'Agent');
      const states = (): string[][] => docUses(w.db, listOf(w), NOW).docs.map((d) => [d.name, d.state]).sort();
      const before = states();
      expect(before).toEqual([['Explore', 'used'], ['dropped', 'gone']]);
      deleteOldData(w.db, at(7));
      expect(states()).toEqual(before);
    } finally {
      w.close();
    }
  });

  it('네 곳을 더하면 모두와 같고, 이름만 바꾼 것은 새 이름을 안다. 기본 에이전트는 지운 것이 아니다', async () => {
    const w = world('sift');
    try {
      w.file('CLAUDE.md', RULE);
      for (const name of ['commit', 'quiet', 'before', 'now-name']) w.doc('skill', name);
      w.doc('skill', 'was-name', { dir: 'now-name', gone: true });
      w.doc('skill', 'dropped', { gone: true });
      w.prompt('s', 'T1', at(33)); w.call('s', 'T1', at(33) + SEC, 'before');
      w.prompt('s', 'T2', at(9)); w.call('s', 'T2', at(9) + SEC, 'commit');
      w.prompt('s', 'T3', at(8)); w.bash('s', 'T3', at(8) + SEC, 'git commit -m a');
      w.prompt('s', 'T4', at(7)); for (const name of ['was-name', 'dropped']) w.call('s', 'T4', at(7) + SEC, name);
      w.call('s', 'T4', at(7) + SEC, 'Explore', 'Agent');
      const rows = (health(w).uses ?? []).map((u) => [u.name, u.state, u.last_used, u.renamed_to]).sort();
      expect(rows).toEqual([
        ['Explore', 'used', day(7), null], ['before', 'unused', day(33), null], ['commit', 'used', day(8), null],
        ['dropped', 'gone', day(7), null], ['now-name', 'unused', null, null], ['quiet', 'unused', null, null], ['was-name', 'gone', day(7), 'now-name'],
      ]);
      await judge(w, at(1));
      expect((health(w).uses ?? []).map((u) => [u.name, u.state, u.last_used, u.renamed_to]).sort()).toEqual(rows);
    } finally {
      w.close();
    }
  });

  it('이미 한 판정을 넘겨받아도 스스로 판정한 것과 같다. 첫머리가 잘린 판정은 적혀 있는 것을 덮지 않는다', async () => {
    const w = world('handed');
    try {
      w.file('CLAUDE.md', RULE);
      w.doc('skill', 'commit');
      w.prompt('s', 'T1', at(6)); w.call('s', 'T1', at(6) + SEC, 'commit');
      w.prompt('s', 'T2', at(5)); w.bash('s', 'T2', at(5) + SEC, 'git commit -m a');
      const own = docUses(w.db, listOf(w), NOW);
      expect(docUses(w.db, listOf(w), NOW, { from: NOW - 30 * DAY, hits: computeTurnHits(w.db, { from: NOW - 30 * DAY, to: NOW }, NOW) })).toEqual(own);
      await judge(w, at(1));
      const cut = { from: at(5) - MIN, hits: computeTurnHits(w.db, { from: at(5) - MIN, to: NOW }, NOW) };
      expect(docUses(w.db, listOf(w), NOW, cut)).toEqual(own);
    } finally {
      w.close();
    }
  });

  it('기간이나 프로젝트를 고른 계산에는 없다', () => {
    const w = world('ranged');
    try {
      expect(computeDocsHealth(w.db, { from: NOW - 7 * DAY, to: NOW }, NOW).uses).toBeNull();
      expect(computeDocsHealth(w.db, { from: useWindowStart(NOW), to: NOW, project: 'hub' }, NOW).uses).toBeNull();
    } finally {
      w.close();
    }
  });
});

describe('폴더 이름이 겹치는 문서', () => {
  it('어느 문서를 불렀는지 모르니, 사용된 기록이 없으면 알 수 없음이다', () => {
    const w = world('shared');
    try {
      for (const [name, dir] of [['first-name', 'shared'], ['commit', 'commit'], ['other-commit', 'commit'], ['used-name', 'twin'], ['twin-name', 'twin'], ['plain', 'plain']] as const) w.doc('skill', name, { dir });
      w.doc('command', 'second-name', { dir: 'shared' });
      w.prompt('s', 'T1', at(3)); w.call('s', 'T1', at(3) + SEC, 'used-name');
      expect(Object.values(usesOf(w)).map((d) => [d.name, d.state]).sort()).toEqual([
        ['commit', 'unused'], ['first-name', 'unsure'], ['other-commit', 'unsure'], ['plain', 'unused'], ['second-name', 'unsure'], ['twin-name', 'unsure'], ['used-name', 'used'],
      ]);
    } finally {
      w.close();
    }
  });
});

describe('압축되어 모르는 것', () => {
  it('모르는 때만 있으면 알 수 없음이고, 사용된 날이 하루라도 있으면 사용됨이다. 30일이 지나면 사용되지 않음이다', async () => {
    const w = world('unsure');
    try {
      w.file('CLAUDE.md', RULE);
      w.doc('skill', 'commit');
      w.prompt('s', 'T1', at(33)); w.call('s', 'T1', at(33) + SEC, 'commit');
      w.compact('s', at(33) + 10 * MIN);
      w.prompt('s', 'T2', at(32)); w.bash('s', 'T2', at(32) + SEC, 'git commit -m a');
      await judge(w, at(31));
      expect(usesOf(w).commit).toMatchObject({ state: 'unused', days: [day(33)] });
      w.prompt('s', 'T3', at(5)); w.bash('s', 'T3', at(5) + SEC, 'git commit -m b');
      expect(usesOf(w).commit).toMatchObject({ state: 'unsure', days: [day(33)] });
      w.prompt('s', 'T4', at(4)); w.call('s', 'T4', at(4) + SEC, 'commit');
      expect(usesOf(w).commit).toMatchObject({ state: 'used', days: [day(33), day(4)] });
    } finally {
      w.close();
    }
  });
});

describe('사용되지 않아 다듬을 문서', () => {
  const found = (w: World) => {
    const list = listOf(w);
    const { docs, ...rest } = unusedDocs(w.db, list, docUses(w.db, list, NOW), NOW);
    return { names: docs.map((d) => [d.doc.name, d.last_used, d.talk_days]), ...rest };
  };

  it('생긴 지 30일이 넘고, 대화한 날이 10일을 넘고, 다른 글에 이름이 없을 때만 나온다', () => {
    const w = world('trim');
    try {
      w.file('CLAUDE.md', '- 배포할 때는 named-by-rule을 씁니다.\n- lonely-two 는 다른 문서다\n');
      w.doc('skill', 'lonely', { text: 'lonely 는 이렇게 쓴다' });
      w.file('.claude/skills/lonely/more.md', 'lonely 의 나머지');
      w.doc('agent', 'once', { seen: at(31) });
      w.doc('skill', 'young', { seen: at(29) });
      w.doc('skill', 'named-by-rule');
      w.doc('command', 'named-by-recipe');
      w.doc('skill', 'busy');
      w.file('.claude/skills/busy/recipes/a.md', '/named-by-recipe 를 부른다');
      w.doc('skill', 'folder-called', { dir: 'short' });
      w.doc('agent', 'helper', { text: '---\nskills: [short]\n---' });
      w.doc('skill', 'by-hand', { byHand: true });
      w.doc('skill', 'elsewhere', { project: join(TMP, 'trim', 'guest') });
      w.prompt('old', 'T1', at(40)); w.call('old', 'T1', at(40) + SEC, 'once', 'Agent');
      for (let n = 1; n <= 10; n++) { w.prompt(`t${n}`, 'T1', at(n)); w.prompt(`t${n}`, 'T2', at(n) + MIN); }
      for (const [tool, name] of [['Skill', 'busy'], ['Agent', 'helper']] as const) w.call('t1', 'T1', at(1) + SEC, name, tool);
      expect(found(w)).toMatchObject({ names: [], left_out: { new: 1, by_hand: 1, few_talks: 6, named: 0 } });
      w.prompt('t11', 'T1', at(11));
      const { names, left_out, texts_unread } = found(w);
      expect(names.sort()).toEqual([['lonely', null, 11], ['once', day(40), 11]]);
      expect(left_out).toEqual({ new: 1, by_hand: 1, few_talks: 1, named: 3 });
      expect(texts_unread).toBe(false);
    } finally {
      w.close();
    }
  });
});
