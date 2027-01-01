/**
 * 찾을 글만 모은 표(find_texts, Migration 098) — 원본과 함께 담기고 함께 지워지는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { generateKey } from '../crypto';
import { insertArchiveIndexRows } from '../archive/archive-index';
import { runMigrations } from '../migrator';
import { decodeText } from '../payload-codec';
import { findTexts } from '../queries/find';
import { getFileHistory } from '../queries/find-history';
import { backfillFindTexts, FIND_RECOUNT, FIND_TEXTS_COVERED_KEY, retryLockedFindTexts } from '../queries/find-texts';
import { getMetadata } from '../queries/metadata';
import { createRequest, updateRequest, type CreateRequestParams } from '../queries/request/write';
import { deleteOldData } from '../queries/session/retention';
import { deleteSession } from '../queries/session/write';
import { drainRecountQueue } from '../queries/usage/recount-queue';
import { resetEncryptionRuntime } from '../runtime/encryption';

let db: Database;
beforeEach(() => {
  db = new Database(':memory:');
  db.run('PRAGMA foreign_keys = ON');
  runMigrations(db);
  db.run(`INSERT INTO sessions (id, project_name, started_at) VALUES ('s1', 'p', 1), ('s2', 'q', 1)`);
});
afterEach(() => db.close());

const add = (p: Partial<CreateRequestParams> & { id: string }): string =>
  createRequest(db, { session_id: 's1', timestamp: 100, type: 'prompt', turn_id: 't1', ...p });
const say = (id: string, prompt: string, p: Partial<CreateRequestParams> = {}): string =>
  add({ id, prompt_origin: 'human', preview: prompt.slice(0, 2_000), payload: JSON.stringify({ prompt }), ...p });
const answer = (id: string, preview: string, p: Partial<CreateRequestParams> = {}): string =>
  add({ id, type: 'response', event_type: 'assistant_response', preview, ...p });
const edit = (id: string, path: string, p: Partial<CreateRequestParams> = {}): string =>
  add({ id, type: 'tool_call', event_type: 'tool', tool_name: 'Edit', tool_detail: path, ...p });
const question = { tool_input: { questions: [{ question: '색은?' }, { question: '크기는?' }] } };

const drain = (): void => { drainRecountQueue(db, [FIND_RECOUNT], 10_000, (_kind, err) => { if (err) throw err; }); };
const fill = (stepRows?: number): void => { while (!backfillFindTexts(db, stepRows)); };
const marks = (): number => (db.query("SELECT COUNT(*) AS n FROM recount_queue WHERE kind = 'find'").get() as { n: number }).n;
const rows = (columns = 'kind, text'): unknown[][] => db.query(`SELECT ${columns} FROM find_texts ORDER BY at, request_id, part`).values();
/** 098 이전부터 쓰던 DB — 지난 행은 있고 표는 비었다. */
const forget = (): void => {
  db.run("DELETE FROM find_texts");
  db.run("DELETE FROM recount_queue WHERE kind = 'find'");
  db.run('DELETE FROM metadata WHERE key = ?', [FIND_TEXTS_COVERED_KEY]);
};

describe('담는 글', () => {
  it('사람이 친 말은 2,000자를 넘어도 전문을, 답은 앞 2,000자를 담는다', () => {
    const long = `${'가'.repeat(2_500)}끝`;
    say('a', long);
    answer('b', '나'.repeat(2_500), { timestamp: 101 });
    drain();
    expect(rows()).toEqual([['mine', long], ['answer', '나'.repeat(2_000)]]);
  });

  it('사람이 치지 않은 입력과 편집이 아닌 도구는 담지 않는다', () => {
    say('a', '알림', { prompt_origin: 'auto' });
    edit('b', '/x.ts', { tool_name: 'Read' });
    drain();
    expect(rows()).toEqual([]);
  });

  it('물음마다 고른 답을 붙인다. 답이 나중에 와도 바꿔 담는다', () => {
    add({ id: 'q', type: 'tool_call', tool_name: 'AskUserQuestion', event_type: 'tool', payload: JSON.stringify(question) });
    drain();
    expect(rows()).toEqual([['decision', '색은?'], ['decision', '크기는?']]);
    updateRequest(db, 'q', { payload: JSON.stringify({ ...question, tool_response: { answers: { '색은?': '검정', '크기는?': ['작게', '크게'] } } }) });
    drain();
    expect(rows()).toEqual([['decision', '색은? → 검정'], ['decision', '크기는? → 작게, 크게']]);
  });

  it('고친 파일은 도구가 끝난 뒤에 담는다', () => {
    edit('a', '/x.ts', { event_type: 'pre_tool' });
    drain();
    expect(rows()).toEqual([]);
    db.run("UPDATE requests SET event_type = 'tool' WHERE id = 'a'");
    drain();
    expect(rows()).toEqual([['file', '/x.ts']]);
  });

  it('출처가 나중에 정해지거나 바뀌면 따라간다', () => {
    say('a', '하나', { prompt_origin: null });
    drain();
    expect(rows()).toEqual([]);
    db.run("UPDATE requests SET prompt_origin = 'human' WHERE id = 'a'");
    drain();
    expect(rows()).toEqual([['mine', '하나']]);
    db.run("UPDATE requests SET prompt_origin = 'auto' WHERE id = 'a'");
    drain();
    expect(rows()).toEqual([]);
  });

  it('풀 수 없는 본문이 있어도 뒤의 행을 담고 표시를 비운다', () => {
    add({ id: 'a', type: 'tool_call', tool_name: 'AskUserQuestion', event_type: 'tool', payload: '{깨짐' });
    say('b', '다음');
    drain();
    expect(rows()).toEqual([['mine', '다음']]);
    expect(marks()).toBe(0);
  });
});

