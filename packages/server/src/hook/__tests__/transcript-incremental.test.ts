/**
 * 대화 기록을 늘어난 부분만 읽는 새 구현이 파일 전체를 읽던 옛 구현과 같은 결과를 내는지 비교한다.
 *
 * 배경: 훅마다 기록 전체(최대 수백 MB)를 다시 읽고 모든 응답을 INSERT OR IGNORE 해서, 여러 세션이 겹치면 서버가 멈췄다.
 * 방법: 아래 legacy* 는 바꾸기 전 코드 그대로다. 같은 파일을 옛 방식은 DB 하나에, 새 방식은 다른 DB 에 넣고 행을 비교한다.
 *
 * 격리: 고유 임시 DB·임시 기록 + afterEach 삭제.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime, spyOn } from 'bun:test';
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, truncateSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { Database } from 'bun:sqlite';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { SpyglassDatabase } from '@spyglass/storage';
import { eventsCollectHandler } from '../../events';
import { syncAssistantTexts } from '../assistant-text-sync';
import { handleHookHttpRequest } from '../http-entry';
import { persistAssistantTextResponses } from '../persist';
import { extractSubagentToolCalls, parseTranscript, resolveSubagentTranscriptPath, type AssistantTextEntry } from '../transcript';

const SESSION = 'session-incremental';
const PROJECT = 'proj-incremental';
const BASE_TS = Date.now() - 60 * 60 * 1000;
const MB = 1024 * 1024;

// ── 바꾸기 전 구현 ───────────────────────────────────────────────

function legacyLines(path: string): string[] {
  return readFileSync(path, 'utf-8').split('\n').filter((l) => l.trim());
}

function legacyTextEntries(path: string): AssistantTextEntry[] {
  const result: AssistantTextEntry[] = [];
  for (const line of legacyLines(path)) {
    let entry: any;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type !== 'assistant' || !entry.message?.id || !Array.isArray(entry.message.content)) continue;
    const { message } = entry;
    const text = message.content.filter((c: any) => c.type === 'text' && typeof c.text === 'string').map((c: any) => c.text).join('\n').trim();
    if (!text) continue;
    const usage = message.usage ?? {};
    result.push({
      messageId: message.id, text, timestampMs: Date.parse(entry.timestamp), model: message.model ?? '', version: entry.version ?? null,
      tokensInput: usage.input_tokens ?? 0, tokensOutput: usage.output_tokens ?? 0,
      cacheCreationTokens: usage.cache_creation_input_tokens ?? 0, cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    });
  }
  return result;
}

function legacyToolUseMessageId(lines: string[], from: number, toolUseId: string): string | undefined {
  for (let i = from; i >= 0; i--) {
    if (!lines[i].includes(toolUseId)) continue;
    try {
      const entry = JSON.parse(lines[i]);
      if (entry.type !== 'assistant') continue;
      if (Array.isArray(entry.message?.content) && entry.message.content.some((c: any) => c?.type === 'tool_use' && c.id === toolUseId)) {
        return typeof entry.message.id === 'string' ? entry.message.id : undefined;
      }
    } catch { /* 깨진 줄 */ }
  }
  return undefined;
}

/** [input, output, cacheCreation, cacheRead, model, messageId, error] */
type UsageSummary = [number | null, number | null, number | null, number | null, string, string | undefined, string | undefined];

function legacyUsage(path: string, toolUseId?: string): UsageSummary {
  const failed = (error: string, model = ''): UsageSummary => [null, null, null, null, model, undefined, error];
  let lines: string[];
  try { lines = legacyLines(path); } catch { return failed('NOT_FOUND'); }
  for (let i = lines.length - 1; i >= 0; i--) {
    let entry: any;
    try {
      entry = JSON.parse(lines[i]);
      if (entry.type !== 'assistant' || !entry.message) continue;
    } catch { return failed('PARSE_ERROR'); }
    const { id, model = '', usage } = entry.message;
    if (!usage) return failed('NO_USAGE', model);
    const messageId = id && toolUseId && legacyToolUseMessageId(lines, i, toolUseId) === id ? id : undefined;
    return [usage.input_tokens ?? 0, usage.output_tokens ?? 0, usage.cache_creation_input_tokens ?? 0, usage.cache_read_input_tokens ?? 0, model, messageId, undefined];
  }
  return failed('NOT_FOUND');
}

function currentUsage(path: string, toolUseId?: string): UsageSummary {
  const u = parseTranscript(path, toolUseId);
  return [u.inputTokens.value, u.outputTokens.value, u.cacheCreationTokens.value, u.cacheReadTokens.value, u.model, u.messageId, u.inputTokens.error];
}

