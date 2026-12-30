/**
 * 프록시가 구독 한도 응답 헤더(anthropic-ratelimit-unified-*)를 proxy_requests.rate_limit_json 에 남기는지 — 끝에서 끝까지.
 *
 * 가짜 upstream(Bun.serve)이 실제 캡처(2026-12-10, Claude Code 2.1.341 → haiku 1건)와 같은 헤더 세트를 돌려준다.
 * 조직 ID 는 가짜 값이다. handleProxy 를 그대로 불러 스트리밍·비스트리밍 두 경로를 모두 본다.
 *
 * 규칙(proxy/audit-headers.ts rateLimitColumnValue):
 *   - unified-* 헤더가 있으면 접두를 뗀 이름 → 원문 값 JSON.
 *   - /v1/messages 2xx 응답인데 헤더가 없으면 '{}' — "응답은 받았는데 한도 정보가 없다"(API 키 등).
 *   - 그 밖(count_tokens·오류 응답에 헤더 없음)은 NULL — 판단 근거가 아니다.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unlinkSync } from 'node:fs';
import { SpyglassDatabase, createRequest, createSession } from '@spyglass/storage';

const CAPTURED_UNIFIED_HEADERS: Record<string, string> = {
  'anthropic-ratelimit-unified-5h-reset': '1796926200',
  'anthropic-ratelimit-unified-5h-status': 'allowed',
  'anthropic-ratelimit-unified-5h-utilization': '0.45',
  'anthropic-ratelimit-unified-7d-reset': '1797048000',
  'anthropic-ratelimit-unified-7d-status': 'allowed_warning',
  'anthropic-ratelimit-unified-7d-surpassed-threshold': '0.75',
  'anthropic-ratelimit-unified-7d-utilization': '0.99',
  'anthropic-ratelimit-unified-fallback-percentage': '0.5',
  'anthropic-ratelimit-unified-overage-disabled-reason': 'org_level_disabled',
  'anthropic-ratelimit-unified-overage-status': 'rejected',
  'anthropic-ratelimit-unified-representative-claim': 'seven_day',
  'anthropic-ratelimit-unified-reset': '1797048000',
  'anthropic-ratelimit-unified-status': 'allowed_warning',
};

const FAKE_ORG = 'org-fake-0000';
const SUFFIX = `${Date.now()}-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
const TEST_DB_PATH = join(tmpdir(), `spyglass-rate-limit-persist-${SUFFIX}.db`);

type Mode = 'json' | 'sse' | 'json-no-limits' | 'error-no-limits';
let mode: Mode = 'json';
let upstream: ReturnType<typeof Bun.serve>;
let db: SpyglassDatabase;
let handleProxy: (req: Request, url: URL, db: import('bun:sqlite').Database) => Promise<Response>;
const savedUpstream = process.env.ANTHROPIC_UPSTREAM_URL;

const MESSAGE = {
  id: 'msg_fake', type: 'message', role: 'assistant', model: 'claude-haiku-5-5',
  content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn',
  usage: { input_tokens: 3, output_tokens: 1 },
};

function sseBody(): string {
  const ev = (type: string, data: unknown) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  return [
    ev('message_start', { type: 'message_start', message: { ...MESSAGE, content: [], stop_reason: null } }),
    ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
    ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } }),
    ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }),
    ev('message_stop', { type: 'message_stop' }),
  ].join('');
}

beforeAll(async () => {
  upstream = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch() {
      const common = { 'anthropic-organization-id': FAKE_ORG, 'request-id': 'req_fake' };
      if (mode === 'sse') {
        return new Response(sseBody(), { headers: { ...common, ...CAPTURED_UNIFIED_HEADERS, 'content-type': 'text/event-stream' } });
      }
      if (mode === 'json-no-limits') {
        return new Response(JSON.stringify(MESSAGE), { headers: { ...common, 'content-type': 'application/json' } });
      }
      if (mode === 'error-no-limits') {
        return new Response(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'busy' } }),
          { status: 529, headers: { ...common, 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify(MESSAGE), { headers: { ...common, ...CAPTURED_UNIFIED_HEADERS, 'content-type': 'application/json' } });
    },
  });
  // upstream.ts 는 요청마다 ANTHROPIC_UPSTREAM_URL 을 읽는다(다른 테스트가 먼저 모듈을 불러와도 이 값이 쓰인다).
  process.env.ANTHROPIC_UPSTREAM_URL = `http://127.0.0.1:${upstream.port}`;
  ({ handleProxy } = await import('../handler'));
  db = new SpyglassDatabase({ dbPath: TEST_DB_PATH, autoInit: true });
});

afterAll(() => {
  // 요청마다 읽으므로 되돌려 둔다 — 같은 프로세스의 뒤 테스트가 멈춘 가짜 upstream 으로 보내지 않게.
  if (savedUpstream === undefined) delete process.env.ANTHROPIC_UPSTREAM_URL;
  else process.env.ANTHROPIC_UPSTREAM_URL = savedUpstream;
  upstream?.stop(true);
  db?.close();
  for (const f of [TEST_DB_PATH, `${TEST_DB_PATH}-wal`, `${TEST_DB_PATH}-shm`]) {
    try { unlinkSync(f); } catch { /* 없으면 무시 */ }
  }
});

