/**
 * 직접 호출 기록(DF4, ADR-008 결정 4, M1) — 훅 prompt 의 `/이름` 을 카탈로그에 있을 때만 slash_command 로 남긴다.
 *
 * 예전 규칙은 `<command-name>` 태그만 찾았는데 훅 prompt 에는 그 태그가 오지 않아 0건이었다.
 * 지금 규칙: 첫 줄이 `/이름 인자` 꼴, `/` 뒤에 다시 `/` 없음(경로 제외), 이름이 카탈로그(스킬·명령, 지워지지 않음)에 있음.
 * `/login`·`/clear` 같은 내장 명령은 문서가 아니라 히트율 대상이 아니다 — 오탐 0 이 히트율의 전제다.
 *
 *  1) resolveSlashCommand 규칙 — 저장할 것/안 할 것
 *  2) /collect(UserPromptSubmit) 저장 — 가상 tool_use_id(037)까지
 *  3) 이전 행 채우기 — preview 를 풀어 한 번, 073 일별 집계·흐름 트리 연결, 다시 돌려도 같다
 */

import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createRequest, createSession, getRetentionCutoffTs, setMetadata, upsertMetaDocument } from '@spyglass/storage';
import { resolveSlashCommand } from '../slash-command';
import { backfillSlashCommands, slashNamesKnownFrom, startSlashCommandBackfill } from '../slash-command-backfill';
import { linkExpansionToPrompt } from '../prompt-expansion';
import { handleHookHttpRequest } from '../http-entry';

const TEST_DB_PATH = join(tmpdir(), `spyglass-slash-${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}.db`);
let db: SpyglassDatabase;
const NOW = Date.now();

function doc(type: 'skill' | 'command' | 'agent', name: string, file = `${name}.md`, root = '/repo'): void {
  upsertMetaDocument(db.instance, {
    type, name, source: 'projectSettings', source_root: root,
    file_path: `${root}/.claude/${type}s/${file}`, description: null,
    user_invocable: type !== 'agent', frontmatter_json: null, seen_at: NOW,
  });
}

beforeEach(() => {
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
  doc('skill', 'commit');
  doc('command', 'review');
  doc('skill', 'cc:setup');
  doc('skill', 'pretty-name', 'folder-name/SKILL.md');
  doc('skill', 'other-review', 'review/SKILL.md');
  doc('agent', 'planner'); // 에이전트는 `/` 로 부르는 문서가 아니다
});
afterEach(() => {
  db.close();
  for (const s of ['', '-wal', '-shm']) { try { unlinkSync(TEST_DB_PATH + s); } catch { /* noop */ } }
});

describe('resolveSlashCommand — 카탈로그에 있는 이름만', () => {
  const cases: Array<[string, string | null | undefined, string | null]> = [
    ['스킬 + 인자', '/commit 워크트리에서 경로 지정으로', 'commit'],
    ['명령, 인자 없음', '/review', 'review'],
    ['콜론 이름', '/cc:setup', 'cc:setup'],
    ['폴더 이름은 그 문서의 이름으로', '/folder-name 정리', 'pretty-name'],
    ['폴더 이름과 같은 이름의 문서가 있으면 그 문서', '/review 한 번', 'review'],
    ['앞 공백', '  /commit', 'commit'],
    ['첫 줄만 본다 — 둘째 줄의 /commit', '이거 해줘\n/commit', null],
    ['경로', '/Users/x/project 를 봐줘', null],
    ['경로(짧은)', '/tmp', null],
    ['내장 명령(카탈로그 없음)', '/login', null],
    ['내장 명령(카탈로그 없음) + 인자', '/clear all', null],
    ['에이전트 이름은 아니다', '/planner 계획', null],
    ['슬래시 뒤 바로 공백', '/ commit', null],
    ['이름 뒤 바로 다른 글자', '/commit!', null],
    ['일반 입력', '커밋해', null],
    ['빈 입력', '', null],
    ['undefined', undefined, null],
  ];
  for (const [name, prompt, expected] of cases) {
    it(`${name} → ${expected}`, () => {
      expect(resolveSlashCommand(db.instance, prompt)).toBe(expected);
    });
  }

  it('두 문서가 같은 폴더 이름이면 어느 것인지 몰라 남기지 않는다', () => {
    doc('skill', 'guest-name', 'folder-name/SKILL.md', '/guest');
    expect(resolveSlashCommand(db.instance, '/folder-name')).toBeNull();
    expect(resolveSlashCommand(db.instance, '/guest-name')).toBe('guest-name');
  });

  it('지워진 문서는 카탈로그에 없는 것으로 본다', () => {
    db.instance.query("UPDATE meta_documents SET deleted_at = ? WHERE name = 'commit'").run(NOW);
    expect(resolveSlashCommand(db.instance, '/commit')).toBeNull();
  });
});

