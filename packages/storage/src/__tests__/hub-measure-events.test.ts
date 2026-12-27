/**
 * 허브 실측용 목록 — PreToolUse 훅이 막은 호출을 임시 DB 로 고정한다. (프롬프트 종류는 server hub-human-prompts.test.ts)
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpyglassDatabase, createEvent, createSession, getHookBlockStats, MEASURE_MAX_EVENTS, setSessionHubEnv, type MeasureQuery } from '../index';

const T = 1_700_000_000_000;
const TMP = mkdtempSync(join(tmpdir(), 'spyglass-hub-events-'));
let db: SpyglassDatabase;
let seq = 0;
const batch = (session_id: string, cwd: string, calls: Array<[tool: string, response: unknown]>, timestamp = T) =>
  createEvent(db.instance, {
    event_id: `e${++seq}`, event_type: 'PostToolBatch', session_id, cwd, timestamp,
    payload: JSON.stringify({ tool_calls: calls.map(([tool_name, tool_response], i) => ({ tool_name, tool_use_id: `t${seq}-${i}`, tool_input: {}, tool_response })) }),
  });
const query = (over: Partial<MeasureQuery> = {}): MeasureQuery => ({ from: T - 1000, to: T + 1000, cwdBy: 'event', ...over });
const blocked = (tool: string, command: string) => `PreToolUse:${tool} hook error: [${command}]: 막은 이유 [a]: b`;
const PATH_GUARD = 'bash "${CLAUDE_PROJECT_DIR}/.claude/hooks/path-guard.sh" "${CLAUDE_PROJECT_DIR}"';

beforeAll(() => {
  db = new SpyglassDatabase({ dbPath: join(TMP, 'test.db'), autoInit: true });
  for (const id of ['w', 'x']) createSession(db.instance, { id, project_name: 'hub', started_at: T - 5000 });
  setSessionHubEnv(db.instance, 'w', { hub_role: 'worker' });
  batch('w', '/w/hub', [['Bash', blocked('Bash', PATH_GUARD)], ['Bash', 'ok'], ['Write', blocked('Write', PATH_GUARD)]], T - 10);
  batch('x', '/w/other', [['Bash', blocked('Bash', PATH_GUARD)]]);
  // 막힌 것이 아닌 결과: 출력 안에 그 말이 있음, 다른 도구 이름, 글이 아닌 결과
  batch('x', '/w/other', [
    ['Bash', `기록:\n${blocked('Bash', PATH_GUARD)}`],
    ['Read', blocked('Bash', PATH_GUARD)],
    ['Read', [{ type: 'text', text: blocked('Read', PATH_GUARD) }]],
  ]);
  batch('x', '/w/other', [['Bash', blocked('Bash', PATH_GUARD)]], T + 1001);
});
afterAll(() => {
  db.close();
  rmSync(TMP, { recursive: true, force: true });
});

describe('getHookBlockStats', () => {
  it('막힌 호출만 훅 이름·도구·시각·세션으로 주고, 훅 × 도구로 합한다', () => {
    expect(getHookBlockStats(db.instance, query())).toEqual({
      blocks: 3,
      sessions: 2,
      by_hook: [
        { hook: 'path-guard.sh', tool: 'Bash', blocks: 2, sessions: 2 },
        { hook: 'path-guard.sh', tool: 'Write', blocks: 1, sessions: 1 },
      ],
      rows: [
        { at: T - 10, session_id: 'w', hub_role: 'worker', hook: 'path-guard.sh', tool: 'Bash' },
        { at: T - 10, session_id: 'w', hub_role: 'worker', hook: 'path-guard.sh', tool: 'Write' },
        { at: T, session_id: 'x', hub_role: null, hook: 'path-guard.sh', tool: 'Bash' },
      ],
      truncated: false,
      archived_rows_skipped: false,
    });
  });

  it('폴더 조건을 따른다', () => {
    expect(getHookBlockStats(db.instance, query({ cwdPrefix: '/w/hub' })).blocks).toBe(2);
    expect(getHookBlockStats(db.instance, query({ excludePrefixes: ['/w/hub'] })).blocks).toBe(1);
  });

  it('행이 상한을 넘으면 뒤를 자르고 truncated — 합계는 모두 센다', () => {
    const at = T + 50_000;
    batch('w', '/w/hub', Array.from({ length: MEASURE_MAX_EVENTS + 1 }, () => ['Bash', blocked('Bash', PATH_GUARD)] as [string, string]), at);
    const r = getHookBlockStats(db.instance, query({ from: at, to: at }));
    expect(r).toMatchObject({ blocks: 5001, truncated: true });
    expect(r.rows).toHaveLength(5000);
  });
});
