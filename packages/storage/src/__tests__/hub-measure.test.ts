/**
 * 허브 실측용 집계 — 명령 이름 규칙, 도구 결과 바이트·토큰, 지침 주입을 임시 DB 로 고정한다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SpyglassDatabase, createEvent, createProxyRequest, createRequest, createSession,
  getInstructionLoadStats, getToolResultStats, setSessionHubEnv, type MeasureQuery,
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
      { file_path: `${HUB}/CLAUDE.md`, hub_role: 'worker', cwd: HUB, loads: 2, by_reason: { session_start: 1, compact: 1 }, sessions: 1, avg_bytes: 50, sampled_sessions: 1, est_bytes: 100 },
      { file_path: `${HUB}/CLAUDE.md`, hub_role: null, cwd: '/w/hub2', loads: 1, by_reason: { session_start: 1 }, sessions: 1, avg_bytes: 50, sampled_sessions: 1, est_bytes: 50 },
      { file_path: `${HUB}/rules/a.md`, hub_role: 'worker', cwd: HUB, loads: 1, by_reason: { path_glob_match: 1 }, sessions: 1, avg_bytes: null, sampled_sessions: 0, est_bytes: null },
    ]);
    expect(r).toMatchObject({ sessions: 2, loads: 4, files: 2, est_bytes: 150, unknown_bytes: { files: 1, loads: 1 }, sampled_sessions: 1, rows_omitted: 0 });
  });
});
