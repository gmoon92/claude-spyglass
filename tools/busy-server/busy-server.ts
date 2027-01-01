/**
 * busy-server.ts — 지어낸 기록으로 앱 화면을 띄우고, 쓰는 중인 것처럼 새 기록을 계속 더한다. CPU 와 움직임을 잴 때 쓴다
 *
 *   bun run --cwd packages/web build 뒤에
 *   bun tools/busy-server/busy-server.ts <포트> [quiet | normal | burst]
 *   curl 'http://127.0.0.1:<포트>/done?talk=2'   그 대화가 파일을 고치고 방금 끝난 것으로 한다(꽃잎)
 *
 * WEB_DIST 로 다른 빌드의 화면을 줄 수 있다. 고치기 전과 뒤를 나란히 잴 때 쓴다.
 * 기록은 메모리에만 있다. 쓰는 사람의 기록은 읽지 않는다.
 * 새 기록은 제품처럼 normalizeRequest 를 지나 알린다. 그냥 보내면 창이 말없이 버려서, 화면이 다시 읽지 않는데도 CPU 가 낮게 나온다.
 */
import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { apiRouter } from '../../packages/server/src/api';
import { normalizeRequest } from '../../packages/server/src/domain/request-normalizer';
import { broadcastNewRequest, sseRouter } from '../../packages/server/src/sse';
import { createRequest, createSession, runMigrations, type Request as Row } from '../../packages/storage/src/index';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const DIST = process.env.WEB_DIST ?? join(import.meta.dir, '../../packages/web/dist');
const NAMES = ['상품 목록에 사진 넣기', '매출 표를 분기별로 나누기', '검색 결과 화면 만들기', '가입 안내 글 줄이기', '할인 계산 바로잡기', '배송 조회 고치기'];
const RUNNING = 3;

/**
 * quiet: 도는 대화도 새 기록도 없다.
 * normal: 대화 셋이 저마다 12초에 한 단계(답 몇 초와 도구 몇 초), 한 단계에 도구 둘. 2만은 컨텍스트 15만을 캐시로 읽은 값(0.1배)에 답 1천(5배)을 더한 것.
 * burst: 대화 셋이 4초마다 돌아가며 20만. 그래프가 매번 크게 움직인다.
 */
export const CASES = { quiet: null, normal: { used: 20_000, tools: 2 }, burst: { used: 200_000, tools: 1 } } as const;
export type Case = keyof typeof CASES;
const STEP_MS = 4_000;
const TOOL_MS = 1_500;

/** 지어낸 열이레. 부를 때마다 같은 기록이다. */
export function makeDays(db: Database, which: Case, now = Date.now()) {
  let n = 0;
  let seed = 7;
  const random = (): number => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  const call = (talk: number, at: number, used: number, more: Partial<Row> = {}): string => {
    const id = `c${n++}`;
    createRequest(db, { id, session_id: `s${talk}`, timestamp: at, type: 'tool_call', event_type: 'tool', tool_name: 'Edit', api_request_id: `m${id}`, model: 'claude-opus-5-6', tokens_input: used, tokens_output: 0, tokens_total: used, ...more });
    return id;
  };
  const event = (type: string, talk: number, at: number, payload: object = {}): void => {
    db.run('INSERT INTO claude_events (event_id, event_type, session_id, timestamp, payload) VALUES (?, ?, ?, ?, ?)', [`e${n++}`, type, `s${talk}`, at, JSON.stringify(payload)]);
  };
  const ask = (talk: number, at: number): string => {
    const turn = `t${n++}`;
    createRequest(db, { id: `p${turn}`, session_id: `s${talk}`, timestamp: at, type: 'prompt', event_type: 'prompt', turn_id: turn, preview: NAMES[talk], prompt_origin: 'human' });
    event('UserPromptSubmit', talk, at);
    return turn;
  };
  /** 제품의 훅과 같은 모양으로 알린다. */
  const tell = (id: string): void => {
    broadcastNewRequest(normalizeRequest(db.query('SELECT * FROM requests WHERE id = ?').get(id) as Row), { session_total_tokens: 0 });
  };

  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const until = now - (which === 'quiet' ? 90 : 2) * MIN;
  db.transaction(() => {
    NAMES.forEach((_, i) => createSession(db, { id: `s${i}`, project_name: i % 2 ? '가짜 상점' : '가짜 보고서', started_at: now - 20 * DAY }));
    for (let day = 16; day >= 0; day--) for (let hour = 8; hour < 23; hour++) for (let k = 0; k < 6; k++) {
      const at = midnight - day * DAY + hour * HOUR + k * 10 * MIN + Math.floor(random() * 9 * MIN);
      if (at > until) continue;
      const talk = Math.floor(random() * NAMES.length);
      if (k === 0) ask(talk, at - MIN / 2);
      call(talk, at, Math.floor(random() * 900_000));
      if (k === 4) event('Stop', talk, at + MIN / 3);
    }
    if (which !== 'quiet') for (let talk = 0; talk < RUNNING; talk++) ask(talk, now - MIN / 3);
  })();

  let turnOf = 0;
  return {
    /** 대화 하나가 한 단계 나아간다. */
    step(): void {
      const load = CASES[which];
      if (!load) return;
      const talk = turnOf++ % RUNNING;
      const tool = (used: number): void => {
        const at = Date.now();
        const id = call(talk, at, used);
        event('PostToolUse', talk, at, { tool_name: 'Edit' });
        tell(id);
      };
      tool(load.used);
      for (let k = 1; k < load.tools; k++) setTimeout(tool, k * TOOL_MS, 0);
    },
    /** 대화 하나가 파일을 고치고 방금 끝났다. */
    done(talk: number): void {
      const at = Date.now();
      const id = call(talk, at - 1_000, 1_000, { turn_id: ask(talk, at - 3_000), tool_detail: '/work/shop/list.ts' });
      event('Stop', talk, at);
      tell(id);
    },
  };
}

export function serve(port: number, which: Case) {
  const db = new Database(':memory:');
  runMigrations(db);
  const days = makeDays(db, which);
  const timer = setInterval(() => days.step(), STEP_MS);
  const server = Bun.serve({
    hostname: '127.0.0.1', port, idleTimeout: 0,
    async fetch(req) {
      const { pathname, searchParams } = new URL(req.url);
      if (pathname === '/events') return sseRouter(req);
      if (pathname === '/done') { days.done(Number(searchParams.get('talk') ?? 0) % NAMES.length); return Response.json({ success: true }); }
      if (pathname.startsWith('/api/')) return (await apiRouter(req, db)) ?? new Response('', { status: 404 });
      const file = normalize(join(DIST, pathname));
      return new Response(Bun.file(pathname !== '/' && file.startsWith(DIST) && existsSync(file) ? file : join(DIST, 'index.html')));
    },
  });
  return { days, url: server.url.origin, stop: () => { clearInterval(timer); return server.stop(true); } };
}

if (import.meta.main) {
  const [port, which = 'normal'] = process.argv.slice(2);
  if (!Number(port) || !(which in CASES)) { console.error(`쓰는 법: bun tools/busy-server/busy-server.ts <포트> [${Object.keys(CASES).join(' | ')}]`); process.exit(1); }
  console.log(`${serve(Number(port), which as Case).url}/today (${which})`);
}
