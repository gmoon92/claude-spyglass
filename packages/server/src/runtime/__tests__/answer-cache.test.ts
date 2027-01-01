/** 집계의 마지막 답(answer-cache·last-answers) — 언제 다시 세고, 언제 마지막 답을 주고, 언제 버리는지. 조회 실행기는 답을 테스트가 주는 가짜다. */
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resetEncryptionRuntime } from '@spyglass/storage';
import { withLastAnswers, type CachedReadRunner } from '../answer-cache';
import { toResponse, type ReadRunner, type Reply } from '../read-runner';

const url = (path: string) => new URL(`http://127.0.0.1:45277${path}`);
const json = async (r: Response | Promise<Response>) => (await (await r).json()) as Record<string, unknown>;

let dir: string;
let file: string;
let cache: CachedReadRunner;
/** 실행기에 맡긴 조회 — 답을 기다리는 것. */
let asked: Array<{ path: string; settle: (r: Reply) => void }>;
/** 메인 연결이 쓴 행 수 — 늘리면 기록이 생긴 것이다. */
let written: number;
let at: number;

const open = (version = '1') => {
  asked = [];
  const read = (u: URL): Promise<Reply> => {
    const { promise, resolve } = Promise.withResolvers<Reply>();
    asked.push({ path: u.pathname + u.search, settle: resolve });
    return promise;
  };
  const reader: ReadRunner = { read, get: async (u) => toResponse(await read(u)), statusFacts: () => Promise.reject(new Error('unused')), alertFacts: () => Promise.reject(new Error('unused')), stop() {} };
  cache = withLastAnswers(reader, { dbPath: join(dir, 't.db'), version, changeCount: () => written });
};
const answer = (data: string, ms = 0) => asked.shift()!.settle({ status: 200, ms, body: new TextEncoder().encode(JSON.stringify({ success: true, data })).buffer as ArrayBuffer });
/** 한 번 세어 답을 들고 있게 한다. */
const hold = async (path: string, data: string, ms = 0) => {
  const r = cache.get(url(path));
  answer(data, ms);
  await r;
};
const later = (ms: number) => setSystemTime(new Date(at + ms));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'spyglass-answers-'));
  file = join(dir, 'state/last-answers.json');
  written = 0;
  at = new Date(2026, 5, 10, 12).getTime();
  later(0);
  open();
});
afterEach(() => { cache.stop(); rmSync(dir, { recursive: true, force: true }); setSystemTime(); });