describe('턴의 마지막 답', () => {
  const last = (): unknown[] => db.query('SELECT request_id FROM find_texts WHERE is_last = 1 ORDER BY request_id').values().flat();

  it('늦게 들어온 앞의 답이 마지막을 바꾸지 않고, 마지막이 지워지면 앞의 답이 마지막이 된다', () => {
    answer('b', '둘', { timestamp: 200 });
    drain();
    answer('a', '하나', { timestamp: 100 });
    drain();
    expect(last()).toEqual(['b']);
    answer('c', '셋', { timestamp: 300 });
    answer('other', '다른 턴', { turn_id: 't2', timestamp: 50 });
    drain();
    expect(last()).toEqual(['c', 'other']);
    db.run("DELETE FROM requests WHERE id = 'c'");
    expect(last()).toEqual(['b', 'other']);
  });

  it('턴을 모르는 답은 저마다 마지막이다', () => {
    answer('a', '하나', { turn_id: undefined });
    answer('b', '둘', { turn_id: undefined });
    drain();
    expect(last()).toEqual(['a', 'b']);
  });
});

describe('지우기', () => {
  it('원본을 지우면 표시를 비우기 전에도 함께 지워지고, 남은 표시가 되살리지 않는다', () => {
    say('a', '하나');
    drain();
    db.run("UPDATE requests SET preview = '고침' WHERE id = 'a'");
    db.run("DELETE FROM requests WHERE id = 'a'");
    expect(rows()).toEqual([]);
    drain();
    expect(rows()).toEqual([]);
  });

  it('세션을 지우면 그 세션의 글만 지워진다', () => {
    say('a', '하나');
    say('b', '둘', { session_id: 's2' });
    drain();
    deleteSession(db, 's1');
    expect(rows()).toEqual([['mine', '둘']]);
  });

  it('보관 파일로 옮긴 글만 남은 세션을 지워도 그 글이 함께 지워진다', () => {
    say('moved', '옮김');
    drain();
    insertArchiveIndexRows(db, [{ src_table: 'requests', row_id: 'moved', session_id: 's1', timestamp: 100, type: 'prompt', archive_file: 'f' }]);
    db.run("DELETE FROM requests WHERE id = 'moved'");
    expect(rows('text')).toEqual([['옮김']]);
    deleteSession(db, 's1');
    expect(rows()).toEqual([]);
  });

  it('기한이 지난 글은 정리 때 지워진다. 보관 파일로 옮긴 행의 글은 그때까지 남는다', () => {
    say('moved', '옮김', { timestamp: 100 });
    say('old', '지난 것', { timestamp: 150 });
    say('new', '새것', { timestamp: 300 });
    drain();
    insertArchiveIndexRows(db, [{ src_table: 'requests', row_id: 'moved', session_id: 's1', timestamp: 100, type: 'prompt', archive_file: 'f' }]);
    db.run("DELETE FROM requests WHERE id = 'moved'");
    expect(rows('text')).toEqual([['옮김'], ['지난 것'], ['새것']]);
    deleteOldData(db, 200);
    expect(rows('text')).toEqual([['새것']]);
  });
});

describe('지난 기록 채우기', () => {
  it('최신부터 나눠 채우고, 도중에 멈춰도 이어서 채운 결과가 새로 담은 것과 같다', () => {
    for (let i = 0; i < 30; i++) {
      say(`p${i}`, `말 ${i}`, { timestamp: 1_000 + i * 10, turn_id: `t${i}` });
      answer(`r${i}`, `답 ${i}`, { timestamp: 1_001 + i * 10, turn_id: `t${i}` });
      edit(`e${i}`, `/f${i % 4}.ts`, { timestamp: 1_001 + i * 10, turn_id: `t${i}` });
    }
    drain();
    const all = 'request_id, part, kind, at, session_id, turn_id, text, text_algo, is_last';
    const live = rows(all);
    expect(live).toHaveLength(90);

    forget();
    expect(backfillFindTexts(db, 7)).toBe(false);
    const from = Number(getMetadata(db, FIND_TEXTS_COVERED_KEY));
    expect(from).toBeGreaterThan(1_000);
    expect((db.query('SELECT MIN(at) AS t FROM find_texts').get() as { t: number }).t).toBeGreaterThanOrEqual(from);
    fill(7);
    expect(rows(all)).toEqual(live);
    expect(getMetadata(db, FIND_TEXTS_COVERED_KEY)).toBe('0');
  });
});