// ── 기록 만들기 ──────────────────────────────────────────────────

let clock = BASE_TS;

/** 실제 기록처럼 줄마다 다른 uuid·시각 뒤에, 세션 안에서 늘 같은 값이 200바이트 넘게 이어진다. */
function lineTail(): Record<string, unknown> {
  return {
    uuid: randomUUID(), timestamp: new Date(clock).toISOString(), effort: 'high', perTurnEffort: 'high', session_id: SESSION, userType: 'external',
    entrypoint: 'cli', cwd: '/home/dev/projects/sample-app.worktrees/feature-branch', sessionId: SESSION, version: '2.1.300', gitBranch: 'feature/sample',
  };
}

function assistant(id: string, block: Record<string, unknown>, outputTokens = 10): string {
  clock += 1000;
  return JSON.stringify({
    type: 'assistant',
    message: {
      id, model: 'claude-opus-5-6', role: 'assistant', content: [block],
      usage: { input_tokens: 2, output_tokens: outputTokens, cache_creation_input_tokens: 30, cache_read_input_tokens: 4000 },
    },
    ...lineTail(),
  }) + '\n';
}
const text = (id: string, body = `응답 ${id}`) => assistant(id, { type: 'text', text: body }, body.length);
const toolUse = (id: string, toolUseId: string, name = 'Read') => assistant(id, { type: 'tool_use', id: toolUseId, name, input: { file_path: '/한글' } });
/** tool_result 도 "assistant"·"text" 라는 말을 담을 수 있다. */
const toolResult = (bytes = 50) => JSON.stringify({
  type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: [{ type: 'text', text: '가'.repeat(Math.ceil(bytes / 3)) + '"type":"assistant"' }] }] },
  ...lineTail(),
}) + '\n';

/** 도구 호출이 이어지는 큰 기록. 응답 count 개, 한 개마다 약 bytesPerTurn. */
function longTranscript(count: number, bytesPerTurn: number): string {
  let out = '';
  for (let i = 0; i < count; i++) out += text(`msg_${i}`) + toolUse(`msg_${i}`, `tu_${i}`) + toolResult(bytesPerTurn);
  return out;
}

// ── 비교 ─────────────────────────────────────────────────────────