async function send(m: Mode, path = '/v1/messages?beta=true'): Promise<string | null | undefined> {
  mode = m;
  const before = new Set(db.instance.query('SELECT id FROM proxy_requests').all().map((r) => (r as { id: string }).id));
  const url = new URL(`http://127.0.0.1:45999${path}`);
  const body = JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 8, stream: m === 'sse', messages: [{ role: 'user', content: 'hi' }] });
  const res = await handleProxy(new Request(url, { method: 'POST', body, headers: { 'content-type': 'application/json' } }), url, db.instance);
  await res.text(); // 스트리밍은 본문을 다 읽어야 저장이 끝난다
  for (let i = 0; i < 100; i++) {
    const rows = db.instance.query('SELECT id, rate_limit_json FROM proxy_requests').all() as { id: string; rate_limit_json: string | null }[];
    const fresh = rows.find((r) => !before.has(r.id));
    if (fresh) return fresh.rate_limit_json;
    await Bun.sleep(20);
  }
  return undefined; // 행이 안 생김
}

describe('프록시 → proxy_requests.rate_limit_json', () => {
  it('비스트리밍 응답의 unified-* 헤더를 접두를 뗀 이름으로 저장한다', async () => {
    const saved = await send('json');
    expect(saved).toBeTruthy();
    const parsed = JSON.parse(saved as string);
    expect(parsed['5h-utilization']).toBe('0.45');
    expect(parsed['7d-utilization']).toBe('0.99');
    expect(parsed['7d-reset']).toBe('1797048000');
    expect(parsed['representative-claim']).toBe('seven_day');
    expect(Object.keys(parsed)).toHaveLength(Object.keys(CAPTURED_UNIFIED_HEADERS).length);
    // 조직 ID 는 이 컬럼에 섞지 않는다(anthropic_org_id 컬럼 몫)
    expect(saved).not.toContain(FAKE_ORG);
  });

  it('스트리밍 응답도 같은 값을 저장한다', async () => {
    const saved = await send('sse');
    expect(JSON.parse(saved as string)['5h-status']).toBe('allowed');
  });

  it('/v1/messages 2xx 인데 한도 헤더가 없으면 빈 객체로 "정보 없음" 을 남긴다', async () => {
    expect(await send('json-no-limits')).toBe('{}');
  });

  it('count_tokens 나 헤더 없는 오류 응답은 NULL — 마지막 관측을 덮지 않는다', async () => {
    expect(await send('json-no-limits', '/v1/messages/count_tokens')).toBeNull();
    expect(await send('error-no-limits')).toBeNull();
  });
});

describe('프록시 → 예약 표시가 붙은 요청이 온 턴', () => {
  it('짧은 예약 글로 저장된 프롬프트를 예약 실행으로 고친다 — 표시가 없으면 그대로 사람', async () => {
    const at = Date.now();
    const source = () => db.instance.query("SELECT prompt_origin o, prompt_instruction i FROM requests WHERE id = 'cron-prompt'").get();
    const call = async (userAgent: string): Promise<void> => {
      mode = 'json';
      const count = () => (db.instance.query("SELECT COUNT(*) n FROM proxy_requests WHERE session_id = 'cron-s'").get() as { n: number }).n;
      const before = count();
      const url = new URL('http://127.0.0.1:45999/v1/messages');
      const res = await handleProxy(new Request(url, {
        method: 'POST', body: JSON.stringify({ model: 'claude-haiku-5-5', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] }),
        headers: { 'content-type': 'application/json', 'x-claude-code-session-id': 'cron-s', 'user-agent': userAgent },
      }), url, db.instance);
      await res.text();
      for (let i = 0; i < 100 && count() === before; i++) await Bun.sleep(20);
      expect(count()).toBe(before + 1);
    };
    createSession(db.instance, { id: 'cron-s', project_name: 'demo-app', started_at: at });
    createRequest(db.instance, {
      id: 'cron-reg', session_id: 'cron-s', timestamp: at - 60_000, type: 'tool_call', event_type: 'tool', tool_name: 'CronCreate',
      payload: JSON.stringify({ tool_input: { prompt: '계속' } }),
    });
    createRequest(db.instance, { id: 'cron-prompt', session_id: 'cron-s', turn_id: 'cron-s-T1', timestamp: at, type: 'prompt', event_type: 'prompt', preview: '계속', prompt_origin: 'human' });
    await call('claude-cli/2.1.0 (external, cli)');
    expect(source()).toEqual({ o: 'human', i: null });
    await call('claude-cli/2.1.0 (external, cli, workload/cron)');
    expect(source()).toEqual({ o: 'auto', i: 'scheduled' });
  });
});