function post(body: Record<string, unknown>): Request {
  return new Request('http://localhost/collect', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

describe('/collect(UserPromptSubmit) — slash_command 저장', () => {
  it('/commit 은 저장하고 가상 tool_use_id 를 붙인다, /login·/Users 는 저장하지 않는다', async () => {
    const sid = `sl-${crypto.randomUUID()}`;
    for (const prompt of ['/commit 메시지', '/login', '/Users/x 봐줘', '/folder-name']) {
      const res = await handleHookHttpRequest(post({ hook_event_name: 'UserPromptSubmit', session_id: sid, cwd: '/repo', prompt }), db);
      expect(res.status).toBe(200);
      await Bun.sleep(2);
    }
    const rows = db.instance.query("SELECT slash_command, tool_use_id, turn_id FROM requests WHERE session_id = ? AND type = 'prompt' ORDER BY timestamp")
      .all(sid) as Array<{ slash_command: string | null; tool_use_id: string | null; turn_id: string | null }>;
    expect(rows.map((r) => r.slash_command)).toEqual(['commit', null, null, 'pretty-name']);
    expect(rows[0].tool_use_id).toBe(`slash:${rows[0].turn_id}`);
  });
});

describe('backfillSlashCommands — 이전 행 채우기', () => {
  const T0 = Date.UTC(2026, 11, 1, 3);
  function seed(): void {
    createSession(db.instance, { id: 's', project_name: 'p', started_at: T0 });
    const prompt = (id: string, ts: number, text: string, turn: string): void => {
      createRequest(db.instance, { id, session_id: 's', timestamp: ts, type: 'prompt', event_type: 'prompt', turn_id: turn, preview: text });
    };
    prompt('p1', T0, '/commit 메시지', 'T1');
    prompt('p2', T0 + 10, '/login', 'T2');
    prompt('p3', T0 + 20, '일반 입력', 'T3');
    // T1 의 루트 도구 호출 — 슬래시 행 아래로 이어 붙는다(037 과 같은 규칙)
    createRequest(db.instance, { id: 'c1', session_id: 's', timestamp: T0 + 5, type: 'tool_call', event_type: 'tool', tool_name: 'Bash', turn_id: 'T1', tool_use_id: 'toolu_1' });
  }
  const row = (id: string) => db.instance.query('SELECT slash_command, tool_use_id, parent_tool_use_id FROM requests WHERE id = ?').get(id) as
    { slash_command: string | null; tool_use_id: string | null; parent_tool_use_id: string | null };

  it('카탈로그에 있는 /이름만 채우고 가상 tool_use_id·자식 연결·일별 집계를 맞춘다', () => {
    seed();
    const r = backfillSlashCommands(db.instance, { key: null });
    expect(r.updated).toBe(1);
    expect(r.done).toBe(true);
    expect(row('p1')).toEqual({ slash_command: 'commit', tool_use_id: 'slash:T1', parent_tool_use_id: null });
    expect(row('p2').slash_command).toBeNull();
    expect(row('p3').slash_command).toBeNull();
    expect(row('c1').parent_tool_use_id).toBe('slash:T1');
    const agg = db.instance.query("SELECT SUM(calls) AS n FROM stats_meta_usage_hourly WHERE kind = 'command' AND name = 'commit'").get() as { n: number };
    expect(agg.n).toBe(1);
  });

  it('한 번 끝나면 다시 훑지 않는다 — 결과가 같다', () => {
    seed();
    backfillSlashCommands(db.instance, { key: null });
    const again = backfillSlashCommands(db.instance, { key: null });
    expect(again.updated).toBe(0);
    expect(again.skipped).toBe(true);
    const agg = db.instance.query("SELECT SUM(calls) AS n FROM stats_meta_usage_hourly WHERE kind = 'command' AND name = 'commit'").get() as { n: number };
    expect(agg.n).toBe(1);
  });

  it('예전 규칙으로 끝난 곳도 다시 훑어, 폴더 이름으로 부른 것을 그 문서의 이름으로 채운다', () => {
    seed();
    setMetadata(db.instance, 'backfill.slash_command.v1.done', '1');
    createRequest(db.instance, { id: 'p4', session_id: 's', timestamp: T0 + 30, type: 'prompt', event_type: 'prompt', turn_id: 'T4', preview: '/folder-name' });
    backfillSlashCommands(db.instance, { key: null });
    expect(row('p4').slash_command).toBe('pretty-name');
  });

  it('언제부터 이름을 아는지: 끝나기 전에는 모르고, 읽지 못한 요청이 있으면 그 뒤부터다', () => {
    seed();
    expect(slashNamesKnownFrom(db.instance)).toBe(Infinity);
    backfillSlashCommands(db.instance, { key: null });
    const known = slashNamesKnownFrom(db.instance);
    expect(Math.abs(known - getRetentionCutoffTs())).toBeLessThan(60_000);

    db.instance.query("DELETE FROM metadata WHERE key LIKE 'backfill.slash_command.%'").run();
    createRequest(db.instance, { id: 'p5', session_id: 's', timestamp: NOW - 1_000, type: 'prompt', event_type: 'prompt', turn_id: 'T5', preview: 'AAAA' });
    db.instance.query("UPDATE requests SET preview_algo = 'aes256gcm' WHERE id = 'p5'").run();
    backfillSlashCommands(db.instance, { key: null });
    expect(slashNamesKnownFrom(db.instance)).toBe(NOW - 999);
  });

  it('조금씩 나눠 채워도 같은 때의 요청을 빠뜨리거나 두 번 보지 않는다', () => {
    seed();
    for (const id of ['q3', 'q1', 'q4', 'q2']) {
      createRequest(db.instance, { id, session_id: 's', timestamp: T0 + 40, type: 'prompt', event_type: 'prompt', turn_id: id, preview: '/commit' });
    }
    let scanned = 0;
    for (let r = backfillSlashCommands(db.instance, { key: null, batchSize: 2, maxBatches: 1 }); ; r = backfillSlashCommands(db.instance, { key: null, batchSize: 2, maxBatches: 1 })) {
      scanned += r.scanned;
      if (r.done) break;
    }
    expect(scanned).toBe(7);
    expect(['q1', 'q2', 'q3', 'q4'].map((id) => row(id).slash_command)).toEqual(['commit', 'commit', 'commit', 'commit']);
  });

  it('채우는 사이 다른 연결이 저장해도 멈추지 않는다. 지난 30일을 채우는 Worker 가 같은 때 저장한다', () => {
    seed();
    const other = new Database(TEST_DB_PATH);
    const real = db.instance.query.bind(db.instance);
    const query = spyOn(db.instance, 'query').mockImplementation(((sql: string) => {
      if (db.instance.inTransaction) {
        try { other.run("INSERT OR REPLACE INTO metadata (key, value) VALUES ('sample', '1')"); } catch { /* 채우기가 먼저 잡았다 */ }
      }
      return real(sql);
    }) as typeof db.instance.query);
    try {
      expect(backfillSlashCommands(db.instance, { key: null }).done).toBe(true);
    } finally {
      query.mockRestore();
      other.close();
    }
    expect(row('p1').slash_command).toBe('commit');
  });

  it('쓰기 잠금을 기다리다 지면 30초 뒤에 이어서 끝까지 채운다', () => {
    seed();
    db.instance.run('PRAGMA busy_timeout = 1');
    const other = new Database(TEST_DB_PATH);
    const waits: Array<{ run: () => void; ms: number }> = [];
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms: number) => { waits.push({ run, ms }); return { unref() {} }; }) as unknown as typeof setTimeout);
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      startSlashCommandBackfill(db.instance, null, () => true);
      other.run('BEGIN IMMEDIATE');
      waits.shift()!.run();
      other.run('COMMIT');
      expect(waits.map((w) => w.ms)).toEqual([30_000]); // 한 번 질 때마다 메인이 5초를 기다렸으니 곧바로 다시 하지 않는다
      for (let next = waits.shift(); next; next = waits.shift()) next.run();
    } finally {
      timer.mockRestore();
      warn.mockRestore();
      other.close();
    }
    expect(row('p1').slash_command).toBe('commit');
    expect(slashNamesKnownFrom(db.instance)).toBeLessThan(Infinity);
  });

  it('묶음을 고를 때 남은 요청을 모두 읽어 정렬하지 않는다. 메인 스레드에서 돌아 그만큼 훅이 멈춘다', () => {
    seed();
    const query = spyOn(db.instance, 'query');
    backfillSlashCommands(db.instance, { key: null });
    const next = query.mock.calls.map(([sql]) => sql).find((sql) => sql.includes('LIMIT') && sql.includes('preview_algo'))!;
    query.mockRestore();
    const plan = (db.instance.query(`EXPLAIN QUERY PLAN ${next}`).all(...Array(next.split('?').length - 1).fill(0)) as Array<{ detail: string }>).map((r) => r.detail);
    expect(plan[0]).toMatch(/^SEARCH requests USING INDEX idx_requests_type \(type=\? AND timestamp>\?\)$/);
    expect(plan).not.toContain('USE TEMP B-TREE FOR ORDER BY'); // 같은 때끼리만 정렬하는 것(LAST TERM)은 된다
  });
});

describe('확장(UserPromptExpansion)이 준 폴더 이름', () => {
  it('그 문서의 이름으로 단다', () => {
    createSession(db.instance, { id: 'x', project_name: 'p', started_at: NOW });
    createRequest(db.instance, { id: 'e1', session_id: 'x', timestamp: NOW, type: 'prompt', event_type: 'prompt', turn_id: 'X1', preview: '/folder-name' });
    linkExpansionToPrompt(db.instance, 'x', { expansion_type: 'slash_command', command_name: 'folder-name', command_args: '', prompt: '/folder-name' }, NOW);
    expect(db.instance.query("SELECT slash_command AS n FROM requests WHERE id = 'e1'").get()).toEqual({ n: 'pretty-name' });
  });
});