describe('마지막 답', () => {
  it('처음 묻는 조회는 라우트가 만든 본문 그대로다', async () => {
    const r = cache.get(url('/api/dashboard'));
    answer('v');
    expect(await json(r)).toEqual({ success: true, data: 'v' });
  });

  it('세션 하나를 세는 조회는 들고 있지 않는다 — 세션마다 답이 쌓인다', async () => {
    for (const path of ['/api/sessions/s1/summary', '/api/friction?session_id=s1&from=0&turns=1', '/api/sessions/s1/turns?payload=0&reminders=new&since_version=']) {
      await hold(path, 'old');
      const again = cache.get(url(path));
      answer('new');
      expect(await json(again)).toEqual({ success: true, data: 'new' });
    }
  });

  it('기록이 늘지 않았으면 1분 안에는 다시 세지 않는다', async () => {
    await hold('/api/dashboard', 'old', 40);
    later(59_000);
    expect(await json(cache.get(url('/api/dashboard')))).toEqual({ computed_at: at, compute_ms: 40, success: true, data: 'old' });
    expect(asked.length).toBe(0);
    later(60_000);
    const next = cache.get(url('/api/dashboard'));
    answer('new');
    expect(await json(next)).toEqual({ success: true, data: 'new' });
  });

  it('기록이 늘었고 계산이 늦으면 마지막 답을 먼저 주고, 끝난 새 답은 다음 요청이 받는다', async () => {
    await hold('/api/dashboard', 'old');
    written++;
    later(30_000);
    expect(await json(cache.get(url('/api/dashboard')))).toEqual({ status: 'stale', computed_at: at, compute_ms: 0, retry_after_ms: 1000, success: true, data: 'old' });
    expect(asked.length).toBe(1);
    // 아직 도는 동안 다시 물어도 새로 맡기지 않는다.
    await cache.get(url('/api/dashboard'));
    expect(asked.length).toBe(1);
    answer('new', 7);
    await Bun.sleep(0);
    expect(await json(cache.get(url('/api/dashboard')))).toEqual({ computed_at: at + 30_000, compute_ms: 7, success: true, data: 'new' });
  });

  it('기록이 계속 늘어도 계산 시간의 20배를 쉬고 다시 센다 — 되묻는 화면이 계산을 끝없이 부르지 못한다', async () => {
    await hold('/api/dashboard', 'old', 500);
    written++;
    later(4_000);
    expect(await json(cache.get(url('/api/dashboard')))).toEqual({ status: 'stale', computed_at: at, compute_ms: 500, retry_after_ms: 6_000, success: true, data: 'old' });
    expect(asked.length).toBe(0);
    later(10_000);
    const next = cache.get(url('/api/dashboard'));
    answer('new');
    expect(await json(next)).toEqual({ success: true, data: 'new' });
  });

  it('도는 계산에 붙었는데 그 사이 기록이 늘었으면 새 값이 따로 있다고 알린다', async () => {
    const first = cache.get(url('/api/dashboard'));
    written++;
    const second = cache.get(url('/api/dashboard'));
    answer('v', 9);
    expect(await json(first)).toEqual({ success: true, data: 'v' });
    expect(await json(second)).toEqual({ status: 'stale', computed_at: at, compute_ms: 9, retry_after_ms: 1000, success: true, data: 'v' });
  });

  it('기간마다 따로 든다 — 밀린 「최근 7일」은 같은 것, 다른 기간·프로젝트·하루 지난 답은 다른 것', async () => {
    const week = (now: number) => `/api/dashboard?from=${now - 7 * 86_400_000}&to=${now}`;
    const day = (now: number) => `/api/dashboard?from=${now - 86_400_000}&to=${now}`;
    await hold(week(at), '7일');
    await hold(day(at), '하루');
    later(20_000);
    expect(await json(cache.get(url(week(at + 20_000))))).toMatchObject({ data: '7일' });
    expect(await json(cache.get(url(day(at + 20_000))))).toMatchObject({ data: '하루' });
    const waits = [cache.get(url(`${week(at + 20_000)}&project=x`))];
    later(86_400_001);
    waits.push(cache.get(url(week(at + 86_400_001))));
    expect(asked.length).toBe(2);
    answer('x');
    answer('x');
    for (const r of waits) expect(await json(r)).toEqual({ success: true, data: 'x' });
  });

  it.each(['/api/usage/today', '/api/friction/week'])('자정을 넘기면 어제 센 「오늘」·「지난주」를 주지 않는다 — %s', async (path) => {
    const midnight = new Date(at).setHours(24, 0, 0, 0);
    setSystemTime(new Date(midnight - 1_000));
    await hold(path, 'yesterday');
    setSystemTime(new Date(midnight + 1_000));
    const r = cache.get(url(path));
    answer('today');
    expect(await json(r)).toEqual({ success: true, data: 'today' });
  });

  it('목록은 들고 있지 않는다', async () => {
    await hold('/api/sessions', 'a');
    const r = cache.get(url('/api/sessions'));
    answer('b');
    expect(await json(r)).toEqual({ success: true, data: 'b' });
  });

  it('읽지 못하면 마지막 답을 주고, 다시 물을 간격은 실행기가 말한 대로다. 마지막 답이 없으면 503', async () => {
    await hold('/api/dashboard', 'old');
    written++;
    const r = cache.get(url('/api/dashboard'));
    asked.shift()!.settle({ error: 'boom', retryAfterMs: 8_000 });
    expect(await json(r)).toMatchObject({ status: 'stale', retry_after_ms: 8_000, data: 'old' });
    const none = cache.get(url('/api/usage/today'));
    asked.shift()!.settle({ error: 'boom', retryAfterMs: 8_000 });
    expect((await none).status).toBe(503);
    // 하루가 지난 답은 없는 것과 같다.
    later(86_400_001);
    const tooOld = cache.get(url('/api/dashboard'));
    asked.shift()!.settle({ error: 'boom', retryAfterMs: 8_000 });
    expect((await tooOld).status).toBe(503);
  });

  it('미리 세어 둔 답을 홈의 첫 요청이 받는다 — 하나씩 세고, 맨 뒤의 하루 그림은 읽기만 하고 남기지 않는다', async () => {
    const midnight = new Date(at).setHours(0, 0, 0, 0);
    const warmed = cache.warm();
    for (let i = 0; i < 7; i++) {
      expect(asked.length).toBe(1);
      answer(`v${i}`);
      await Bun.sleep(0);
    }
    expect(asked.map((a) => a.path)).toEqual(['/api/picture/day?range=day']);
    answer('그림의 글');
    await warmed;
    later(5_000);
    expect(await json(cache.get(url(`/api/home/summary?today=${midnight}`)))).toMatchObject({ computed_at: at, data: 'v0' });
    expect(await json(cache.get(url(`/api/stats/cache?from=${midnight}&to=${at + 5_000}`)))).toMatchObject({ computed_at: at, data: 'v3' });
    expect(await json(cache.get(url('/api/repeats')))).toMatchObject({ computed_at: at, data: 'v6' });
    const day = cache.get(url('/api/picture/day?range=day'));
    answer('새 그림');
    expect(await json(day)).toEqual({ success: true, data: '새 그림' });
    cache.stop();
    expect(readFileSync(file, 'utf8')).not.toContain('그림의 글');
  });
});