describe('암호 저장', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.SPYGLASS_ENCRYPTION = 'on';
    process.env.SPYGLASS_ENCRYPTION_KEY = generateKey().toString('base64');
    resetEncryptionRuntime();
  });
  afterEach(() => {
    for (const k of ['SPYGLASS_ENCRYPTION', 'SPYGLASS_ENCRYPTION_KEY']) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    resetEncryptionRuntime();
  });
  const seal = (): void => {
    say('a', '비밀 말');
    answer('b', '비밀 답', { timestamp: 101 });
    add({ id: 'c', timestamp: 102, type: 'tool_call', tool_name: 'AskUserQuestion', event_type: 'tool', payload: JSON.stringify(question) });
  };
  const key = (): Buffer => Buffer.from(process.env.SPYGLASS_ENCRYPTION_KEY!, 'base64');
  const opened = (): unknown[] => rows('text, text_algo').map(([text, algo]) => decodeText(text as string, algo as string, key()));

  it('글은 암호문으로 담고, 풀면 원래 글이다', () => {
    seal();
    drain();
    expect(rows('text').flat().join()).not.toContain('비밀');
    expect(rows('text').flat().join()).not.toContain('색은');
    expect(opened()).toEqual(['비밀 말', '비밀 답', '색은?', '크기는?']);
  });

  it('설정을 끈 뒤에 채워도 암호로 저장된 글은 평문이 되지 않는다', () => {
    seal();
    forget();
    process.env.SPYGLASS_ENCRYPTION = 'off';
    fill();
    expect(rows('text').flat().join()).not.toContain('비밀');
    expect(opened()).toEqual(['비밀 말', '비밀 답', '색은?', '크기는?']);
  });

  const notebook = (id: string, path: string, timestamp: number): string => add({
    id, timestamp, type: 'tool_call', event_type: 'tool', tool_name: 'NotebookEdit', payload: JSON.stringify({ tool_input: { notebook_path: path } }),
  });

  it('본문에서 꺼낸 노트북 경로는 암호문이고, 그래도 찾기와 내력에 한 파일로 나온다', () => {
    notebook('n1', '/work/비밀.ipynb', 100);
    notebook('n2', '/work/비밀.ipynb', 101);
    notebook('n3', '/tmp/비밀.ipynb', 102);
    edit('e', '/work/a.ts', { timestamp: 103 });
    drain();
    expect(rows('text').flat().join()).not.toContain('ipynb');
    expect(rows('text').at(-1)).toEqual(['/work/a.ts']); // 원본(tool_detail)이 평문인 경로는 그대로다
    expect(findTexts(db, { q: 'ipynb', limit: 10 }).rows).toMatchObject([{ id: 'n2', path: '/work/비밀.ipynb' }]);
    expect(getFileHistory(db, '/work/비밀.ipynb').rows).toMatchObject([{ edits: 2 }]);
  });

  describe('열쇠가 없을 때', () => {
    const swap = (value: string): void => {
      process.env.SPYGLASS_ENCRYPTION_KEY = value;
      resetEncryptionRuntime();
    };

    it('풀지 못한 글은 표시를 남겨, 열쇠가 돌아오면 담는다. 그 앞에 담은 글은 그대로다', () => {
      const right = process.env.SPYGLASS_ENCRYPTION_KEY!;
      say('a', '비밀 말');
      drain();
      answer('b', '비밀 답', { timestamp: 101 });
      db.run("UPDATE requests SET turn_id = 't9' WHERE id = 'a'");
      swap(generateKey().toString('base64'));
      drain();
      expect(rows('request_id')).toEqual([['a']]);
      expect(marks()).toBe(0);
      process.env.SPYGLASS_ENCRYPTION_KEY = right; // 도는 중에 돌아왔다 — 들고 있는 열쇠는 아직 틀린 것이다
      retryLockedFindTexts(db);
      drain();
      expect(opened()).toEqual(['비밀 말', '비밀 답']);
      expect(rows('turn_id')).toEqual([['t9'], ['t1']]);
    });

    it('지난 기록을 채우다 풀지 못한 글도 같다', () => {
      const right = process.env.SPYGLASS_ENCRYPTION_KEY!;
      seal();
      forget();
      swap(generateKey().toString('base64'));
      fill();
      expect(rows()).toEqual([]);
      swap(right);
      retryLockedFindTexts(db);
      drain();
      expect(opened()).toEqual(['비밀 말', '비밀 답', '색은?', '크기는?']);
    });

    it('같은 열쇠로는 다시 하지 않는다', () => {
      say('a', '비밀 말');
      swap(generateKey().toString('base64'));
      drain();
      retryLockedFindTexts(db);
      drain();
      const before = db.query('SELECT total_changes() AS n').get();
      retryLockedFindTexts(db);
      expect(marks()).toBe(0);
      expect(db.query('SELECT total_changes() AS n').get()).toEqual(before);
    });
  });
});
