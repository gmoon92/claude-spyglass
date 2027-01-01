/**
 * 막힌 것 세기 — 같은 까닭의 실패가 한 묶음이 되는가, 몇 번을 세어도 수가 같은가, 지운 원본의 수가 남는가.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../migrator';
import { wallLine } from '../queries/again/wall-line';
import { explainOf } from '../queries/again/explain';
import { AGAIN_SEEN_KEY, countWalls } from '../queries/again/walls';
import { createEvent } from '../queries/event';
import { deleteOldData } from '../queries/session/retention';

const read = (error: string, tool = 'Bash') => {
  const line = wallLine(tool, error);
  return line && { text: line.text, sort: line.sort };
};

describe('묶을 한 줄', () => {
  it('키는 숫자를 지우기 전에 가린다', () => {
    expect(read('Error: the key sk-sample-9Ab8Cd7Ef6Gh was refused')!.text).toBe('Error: the key [가림] was refused');
  });

  it('셸은 첫 줄이 아니라 오류의 모양을 한 줄을 고르고, 명령이 찍은 글은 오류로 보지 않는다', () => {
    expect(read('Exit code 1\n- 오류가 나면 다시 한다\n12: error 를 적는 곳\nsed: illegal option -- z')).toEqual({ text: 'sed: illegal option -- z', sort: 'wall' });
    expect(read(`Exit code 1\n${Array.from({ length: 9 }, (_, i) => `줄 ${i}`).join('\n')}`)).toBeNull();
  });

  it('경로와 숫자만 다르면 같은 줄이다', () => {
    const a = read("Exit code 128\nfatal: ambiguous argument 'feat/a1': unknown revision");
    expect(a).toEqual(read("Exit code 128\nfatal: ambiguous argument 'fix/b2': unknown revision"));
    expect(a!.text).not.toMatch(/feat|a1/);
    expect(read('Exit code 1\nzsh: no matches found: --include=*.ts')!.text).toBe('zsh: no matches found: --include=…');
  });

  it('파이썬은 마지막 예외를 보고, 한 번 쓴 스크립트의 오류로 가른다. 깔리지 않은 모듈은 벽이다', () => {
    const trace = (last: string) => `Exit code 1\nTraceback (most recent call last):\n  File "a.py", line 3, in <module>\n${last}`;
    expect(read(trace("KeyError: 'total'"))).toEqual({ text: "KeyError: 'total'", sort: 'script' });
    expect(read(trace("ModuleNotFoundError: No module named 'tablekit'"))!.sort).toBe('wall');
  });

  it('없는 파일을 연 것과 명령을 통째로 부른 것을 가른다', () => {
    expect(read('Exit code 1\nls: /w/a b/c: No such file or directory')).toEqual({ text: 'ls: …: No such file or directory', sort: 'path' });
    expect(read('Exit code 127\n(eval):1: no such file or directory: bash run.sh --all')).toEqual({ text: '(eval):#: no such file or directory: <command>', sort: 'wall' });
  });

  it('셸이 아닌 도구는 첫 줄이고, 여러 일을 한 번에 했으면 그 가운데 오류다', () => {
    expect(read('Sheet is too large to read at once\nTry a range', 'mcp__sheets__read')!.text).toBe('Sheet is too large to read at once');
    expect(read('[navigate] Navigated to https://a.test\nThe page did not load in time', 'mcp__web__batch')!.text).toBe('The page did not load in time');
  });

  it('말없이 끝난 것과 훅이 막은 것은 묶지 않는다', () => {
    expect(read('Exit code 1')).toBeNull();
    expect(read('PreToolUse:Bash hook error: [guard.sh]: 이 명령은 쓰지 않습니다')).toBeNull();
  });
});

describe('흔한 막힘의 이름', () => {
  const name = (error: string, tool = 'Bash') => explainOf(error, wallLine(tool, error)!);

  it('고른 줄에서 찾는다. 명령이 찍은 글은 보지 않는다', () => {
    expect(name('Exit code 1\n- command not found 를 다루는 법\nhead: illegal line count -- 0')).toBe('option-not-understood');
    expect(name('Exit code 1\n우리 검사: 제목이 깁니다')).toBeNull();
  });

  it('줄임말과 겹친 이름은 뒤에 다른 오류가 와도 알아본다', () => {
    expect(name("Exit code 1\n(eval):1: defining function based on alias `g'\n(eval):1: parse error near `()'")).toBe('alias-clash');
  });

  it.each([
    ['no such file or directory: bash run.sh', 'wall', 'command-as-name'],
    ['no such file or directory: git log', 'wall', 'command-as-name'],
    ['no such file or directory: tablekit --all x', 'wall', 'command-as-name'],
    ['command not found: tablekit make x', 'wall', 'command-as-name'],
    ['no such file or directory: /w/My Folder/a.txt', 'path', null],
    ['no such file or directory: ./My Folder', 'path', null],
    ['command not found: tablekit', 'wall', 'program-missing'],
  ])('통째로 부른 명령, 빈칸 든 경로, 없는 프로그램을 가른다 — %s', (error, sort, key) => {
    expect(read(`Exit code 127\n(eval):1: ${error}`)!.sort).toBe(sort as 'wall');
    expect(name(`Exit code 127\n(eval):1: ${error}`)).toBe(key);
  });
});

describe('세기', () => {
  let db: Database;
  let seq = 0;
  beforeEach(() => {
    db = new Database(':memory:');
    runMigrations(db);
    seq = 0;
  });
  afterEach(() => db.close());

  const T = new Date(2026, 11, 20, 12).getTime();
  const DAY = 86_400_000;
  const fail = (session: string, at: number, error = 'Exit code 1\nsed: illegal option -- z', more = {}): void => createEvent(db, {
    event_id: `e${seq++}`, event_type: 'PostToolUseFailure', session_id: session, timestamp: at, payload: JSON.stringify({ tool_name: 'Bash', error, ...more }),
  });
  const count = (): void => { while (!countWalls(db, 2)); };
  const days = () => db.query('SELECT day, session_id, n FROM again_days ORDER BY day, session_id').values();

  it('묶음마다 날과 대화로 나눠 세고, 처음부터 다시 세어도 같다', () => {
    fail('a', T);
    fail('a', T + 1000);
    fail('b', T + 2000);
    fail('a', T + DAY);
    count();
    const once = [['2026-12-20', 'a', 2], ['2026-12-20', 'b', 1], ['2026-12-21', 'a', 1]];
    expect(days()).toEqual(once);
    expect(db.query('SELECT sort, tool, first_at, last_at FROM again_groups').all()).toEqual([{ sort: 'wall', tool: 'Bash', first_at: T, last_at: T + DAY }]);
    db.query('DELETE FROM metadata WHERE key = ?').run(AGAIN_SEEN_KEY);
    fail('c', T + 2 * DAY);
    count();
    expect(days()).toEqual([...once, ['2026-12-22', 'c', 1]]);
  });

  it('늦게 온 앞날의 실패도 그날에 더한다', () => {
    fail('a', T + DAY);
    count();
    fail('a', T);
    count();
    expect(days()).toEqual([['2026-12-20', 'a', 1], ['2026-12-21', 'a', 1]]);
  });

  it('사람이 멈춘 것과 읽을 수 없는 기록은 건너뛰고 나머지를 센다', () => {
    fail('a', T, undefined, { is_interrupt: true });
    createEvent(db, { event_id: 'broken', event_type: 'PostToolUseFailure', session_id: 'a', timestamp: T, payload: '{' });
    fail('b', T);
    count();
    expect(days()).toEqual([['2026-12-20', 'b', 1]]);
  });

  it('돌기 전에 돌려보낸 것은 묶음 기록에서 센다. 글 가운데에 그 표시가 든 결과는 세지 않고, 두 기록에 있으면 한 번이다', () => {
    const call = (tool_name: string, tool_response: unknown, tool_use_id: string) => ({ tool_name, tool_input: {}, tool_response, tool_use_id });
    const unread = '<tool_use_error>File has not been read yet. Read it first before writing to it.</tool_use_error>';
    fail('a', T, 'File has not been read yet. Read it first before writing to it.', { tool_name: 'Write', tool_use_id: 't1' });
    createEvent(db, { event_id: 'batch', event_type: 'PostToolBatch', session_id: 'a', timestamp: T + 1, payload: JSON.stringify({ tool_calls: [
      call('Write', unread, 't1'), call('Write', unread, 't2'), call('Write', [{ type: 'text', text: unread }], 't3'), call('Read', `1\t${unread}`, 't4'),
    ] }) });
    count();
    expect(days()).toEqual([['2026-12-20', 'a', 3]]);
    expect(db.query('SELECT tool, explain FROM again_groups').all()).toEqual([{ tool: 'Write', explain: 'edit-before-read' }]);
  });

  it('원본을 지워도 날마다의 수는 남는다', () => {
    fail('a', T);
    count();
    deleteOldData(db, T + 1);
    fail('b', T + DAY);
    count();
    expect(days()).toEqual([['2026-12-20', 'a', 1], ['2026-12-21', 'b', 1]]);
  });
});