describe('대화 기록 늘어난 부분만 읽기 — 옛 구현과 같은 결과', () => {
  /** 스키마를 만들어 둔 빈 DB. 테스트마다 마이그레이션을 다시 돌리지 않고 이 파일을 복사한다. */
  let templateDir: string;
  let dir: string;
  let path: string;
  let legacyDb: SpyglassDatabase;
  let db: SpyglassDatabase;

  beforeAll(() => {
    templateDir = mkdtempSync(join(tmpdir(), 'spyglass-incremental-template-'));
    const template = new SpyglassDatabase({ dbPath: join(templateDir, 'template.db'), autoInit: true });
    template.instance.run('PRAGMA wal_checkpoint(TRUNCATE)');
    template.close();
  }, 60_000);

  afterAll(() => rmSync(templateDir, { recursive: true, force: true }));

  beforeEach(() => {
    clock = BASE_TS;
    dir = mkdtempSync(join(tmpdir(), 'spyglass-incremental-'));
    path = join(dir, `${SESSION}.jsonl`);
    legacyDb = openDb('legacy.db');
    db = openDb('current.db');
  });

  afterEach(() => {
    setSystemTime();
    legacyDb.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function openDb(name: string): SpyglassDatabase {
    copyFileSync(join(templateDir, 'template.db'), join(dir, name));
    const opened = new SpyglassDatabase({ dbPath: join(dir, name), autoInit: true });
    opened.instance.run('INSERT INTO sessions (id, project_name, started_at) VALUES (?, ?, ?)', [SESSION, PROJECT, BASE_TS]);
    // 턴 3개 — 응답 시각으로 turn_id 가 갈린다
    [0, 5_000, 20_000].forEach((offset, i) => opened.instance.run(
      `INSERT INTO requests (id, session_id, timestamp, type, turn_id) VALUES (?, ?, ?, 'prompt', ?)`,
      [`prompt-${i}`, SESSION, BASE_TS + offset, `${SESSION}-T${i + 1}`],
    ));
    return opened;
  }

  const context = { sessionId: SESSION, turnId: `${SESSION}-T3`, projectName: PROJECT };

  /** 저장된 응답 행 전체 + 본문 */
  function responses(target: SpyglassDatabase): Array<Record<string, unknown>> {
    return target.instance.query(`
      SELECT r.*, p.payload FROM requests r LEFT JOIN request_payloads p ON p.request_id = r.id
      WHERE r.type = 'response' ORDER BY r.id
    `).all().map(({ created_at: _createdAt, ...row }: any) => row);
  }

  /** 훅 하나가 온 것처럼 두 구현을 돌리고 결과를 비교한다. */
  function hookArrives(toolUseId?: string): void {
    const entries = legacyTextEntries(path);
    persistAssistantTextResponses(legacyDb.instance, entries, context);
    expect(syncAssistantTexts(db.instance, path, context)).toBe(entries.at(-1)?.messageId ?? null);
    expect(currentUsage(path, toolUseId)).toEqual(legacyUsage(path, toolUseId));
  }

  async function backlogSaved(): Promise<void> {
    const expected = responses(legacyDb).length;
    for (let i = 0; i < 1000 && responses(db).length < expected; i++) await Bun.sleep(5);
  }

  function expectSameRows(): void {
    expect(responses(db)).toEqual(responses(legacyDb));
  }

  it('줄이 덧붙을 때마다 같다', () => {
    const steps = [
      toolResult(), text('msg_a'), toolUse('msg_a', 'tu_a') + toolResult(), toolUse('msg_b', 'tu_b1') + toolResult() + toolUse('msg_b', 'tu_b2'),
      '\n  \n' + text('msg_c', '여러 줄\n응답 🙂') + text('msg_c', '같은 id 의 둘째 텍스트'), toolResult(3 * MB), text('msg_d'),
    ];
    writeFileSync(path, '');
    for (const step of steps) {
      appendFileSync(path, step);
      for (const toolUseId of [undefined, 'tu_a', 'tu_b1', 'tu_b2', 'tu_missing']) hookArrives(toolUseId);
      expectSameRows();
    }
    expect(new Set(responses(db).map((r) => r.turn_id)).size).toBeGreaterThan(1);
    expect(responses(db)).toHaveLength(3);
  });

  it('쓰다 만 마지막 줄은 한글 글자 중간에서 끊겨도 다음에 이어 읽는다', () => {
    const line = Buffer.from(text('msg_cut', '한글 응답입니다'));
    const cuts = [10, line.indexOf('글') + 1, line.length - 1, line.length];
    writeFileSync(path, text('msg_before'));
    let written = 0;
    for (const cut of cuts) {
      appendFileSync(path, line.subarray(written, cut));
      written = cut;
      hookArrives();
      expectSameRows();
    }
    appendFileSync(path, text('msg_after'));
    hookArrives();
    expectSameRows();
    expect(responses(db)).toHaveLength(3);
  });

  it('한글이 읽기 조각 경계에 걸려도 본문이 같다', async () => {
    // 끝에서 64KB, 앞에서 1MB 지점이 3바이트 글자의 어느 바이트에 걸려도 보도록 1바이트씩 민다.
    for (const shift of [0, 1, 2]) {
      writeFileSync(path, ' '.repeat(shift) + text(`msg_front_${shift}`, '가'.repeat(MB)) + text(`msg_back_${shift}`, '나'.repeat(50_000)));
      hookArrives();
      await backlogSaved();
      expectSameRows();
    }
    expect(responses(db)).toHaveLength(6);
  });

  it('파일이 줄어들거나 다른 파일로 바뀌면 처음부터 읽는다', () => {
    writeFileSync(path, text('msg_1') + text('msg_2') + text('msg_3'));
    hookArrives();

    truncateSync(path, Buffer.byteLength(text('msg_1')));
    hookArrives();
    appendFileSync(path, text('msg_after_truncate'));
    hookArrives();
    expectSameRows();

    const replacement = join(dir, 'replacement.jsonl');
    writeFileSync(replacement, text('msg_new_1') + toolResult(5000) + text('msg_new_2'));
    renameSync(replacement, path);
    hookArrives();
    expectSameRows();

  });

  it('같은 ino 에 다시 쓴 기록은 줄 경계와 줄 꼬리가 같아도 처음부터 읽는다', () => {
    const before = text('msg_old_1') + text('msg_old_2');
    writeFileSync(path, before);
    hookArrives();

    const rewritten = text('msg_new_1') + text('msg_new_2');
    // 앞 기록과 길이·꼬리 200바이트가 같다 — 크기·ino·짧은 꼬리로는 구분되지 않는다
    expect(Buffer.byteLength(rewritten)).toBe(Buffer.byteLength(before));
    expect(rewritten.slice(-200)).toBe(before.slice(-200));
    writeFileSync(path, rewritten + text('msg_new_3'));
    hookArrives();
    expectSameRows();
    expect(responses(db)).toHaveLength(5);
  });

  it('깨진 줄과 usage 없는 줄의 오류 표시도 같다', () => {
    const noUsage = JSON.stringify({ type: 'assistant', message: { id: 'msg_x', model: 'claude-opus-5-6', content: [] } }) + '\n';
    for (const content of ['', toolResult(), text('msg_ok') + '{"type":"assistant", BROKEN\n', noUsage, text('msg_ok') + 'null\n']) {
      writeFileSync(path, content);
      expect(currentUsage(path)).toEqual(legacyUsage(path));
    }
    expect(currentUsage(join(dir, 'missing.jsonl'))).toEqual(legacyUsage(join(dir, 'missing.jsonl')));
  });

  describe('처음 보는 큰 파일', () => {
    it('끝부분은 바로, 앞부분은 나눠서 끝까지 저장한다', async () => {
      writeFileSync(path, longTranscript(60, 100_000));
      hookArrives('tu_59');
      const savedAtOnce = responses(db).length;
      expect(savedAtOnce).toBeGreaterThan(0);
      expect(savedAtOnce).toBeLessThan(60);

      // 앞부분을 읽는 도중에 온 훅도 새 줄을 저장한다
      appendFileSync(path, text('msg_during'));
      hookArrives();
      expect(responses(db).map((r) => r.api_request_id)).toContain('msg_during');

      await backlogSaved();
      expectSameRows();
      expect(responses(db)).toHaveLength(61);
    });

    it('한 응답의 텍스트가 경계 양쪽에 있어도 먼저 나온 텍스트를 남긴다', async () => {
      // 끝에서 1MB 지점이 msg_split 의 두 텍스트 사이에 온다
      writeFileSync(path, longTranscript(12, 200_000)
        + text('msg_split', '먼저 나온 텍스트') + toolResult(600_000) + text('msg_split', '나중 텍스트') + toolResult(600_000) + text('msg_last'));
      hookArrives();
      await backlogSaved();
      expectSameRows();
      expect(responses(db).find((r) => r.api_request_id === 'msg_split')!.preview).toBe('먼저 나온 텍스트');
    });

    it('저장이 느리면 한 걸음을 줄 단위로 일찍 끊고, 끊은 줄부터 이어 간다', async () => {
      // 저장 한 번이 한 걸음의 시간 한도를 넘게 만든다
      db.instance.run('CREATE TABLE nums AS WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 2000) SELECT n FROM c');
      db.instance.run(`CREATE TRIGGER slow_save AFTER INSERT ON requests WHEN NEW.type = 'response'
        BEGIN SELECT COUNT(*) FROM nums a, nums b WHERE a.n + b.n > 0; END`);
      const savedPerStep: number[] = [];
      let watching = true; // 남의 타이머도 여기로 온다. 이 시험이 끝난 뒤에 도는 것은 닫힌 DB 를 세지 않는다
      const realSetTimeout = globalThis.setTimeout;
      const timer = spyOn(globalThis, 'setTimeout').mockImplementation(((step: () => void, ms: number) => realSetTimeout(() => {
        if (!watching) { step(); return; }
        const before = responses(db).length;
        step();
        savedPerStep.push(responses(db).length - before);
      }, ms)) as typeof setTimeout);
      try {
        writeFileSync(path, longTranscript(20, 100_000));
        hookArrives();
        await backlogSaved();
      } finally {
        watching = false;
        timer.mockRestore();
      }
      expect(savedPerStep.length).toBeGreaterThan(5);
      expect(Math.max(...savedPerStep)).toBe(1);
      expectSameRows();
    }, 60_000);

    it('Stop 이 처음 읽어도 대체 행을 만들지 않는다', async () => {
      writeFileSync(path, longTranscript(30, 100_000) + text('msg_final', '마쳤습니다.'));
      const res = await eventsCollectHandler(new Request('http://localhost/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hook_event_name: 'Stop', session_id: SESSION, cwd: '/tmp/proj', transcript_path: path, last_assistant_message: '마쳤습니다.' }),
      }), db.instance);
      expect(res.status).toBe(200);
      persistAssistantTextResponses(legacyDb.instance, legacyTextEntries(path), context);
      await backlogSaved();
      expectSameRows();
      expect(responses(db).every((r) => r.source === 'transcript-assistant-text')).toBe(true);
    });
  });

  describe('INSERT', () => {
    /** 응답 행 INSERT 시도를 id 별로 센다. BEFORE 트리거는 OR IGNORE 로 버려지는 시도에도 돈다. */
    function countAttempts(): () => number[] {
      db.instance.run('CREATE TABLE insert_attempts (id TEXT)');
      db.instance.run(`CREATE TRIGGER count_attempts BEFORE INSERT ON requests WHEN NEW.type = 'response'
        BEGIN INSERT INTO insert_attempts VALUES (NEW.id); END`);
      return () => (db.instance.query('SELECT COUNT(*) AS n FROM insert_attempts GROUP BY id').all() as Array<{ n: number }>).map((r) => r.n);
    }

    it('이미 저장한 응답은 다시 넣지 않는다 — 파일을 처음부터 다시 읽어도', () => {
      const attempts = countAttempts();
      writeFileSync(path, text('msg_1') + text('msg_2'));
      for (let i = 0; i < 5; i++) hookArrives();
      expect(attempts()).toEqual([1, 1]);

      // 서버를 다시 켠 것과 같은 상황 — 같은 내용이 새 ino 로 온다
      writeFileSync(join(dir, 'copy.jsonl'), readFileSync(path));
      renameSync(join(dir, 'copy.jsonl'), path);
      hookArrives();
      expect(attempts()).toEqual([1, 1]);
    });

    /** id 의 저장을 막고, 막힌 횟수를 센다. */
    function rejectSave(messageId: string): { attempts: () => number; allow: () => void } {
      const errors = spyOn(console, 'error').mockImplementation(() => {});
      const attempts = () => errors.mock.calls.filter(([message]) => String(message).includes('Failed to insert')).length;
      restore.push(() => errors.mockRestore());
      db.instance.run(`CREATE TRIGGER reject BEFORE INSERT ON requests WHEN NEW.id = 'resp-msg-${messageId}'
        BEGIN SELECT RAISE(ABORT, 'rejected'); END`);
      return { attempts, allow: () => db.instance.run('DROP TRIGGER reject') };
    }
    const restore: Array<() => void> = [];
    afterEach(() => restore.splice(0).forEach((undo) => undo()));

    /** 타이머를 손으로 돌린다 — 1시간 뒤의 다시 시도도 기다리지 않고 본다. */
    function manualTimers() {
      const timers = new Map<object, { at: number; run: () => void; blocksExit: boolean }>();
      const set = spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms: number) => {
        const handle = { unref: () => { timers.get(handle)!.blocksExit = false; } };
        timers.set(handle, { at: Date.now() + ms, run, blocksExit: true });
        return handle;
      }) as unknown as typeof setTimeout);
      const clear = spyOn(globalThis, 'clearTimeout').mockImplementation(((handle: object) => { timers.delete(handle); }) as unknown as typeof clearTimeout);
      restore.push(() => { set.mockRestore(); clear.mockRestore(); });
      setSystemTime(new Date());
      return {
        waiting: () => [...timers.values()],
        advance(ms: number): void {
          const until = Date.now() + ms;
          for (;;) {
            const [handle, timer] = [...timers].sort((x, y) => x[1].at - y[1].at)[0] ?? [];
            if (!handle || timer!.at > until) break;
            timers.delete(handle);
            setSystemTime(new Date(Math.max(timer!.at, Date.now())));
            timer!.run();
          }
          setSystemTime(new Date(until));
        },
      };
    }
    const HOUR = 3_600_000;

    it('실패한 줄만 남기고 나머지를 저장하며, 실패한 줄은 훅이 더 오지 않아도 다시 넣는다', () => {
      const timers = manualTimers();
      const { attempts, allow } = rejectSave('msg_2');
      writeFileSync(path, text('msg_1') + text('msg_2') + text('msg_3'));
      hookArrives();
      expect(responses(db).map((r) => r.api_request_id)).toEqual(['msg_1', 'msg_3']);

      // 간격이 지나기 전에는 다른 훅이 와도 다시 시도하지 않는다
      timers.advance(900);
      hookArrives();
      expect(attempts()).toBe(1);

      allow();
      timers.advance(200);
      expectSameRows();
      expect(responses(db)).toHaveLength(3);
      expect(timers.waiting()).toHaveLength(0);
    });

    it('큰 파일의 앞부분에 계속 실패하는 줄이 있어도 앞부분을 끝까지 저장한다', () => {
      const timers = manualTimers();
      const { allow } = rejectSave('msg_3');
      writeFileSync(path, longTranscript(60, 100_000));
      hookArrives();
      timers.advance(5_000);
      expect(responses(db)).toHaveLength(59);
      expect(responses(db).map((r) => r.api_request_id)).not.toContain('msg_3');

      allow();
      timers.advance(HOUR);
      expectSameRows();
    });

    it('계속 실패하는 줄은 여섯 번 시도한 뒤 그만둔다', () => {
      const timers = manualTimers();
      const { attempts } = rejectSave('msg_2');
      writeFileSync(path, text('msg_1') + text('msg_2'));
      hookArrives();
      const attemptsAfter = [900, 200, 10_000, 60_000, 600_000, HOUR, 10 * HOUR].map((ms) => {
        timers.advance(ms);
        return attempts();
      });
      expect(attemptsAfter).toEqual([1, 2, 3, 4, 5, 6, 6]);
      expect(timers.waiting()).toHaveLength(0);

      // 그만둔 뒤에도 새 응답은 저장한다
      appendFileSync(path, text('msg_3'));
      hookArrives();
      expect(responses(db).map((r) => r.api_request_id)).toEqual(['msg_1', 'msg_3']);
    });

    it('다시 시도할 때 파일 열기가 거부돼도 훅 없이 이어서 시도한다', () => {
      const timers = manualTimers();
      const { allow } = rejectSave('msg_1');
      writeFileSync(path, text('msg_1'));
      hookArrives();
      allow();
      chmodSync(path, 0);
      timers.advance(1_100);
      expect(responses(db)).toHaveLength(0);
      chmodSync(path, 0o600);
      timers.advance(HOUR);
      expectSameRows();
      expect(responses(db)).toHaveLength(1);
      expect(timers.waiting()).toHaveLength(0);
    });

    it('파일 열기가 계속 거부되면 정한 횟수에서, 파일이 없어졌으면 바로 그만둔다', () => {
      const timers = manualTimers();
      const { allow } = rejectSave('msg_1');
      writeFileSync(path, text('msg_1'));
      hookArrives();
      chmodSync(path, 0);
      timers.advance(5 * HOUR);
      expect(timers.waiting()).toHaveLength(0);

      chmodSync(path, 0o600);
      appendFileSync(path, text('msg_2'));
      allow();
      rejectSave('msg_3');
      appendFileSync(path, text('msg_3'));
      hookArrives();
      expect(timers.waiting()).toHaveLength(1);
      rmSync(path);
      timers.advance(1_100);
      expect(timers.waiting()).toHaveLength(0);
    });

    describe('다른 프로세스가 DB 를 잠갔을 때', () => {
      /** 실제로 잠근다. 기다리는 시간만 5초에서 1ms 로 줄인다. */
      function lockDb(): { attempts: () => number; unlock: () => void } {
        db.instance.run('PRAGMA busy_timeout = 1');
        const other = new Database(join(dir, 'current.db'));
        other.run('BEGIN IMMEDIATE');
        const errors = spyOn(console, 'error').mockImplementation(() => {});
        restore.push(() => { errors.mockRestore(); other.close(); });
        return { attempts: () => errors.mock.calls.length, unlock: () => { other.run('COMMIT'); } };
      }

      it('훅은 한 줄만 시도하고, 나머지는 잠금이 풀린 뒤 타이머가 저장한다', () => {
        const timers = manualTimers();
        writeFileSync(path, ['msg_1', 'msg_2', 'msg_3', 'msg_4'].map((id) => text(id)).join(''));
        const { attempts, unlock } = lockDb();
        hookArrives(); // 마지막 응답 id 는 그대로 돌려준다
        expect(attempts()).toBe(1);
        unlock();
        timers.advance(2_000);
        expectSameRows();
        expect(responses(db)).toHaveLength(4);
        expect(timers.waiting()).toHaveLength(0);
      });

      it('타이머가 또 잠금을 만나도 순서를 지킨다 — 한 응답의 먼저 나온 글이 남는다', () => {
        const timers = manualTimers();
        writeFileSync(path, text('msg_1', '먼저 나온 글') + text('msg_1', '나중 글') + text('msg_2'));
        const { attempts, unlock } = lockDb();
        hookArrives();
        timers.advance(1_100);
        expect(attempts()).toBe(2);
        unlock();
        timers.advance(HOUR);
        expectSameRows();
        expect(responses(db)).toHaveLength(2);
      });

      it('밀린 앞부분을 넣는 동안 여러 번 잠겨도, 나아가고 있으면 그만두지 않는다', () => {
        const timers = manualTimers();
        writeFileSync(path, longTranscript(24, 100_000));
        hookArrives();
        const saved = () => responses(db).length;
        const expected = responses(legacyDb).length;
        expect(expected - saved()).toBeGreaterThan(8);
        // 한 걸음에 한 줄씩만 나아가게 한다
        let now = 0;
        const clockSpy = spyOn(performance, 'now').mockImplementation(() => (now += 10));
        restore.push(() => clockSpy.mockRestore());
        const { attempts, unlock } = lockDb();
        unlock();
        const other = new Database(join(dir, 'current.db'));
        restore.push(() => other.close());
        const stepUntil = (done: () => boolean) => { for (let ms = 0; ms < 3_000 && !done(); ms += 4) timers.advance(4); };
        for (let i = 0; i < 40 && saved() < expected; i++) {
          const [triedBefore, savedBefore] = [attempts(), saved()];
          other.run('BEGIN IMMEDIATE');
          stepUntil(() => attempts() > triedBefore);
          other.run('COMMIT');
          stepUntil(() => saved() > savedBefore);
        }
        expect(attempts()).toBeGreaterThan(6);
        expectSameRows();
      });

      it('하루 동안 잠겨 있어도 포기하지 않고, 풀리면 1분 안에 저장한다', () => {
        const timers = manualTimers();
        writeFileSync(path, text('msg_1') + text('msg_2'));
        const { unlock } = lockDb();
        hookArrives();
        timers.advance(24 * HOUR);
        unlock();
        timers.advance(61_000);
        expectSameRows();
        expect(responses(db)).toHaveLength(2);
      });

      it('여러 파일이 밀려 있어도 1초에 한 번만 시도한다', () => {
        const timers = manualTimers();
        const paths = ['a', 'b', 'c', 'd'].map((name) => join(dir, `${name}.jsonl`));
        paths.forEach((file, i) => writeFileSync(file, text(`msg_${i}`)));
        const { attempts, unlock } = lockDb();
        for (const file of paths) syncAssistantTexts(db.instance, file, context);
        const before = attempts();
        timers.advance(1_100);
        expect(attempts()).toBe(before + 1);
        unlock();
        timers.advance(HOUR);
        expect(responses(db)).toHaveLength(4);
      });
    });

    it('여러 파일이 실패해도 타이머는 하나이고, 서버 정지를 붙잡지 않는다', () => {
      const timers = manualTimers();
      const { allow } = rejectSave('msg_bad');
      for (const name of ['a', 'b', 'c']) {
        const file = join(dir, `${name}.jsonl`);
        writeFileSync(file, text(`msg_${name}`) + text('msg_bad'));
        syncAssistantTexts(db.instance, file, context);
      }
      expect(timers.waiting().map((timer) => timer.blocksExit)).toEqual([false]);
      timers.advance(1_100);
      expect(timers.waiting().map((timer) => timer.blocksExit)).toEqual([false]);

      allow();
      timers.advance(HOUR);
      expect(responses(db).map((r) => r.api_request_id)).toEqual(['msg_a', 'msg_b', 'msg_bad', 'msg_c']);
      expect(timers.waiting()).toHaveLength(0);
    });

    it('계속 실패하는 줄이 많아도 다른 세션의 밀린 앞부분을 막지 않는다', () => {
      const timers = manualTimers();
      const errors = spyOn(console, 'error').mockImplementation(() => {});
      restore.push(() => errors.mockRestore());
      db.instance.run(`CREATE TRIGGER reject_bad BEFORE INSERT ON requests WHEN NEW.id LIKE 'resp-msg-bad_%' BEGIN SELECT RAISE(ABORT, 'rejected'); END`);
      const bad = join(dir, 'bad.jsonl');
      writeFileSync(bad, Array.from({ length: 100 }, (_, i) => text(`bad_${i}`)).join(''));
      syncAssistantTexts(db.instance, bad, context);
      timers.advance(1_000); // 실패한 줄이 모두 다시 시도할 때가 됐다

      writeFileSync(path, longTranscript(60, 100_000));
      hookArrives();
      timers.advance(5_000);
      expectSameRows();
      expect(responses(db)).toHaveLength(60);

      db.instance.run('DROP TRIGGER reject_bad');
      timers.advance(HOUR);
      expect(responses(db)).toHaveLength(160);
      expect(timers.waiting()).toHaveLength(0);
    });

    describe('디스크가 모자랄 때', () => {
      /** 실제 SQLITE_FULL 을 낸다 — DB 가 지금 크기에서 더 자라지 못하게 한다. */
      function fillDisk(): { attempts: () => number; free: () => void } {
        db.instance.run('CREATE TABLE filler (data BLOB)');
        db.instance.run('PRAGMA max_page_count = 1');
        for (const bytes of [4000, 100, 1]) {
          try { for (;;) db.instance.run('INSERT INTO filler VALUES (zeroblob(?))', [bytes]); } catch { /* 가득 찼다 */ }
        }
        const errors = spyOn(console, 'error').mockImplementation(() => {});
        restore.push(() => errors.mockRestore());
        return { attempts: () => errors.mock.calls.length, free: () => { db.instance.run('PRAGMA max_page_count = 1073741823'); } };
      }
      const big = (id: string) => text(id, '가'.repeat(20_000));

      it('줄·파일이 많아도 한 줄씩만 해 보고, 간격을 1분까지 늘린다', () => {
        const timers = manualTimers();
        const { attempts } = fillDisk();
        const other = join(dir, 'other.jsonl');
        for (const file of [path, other]) {
          writeFileSync(file, Array.from({ length: 5 }, (_, i) => big(`msg_${i}`)).join(''));
          syncAssistantTexts(db.instance, file, context);
        }
        const attemptsAfter = [0, 1_100, 10_000, 60_000, 60_000, HOUR].map((ms) => {
          timers.advance(ms);
          return attempts();
        });
        expect(attemptsAfter).toEqual([2, 3, 4, 5, 6, 66]);
      });

      it('하루가 지나도 포기하지 않고, 공간이 생기면 1분 안에 훅 없이 모두 저장한다', () => {
        const timers = manualTimers();
        writeFileSync(path, [0, 1, 2, 3, 4].map((i) => big(`msg_${i}`)).join(''));
        const { free } = fillDisk();
        hookArrives();
        timers.advance(24 * HOUR);
        expect(responses(db)).toHaveLength(0);
        free();
        timers.advance(61_000);
        expectSameRows();
        expect(responses(db)).toHaveLength(5);
        expect(timers.waiting()).toHaveLength(0);
      });

      it('공간이 생긴 뒤 훅이 저장에 성공하면 남은 간격을 기다리지 않는다', () => {
        const timers = manualTimers();
        writeFileSync(path, big('msg_1') + big('msg_2'));
        const { free } = fillDisk();
        hookArrives();
        timers.advance(HOUR);
        free();
        appendFileSync(path, text('msg_3'));
        hookArrives();
        timers.advance(100);
        expectSameRows();
        expect(responses(db)).toHaveLength(3);
      });
    });

    it('본문 저장만 실패하면 응답 행도 남기지 않고, 다시 넣을 때 본문까지 저장한다', () => {
      const timers = manualTimers();
      const { attempts } = rejectSave('any');
      db.instance.run(`CREATE TRIGGER reject_payload BEFORE INSERT ON request_payloads BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
      writeFileSync(path, text('msg_1'));
      hookArrives();
      expect(attempts()).toBe(1);
      expect(responses(db)).toHaveLength(0);

      db.instance.run('DROP TRIGGER reject_payload');
      timers.advance(1_100);
      expect(responses(db)[0].payload).toBeTruthy();
      expectSameRows();
    });
  });

  it('서브에이전트 기록 — 토큰·응답 id 는 서브 기록에서, 자식 도구 목록은 그대로', async () => {
    const subPath = resolveSubagentTranscriptPath(path, SESSION, 'agent1');
    mkdirSync(dirname(subPath), { recursive: true });
    writeFileSync(path, text('msg_main'));
    writeFileSync(subPath, toolUse('msg_sub', 'tu_skill', 'Skill') + toolResult(200_000) + toolUse('msg_sub', 'tu_child') + toolResult());

    const res = await handleHookHttpRequest(new Request('http://localhost/collect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hook_event_name: 'PostToolUse', session_id: SESSION, cwd: '/tmp/proj', transcript_path: path, agent_id: 'agent1',
        tool_name: 'Read', tool_use_id: 'tu_skill', tool_input: { file_path: '/a' }, tool_response: { ok: true },
      }),
    }), db);
    const { request_id } = await res.json() as { request_id: string };
    const row = db.instance.query('SELECT tokens_input, tokens_output, cache_creation_tokens, cache_read_tokens, model, api_request_id FROM requests WHERE id = ?').values(request_id)[0];
    expect(row as unknown).toEqual(legacyUsage(subPath, 'tu_skill').slice(0, 6));
    expect(responses(db).map((r) => r.api_request_id)).toEqual(['msg_main']);

    expect(extractSubagentToolCalls(subPath).map((c) => [c.toolUseId, c.parentToolUseId, c.tokensOutput]))
      .toEqual([['tu_skill', null, 10], ['tu_child', 'tu_skill', 10]]);
  });
});
