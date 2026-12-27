/**
 * 허브 실측용 집계 — 명령 이름 규칙, 도구 결과 바이트·토큰, 지침 주입을 임시 DB 로 고정한다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SpyglassDatabase, createEvent, createProxyRequest, createRequest, createSession,
  getInstructionLoadStats, getToolResultStats, insertDocLoads, setSessionHubEnv, type DocLoadRow, type MeasureQuery,
} from '../index';
import { bashCommandKey } from '../queries/bash-command-key';

describe('bashCommandKey', () => {
  it.each([
    ['cd /a && git -C /b log --oneline', 'git log'],
    ['# 설명\nset -e; export A=1\ngrep -n x f | head', 'grep'],
    ['S=/tmp/x; NEW=$(cat $S/a; echo b)\nF=($(ls a; ls b))\nFOO=1 /usr/bin/sed -n 1p f', 'sed'],
    ['bash .claude/scripts/mail.sh send a', 'mail.sh'],
    ['python3 -u /x/run.py --a', 'run.py'],
    ["python3 - <<'E'\nprint(1)\nE", 'python3'],
    ['python3 -c "import os; print(1)"', 'python3'],
    ['timeout 100 orca orchestration check --terminal t', 'orca orchestration'],
    ['gh -R o/r pr view 1', 'gh pr'],
    ['echo "a && rm b"; ls', 'ls'],
    ['cd /a; echo x', 'cd'],
    ['"$TOOL" --secret', '(other)'],
    ['A=1', '(none)'],
    ['', '(none)'],
  ])('%p → %s', (command, key) => expect(bashCommandKey(command)).toBe(key));
});

const HUB = '/w/hub';
const T = 1_700_000_000_000;
const TMP = mkdtempSync(join(tmpdir(), 'spyglass-hub-measure-'));
let db: SpyglassDatabase;
let seq = 0;
const event = (event_type: string, session_id: string, cwd: string, payload: object, timestamp = T) =>
  createEvent(db.instance, { event_id: `e${++seq}`, event_type, session_id, cwd, timestamp, payload: JSON.stringify(payload) });
const call = (tool_name: string, id: string, tool_response: unknown, tool_input: object = {}) => ({ tool_name, tool_use_id: id, tool_input, tool_response });
const tokens = (id: string, api: string | null, input: number) => createRequest(db.instance, {
  id: `r-${id}`, session_id: 'worker', timestamp: T, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', tool_use_id: id,
  api_request_id: api, tokens_input: input, tokens_output: 2, cache_creation_tokens: 3, cache_read_tokens: 4, tokens_confidence: 'high',
} as never);
const query = (over: Partial<MeasureQuery> = {}): MeasureQuery => ({ from: T - 1000, to: T + 1000, cwdBy: 'session_start', ...over });

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  for (const id of ['worker', 'plain', 'copy']) createSession(db.instance, { id, project_name: 'hub', started_at: T - 5000 });
  setSessionHubEnv(db.instance, 'worker', { hub_role: 'worker' });
  // 시작 폴더는 기간 밖의 첫 SessionStart 다. 뒤의 compact 는 폴더가 달라도 쓰지 않는다.
  event('SessionStart', 'worker', HUB, {}, T - 5000);
  event('SessionStart', 'worker', `${HUB}/sub`, {}, T - 10);
  event('SessionStart', 'plain', '/w/hub2', {}, T - 5000);
  event('SessionStart', 'copy', `${HUB}/.tmp/copy`, {}, T - 5000);

  event('PostToolBatch', 'worker', '/elsewhere', { tool_calls: [call('Bash', 'solo', '가나', { command: 'cd /x && git log' })] });
  event('PostToolBatch', 'worker', HUB, { tool_calls: [call('Bash', 'p1', 'abcd', { command: 'ls' }), call('Read', 'p2', [{ type: 'text', text: 'xyz' }, { type: 'image', source: { type: 'base64', data: 'A'.repeat(999) } }])] });
  event('PostToolBatch', 'worker', HUB, { tool_calls: [call('Bash', 'noapi', '', { command: 'ls' })] });
  event('PostToolBatch', 'plain', '/w/hub2', { tool_calls: [call('Bash', 'x1', '12345', { command: 'ls' })] });
  event('PostToolBatch', 'copy', `${HUB}/.tmp/copy`, { tool_calls: [call('Bash', 'x2', '1234567', { command: 'ls' })] });
  event('PostToolBatch', 'worker', HUB, { tool_calls: [call('Bash', 'late', 'late', { command: 'ls' })] }, T + 1001);
  tokens('solo', 'api-1', 10);
  tokens('p1', 'api-2', 100);
  tokens('p2', 'api-2', 100);
  tokens('noapi', null, 1000);

  const load = (session: string, cwd: string, file_path: string, load_reason: string) => event('InstructionsLoaded', session, cwd, { file_path, load_reason });
  load('worker', HUB, `${HUB}/CLAUDE.md`, 'session_start');
  load('worker', HUB, `${HUB}/CLAUDE.md`, 'compact');
  load('plain', HUB, `${HUB}/CLAUDE.md`, 'session_start');
  load('worker', HUB, `${HUB}/rules/a.md`, 'path_glob_match');
  createProxyRequest(db.instance, {
    id: 'px', timestamp: T, method: 'POST', path: '/v1/messages', session_id: 'worker',
    system_reminder: `<system-reminder>\nContents of ${HUB}/CLAUDE.md (project instructions):\n\n${'x'.repeat(50)}\n</system-reminder>\n`,
  });
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('getToolResultStats', () => {
  it('시작 폴더로 거르고(경계 비교) 제외 폴더를 빼며, 이미지는 개수만 센다', () => {
    const r = getToolResultStats(db.instance, query({ cwdPrefix: HUB, excludePrefixes: [`${HUB}/.tmp`] }));
    expect(r).toMatchObject({ sessions: 1, batches: 3, calls: 4, result_bytes: 13, archived_rows_skipped: false });
    expect(r.tools.map((t) => [t.name, t.calls, t.result_bytes, t.media_blocks])).toEqual([['Bash', 3, 10, 0], ['Read', 1, 3, 1]]);
    expect(r.bash_commands.map((t) => [t.name, t.calls, t.result_bytes])).toEqual([['git log', 1, 6], ['ls', 2, 4]]);
  });

  it('토큰은 호출이 하나뿐인 응답만 더한다 — 병렬 호출은 빼고, 요청 id 가 없어도 센다', () => {
    const r = getToolResultStats(db.instance, query({ cwdPrefix: HUB, excludePrefixes: [`${HUB}/.tmp`] }));
    expect(r.tools.map((t) => t.single_call)).toEqual([
      { responses: 2, input: 1010, cache_read: 8, cache_creation: 6, output: 4 },
      { responses: 0, input: 0, cache_read: 0, cache_creation: 0, output: 0 },
    ]);
  });

  it('cwd_by=event 는 이벤트가 난 폴더로 거른다. 조건이 없으면 기간 안 전부', () => {
    expect(getToolResultStats(db.instance, query({ cwdPrefix: HUB, cwdBy: 'event' })).batches).toBe(3);
    expect(getToolResultStats(db.instance, query()).batches).toBe(5);
  });

  it('같은 시각의 이벤트가 한 번에 읽는 양보다 많아도 빠짐없이 한 번씩 센다', () => {
    const at = T + 50_000;
    db.instance.transaction(() => {
      for (let i = 0; i < 1201; i++) event('PostToolBatch', 'worker', HUB, { tool_calls: [call('Bash', `m${i}`, 'z', { command: 'ls' })] }, at);
    })();
    expect(getToolResultStats(db.instance, query({ from: at, to: at })).calls).toBe(1201);
  });
});

describe('getInstructionLoadStats', () => {
  it('파일 × hub_role × 시작 폴더로 나누고, 표본에 없는 파일의 바이트는 null 로 두고 따로 센다', () => {
    const r = getInstructionLoadStats(db.instance, query());
    expect(r.rows).toEqual([
      { file_path: `${HUB}/CLAUDE.md`, hub_role: 'worker', cwd: HUB, loads: 2, by_reason: { session_start: 1, compact: 1 }, sessions: 1, avg_bytes: 50, sampled_sessions: 1, est_bytes: 100, versions: [], unhashed: { not_recorded: 2 } },
      { file_path: `${HUB}/CLAUDE.md`, hub_role: null, cwd: '/w/hub2', loads: 1, by_reason: { session_start: 1 }, sessions: 1, avg_bytes: 50, sampled_sessions: 1, est_bytes: 50, versions: [], unhashed: { not_recorded: 1 } },
      { file_path: `${HUB}/rules/a.md`, hub_role: 'worker', cwd: HUB, loads: 1, by_reason: { path_glob_match: 1 }, sessions: 1, avg_bytes: null, sampled_sessions: 0, est_bytes: null, versions: [], unhashed: { not_recorded: 1 } },
    ]);
    expect(r).toMatchObject({ sessions: 2, loads: 4, files: 2, est_bytes: 150, unknown_bytes: { files: 1, loads: 1 }, sampled_sessions: 1, rows_omitted: 0 });
  });

  describe('실린 판', () => {
    const at = T + 90_000;
    const range = { from: at, to: at + 100 };
    const file = `${HUB}/rules/b.md`;
    const doc = (over: Partial<DocLoadRow>): DocLoadRow => ({
      source: 'read', ref_id: `t${++seq}`, session_id: 'worker', agent_id: null, cwd: '/elsewhere', loaded_at: at,
      file_path: file, content_hash: 'h1', bytes: 7, status: 'ok', part: 'full', ...over,
    });
    beforeAll(() => {
      const load = (offset: number, session = 'worker') => {
        event('InstructionsLoaded', session, HUB, { file_path: file, load_reason: 'compact' }, at + offset);
        return { source: 'instructions' as const, ref_id: `e${seq}`, loaded_at: at + offset };
      };
      insertDocLoads(db.instance, [
        doc(load(0)),
        doc({ ...load(10), content_hash: 'h2', bytes: 9 }),
        doc(load(20)),
        doc({ ...load(30), content_hash: null, bytes: null, status: 'changed' }),
        doc({ loaded_at: at + 5, part: 'partial' }),
        doc({ loaded_at: at + 6, source: 'bash', content_hash: null, status: 'unmatched', part: null }),
        doc({ loaded_at: at + 7, session_id: 'plain', cwd: HUB }),
        // 명령에는 적혔지만 출력에서 내용을 못 찾은 것 — 읽은 횟수·세션에 넣지 않는다. 일부라도 찾았으면 판을 몰라도 읽은 것이다.
        doc({ loaded_at: at + 50, session_id: 'only-named', cwd: HUB, source: 'bash', content_hash: null, status: 'unreadable', part: null }),
        doc({ loaded_at: at + 51, source: 'bash', content_hash: null, status: 'changed', part: 'partial' }),
        doc({ loaded_at: at + 8, file_path: `${HUB}/role.md` }),
      ]);
      load(40); // 해시 기록이 없는 실림
    });

    it('지침은 판별로 세고, 판을 모르는 것은 까닭별로 따로 센다', () => {
      const r = getInstructionLoadStats(db.instance, query(range));
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0]).toMatchObject({
        loads: 5,
        versions: [
          { hash: 'h1', bytes: 7, loads: 2, first_at: at, last_at: at + 20 },
          { hash: 'h2', bytes: 9, loads: 1, first_at: at + 10, last_at: at + 10 },
        ],
        unhashed: { changed: 1, not_recorded: 1 },
      });
    });

    it('도구로 읽은 문서는 doc_reads 에 같은 모양으로 싣고 주입 합계에는 넣지 않는다', () => {
      const r = getInstructionLoadStats(db.instance, query({ ...range, cwdPrefix: HUB }));
      expect(r.loads).toBe(5);
      expect(r.doc_reads).toEqual([
        { file_path: file, hub_role: 'worker', cwd: HUB, loads: 2, by_reason: { read: 1, bash: 1 }, sessions: 1, partial: 2, unconfirmed: 1,
          versions: [{ hash: 'h1', bytes: 7, loads: 1, first_at: at + 5, last_at: at + 5 }], unhashed: { unmatched: 1, changed: 1 } },
        { file_path: `${HUB}/role.md`, hub_role: 'worker', cwd: HUB, loads: 1, by_reason: { read: 1 }, sessions: 1, partial: 0, unconfirmed: 0,
          versions: [{ hash: 'h1', bytes: 7, loads: 1, first_at: at + 8, last_at: at + 8 }], unhashed: {} },
        { file_path: file, hub_role: null, cwd: HUB, loads: 0, by_reason: {}, sessions: 0, partial: 0, unconfirmed: 1, versions: [], unhashed: { unreadable: 1 } },
      ]);
    });

    it('문서나 세션을 주면 그것만 한 건씩 시간순으로 준다. 안 주면 목록이 없다', () => {
      const r = getInstructionLoadStats(db.instance, query({ ...range, filePath: file, sessionId: 'worker' }));
      expect(r.events!.map((e) => [e.at - at, e.reason, e.status, e.hash])).toEqual([
        [0, 'compact', 'ok', 'h1'], [5, 'read', 'ok', 'h1'], [6, 'bash', 'unmatched', null], [10, 'compact', 'ok', 'h2'],
        [20, 'compact', 'ok', 'h1'], [30, 'compact', 'changed', null], [40, 'compact', 'not_recorded', null], [51, 'bash', 'changed', null],
      ]);
      expect(r.doc_reads.map((d) => d.file_path)).toEqual([file]);
      expect(getInstructionLoadStats(db.instance, query({ ...range, sessionId: 'plain' })).events).toHaveLength(1);
      expect(getInstructionLoadStats(db.instance, query(range)).events).toBeUndefined();
    });

    it('기록이 없다고 실리지 않은 것이 아님을 알 수 있게, 기록 시작 시각과 보지 못하는 길을 준다', () => {
      const r = getInstructionLoadStats(db.instance, query());
      expect(r.recorded_since).toBe(at);
      expect(r.not_observed).toContain('session_start_hook_output');
    });
  });
});