describe('파일', () => {
  it('다시 켜면 마지막 답을 바로 주고 새로 센다. 버전이 바뀌었으면 쓰지 않는다', async () => {
    await hold('/api/dashboard', '어제 저녁', 40);
    cache.stop();
    expect(statSync(file).mode & 0o777).toBe(0o600);
    later(10 * 3_600_000);
    open();
    expect(await json(cache.get(url('/api/dashboard')))).toEqual({ status: 'stale', computed_at: at, retry_after_ms: 1000, success: true, data: '어제 저녁' });
    expect(asked.length).toBe(1);
    open('2');
    const r = cache.get(url('/api/dashboard'));
    answer('new');
    expect(await json(r)).toEqual({ success: true, data: 'new' });
  });

  it('기록을 정리하면 파일까지 지운다 — 정리 전에 시작한 계산의 답도 남기지 않는다', async () => {
    await hold('/api/requests/top', '지운 프롬프트');
    cache.stop();
    expect(readFileSync(file, 'utf8')).toContain('지운 프롬프트');
    open();
    const r = cache.get(url('/api/requests/top?limit=3'));
    cache.forget();
    expect(existsSync(file)).toBe(false);
    answer('지운 프롬프트');
    await r;
    cache.stop();
    expect(existsSync(file)).toBe(false);
  });

  it('암호화를 켜면 평문 파일을 만들지 않고, 켜기 전에 남긴 파일도 지운다', async () => {
    await hold('/api/requests/top', '암호문이어야 할 글');
    cache.stop();
    expect(existsSync(file)).toBe(true);
    process.env.SPYGLASS_ENCRYPTION = '1';
    process.env.SPYGLASS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    resetEncryptionRuntime();
    try {
      open();
      expect(existsSync(file)).toBe(false);
      await hold('/api/requests/top', '암호문이어야 할 글');
      cache.stop();
      expect(existsSync(file)).toBe(false);
    } finally {
      delete process.env.SPYGLASS_ENCRYPTION;
      delete process.env.SPYGLASS_ENCRYPTION_KEY;
      resetEncryptionRuntime();
    }
  });
});
