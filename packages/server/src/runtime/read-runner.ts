/**
 * runtime/read-runner.ts — 화면 조회를 Worker 에 맡기는 실행기 (5.3.2)
 *
 * 책임:
 *  - 조회를 세 Worker 에 나눈다: 집계(HEAVY — 대시보드·사용량·통계·지표, 하다 만 일, 줄일 수 있는 사용량, 그리고 세션 하나를 처음부터 세는 isSessionDeep),
 *    세션 전체를 처음 받는 조회(isWholeSession)와 상태·「지금」(NOW_CARD)·사용량 한도(LIMITS), 나머지(목록·세션 상세·홈 요약·하루 그림). 집계나 큰 세션이
 *    길어도 목록과 홈, 다른 세션의 턴은 기다리지 않는다. 한도는 이미 도는 세션 전체 조회가 끝난 뒤에 돌고, 「지금」은 그동안 목록 줄로 간다. 셋째 Worker 는 처음 쓸 때 — 켠 뒤 첫 상태 조회에서 — 띄운다.
 *  - 세션 전체를 준 판 번호 표(domain/turn-versions.ts)는 답보다 먼저 목록 줄로 옮긴다 — 그 뒤 바뀐 턴은 목록 줄이 고른다.
 *  - 줄의 차례는 상태·알림 → 방금 누른 세션(isPressing, 나중에 누른 것부터)과 「지금」 → 나머지(온 차례)다.
 *  - 겹친 조회를 묶는다. 아직 시작하지 않은 같은 조회에 붙고, 그 조회는 가장 나중 요청의 기간으로 읽는다. 도는 조회에는 붙지 않는다 —
 *    새 기록 신호를 받고 다시 읽는 요청이, 그 기록 전에 시작한 결과를 받지 않게. 그래서 같은 조회는 도는 것 하나, 기다리는 것 하나를 넘지 않는다.
 *  - 물은 화면이 모두 떠난(signal) 조회는 시작하기 전이면 줄에서 뺀다. 이미 도는 것은 끝까지 돈다.
 *  - Worker 가 죽거나 뜨지 못하면 걸린 조회를 503 으로 끝내고, 다음 조회 때 다시 띄운다. 메인 스레드에서 대신 읽지 않는다 —
 *    그러면 디스크가 느릴 때 모든 세션이 다시 멈춘다.
 *
 * 호출 흐름: lifecycle startServer → createReadRunner → setReadRunner / api.ts·routes/status.ts → getReadRunner()
 */
import { jsonResponse } from '../routes/_shared';
import type { AlertFacts } from '../alerts/facts';
import type { StatusDbFacts } from '../status/db-facts';
import type { TurnTable } from '../domain/turn-versions';
import { runtimeWorkerSpec } from './worker-code';
import type { WorkerSetup } from './read-worker';

/** 새 값을 이만큼 기다린 뒤에는 직전 값을 준다(routes/status.ts). 화면 기준(API 300ms)과 같다. */
export const GRACE_MS = 300;
/** 이어서 실패할 때 다시 띄우는 간격 — 첫 실패 뒤에는 바로 띄운다. */
const RESPAWN_MS = 1_000;
const RESPAWN_MAX_MS = 30_000;
const START_TIMEOUT_MS = 45_000;
/** 줄마다의 SQLite 캐시(KB). 64MB 는 메인 연결(storage schema WAL_MODE_PRAGMAS)과 같다. 세션 전체는 한 번 훑고 말아 작게 둔다. */
const CACHE_KB = 64_000;
const WHOLE_CACHE_KB = 16_000;

/** 첫 화면의 짧은 집계 — 몇 초 걸리는 집계(통계·서브에이전트)를 기다리지 않게 목록 줄에서 돈다. */
const HOME = '/api/home/summary';
/** 집계 줄에서 도는 조회. 끝이 / 면 그 아래 모두. */
const HEAVY = ['/api/dashboard', '/api/usage/today', '/api/usage/top-sessions', '/api/usage/top-asks', '/api/usage/long-talks', '/api/usage/tool-calls', '/api/friction/week', '/api/stats/', '/api/metrics/', '/api/requests/top', '/api/repeats', '/api/instructions/at-start'];
const isHeavy = (path: string): boolean => HEAVY.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p));
/** 누른 것 하나를 처음부터 세는 조회(대화의 요약, 막힌 곳, 「자세히」의 한 일과 대화 길이, 파일의 코드 변경 이력, 호출 하나에 실린 글) — 큰 세션을 디스크에서 처음 읽으면 몇 초 걸린다. 세션마다 달라 마지막 답을 들고 있지 않는다(isAggregate 아님). */
const isSessionDeep = ({ pathname, searchParams }: URL): boolean =>
  /^\/api\/sessions\/[^/]+\/summary$/.test(pathname) || pathname === '/api/talks/did' || pathname === '/api/talks/length' || pathname === '/api/code/file'
  || /^\/api\/proxy-requests\/[^/]+\/sent$/.test(pathname) || (pathname === '/api/friction' && searchParams.has('session_id'));
/** 하다 만 일 — 이레치 기록을 훑는다. 치운 줄이 옛 답으로 다시 보이지 않게 마지막 답을 들고 있지 않는다(isAggregate 아님). */
const LEFT_WORK = '/api/now/left';
/** 훅·도구별 시간과 토큰 — 한 달을 처음 읽으면 1초 안팎 걸린다. 다 모은 뒤에 「모으는 중」인 옛 답을 주지 않게 마지막 답을 들고 있지 않는다(isAggregate 아님). */
const HOOK_TOOLS = '/api/hook-tools';
/** 줄일 수 있는 사용량 — 큰 대화는 몇 초 걸린다. 그 대화의 첫 화면이 기다리는 값이 아니라서 한 일과 길이보다 먼저 서지 않는다(isPressing 아님). */
const SAVINGS = '/api/talks/savings';
/** 반복되는 문제의 목록 — 「오늘」이 `/api/now` 와 함께 묻는데, 큰 문장은 이것을 기다리지 않는다. 손본 줄이 옛 답으로 다시 보이지 않게 마지막 답을 들고 있지 않는다(isAggregate 아님). */
const AGAIN = '/api/again';
/** 세션 전체를 처음 받는 조회 — 가장 큰 세션은 디스크에서 1.5초를 읽는다. 최근 턴(limit)과 바뀐 턴(since_version=번호)은 목록 줄에 남는다. */
const isWholeSession = ({ pathname, searchParams }: URL): boolean =>
  /^\/api\/sessions\/[^/]+\/turns$/.test(pathname) && searchParams.get('payload') === '0'
  && !searchParams.has('limit') && !searchParams.has('since_turn') && !searchParams.get('since_version');
/** 「지금」과 그 곁의 작은 그림 — 짧지만, 켠 직후에는 같은 줄의 하루 그림 뒤에 서면 그만큼 늦다. 셋째 줄에서 한도보다 먼저 돌고, 그 줄이 세션 전체를 읽는 몇 초 동안은 목록 줄에서 돈다. */
const NOW_CARD = ['/api/now', '/api/picture/talk-mini'];
/** 사용량 한도 — 곁의 패널이 첫 화면과 함께 묻는다. 파일 캐시가 비면 0.5초 안팎이라, 하루 그림이 기다리지 않게 셋째 줄에서 돈다. */
const LIMITS = ['/api/usage/limits', '/api/usage/limits/week'];
/** 「이 컴퓨터」에 적을 대화의 이름 — 첫 화면과 함께 묻는데, 셋째 줄에서는 상태와 한도 뒤에 서서 가장 늦다. 마지막 답을 들고 있지 않는다(isAggregate 아님). */
const TALK_NAMES = '/api/this-computer/talks';
/** 누른 세션의 첫 화면이 기다리는 조회 — 최근 턴과 머리의 값. */
const isPressing = (url: URL): boolean =>
  isSessionDeep(url) || (/^\/api\/sessions\/[^/]+\/turns$/.test(url.pathname) && url.searchParams.has('limit'));
/** 마지막 답을 들고 있을 조회(answer-cache.ts). */
export const isAggregate = (path: string): boolean => path === HOME || isHeavy(path);

/** Worker 의 답. ms = 읽는 데 걸린 시간(줄에서 기다린 시간은 빼고). error 면 읽지 못했다. */
export interface Reply { status?: number; body?: ArrayBuffer; ms?: number; facts?: StatusDbFacts; alerts?: AlertFacts; error?: string; retryAfterMs?: number; turnTable?: TurnTable }
/** 줄에서의 차례 — 작은 것부터. 0 과 1 은 나중에 온 것이 먼저다. */
type Rank = 0 | 1 | 2;
interface Job { message: object; rank: Rank; done: Promise<Reply>; settle: (r: Reply) => void; started: boolean }

export interface ReadRunner {
  /** signal 은 물은 쪽이 떠났다는 신호다. 주지 않으면 끝까지 기다리는 것으로 본다. */
  get(url: URL, signal?: AbortSignal): Promise<Response>;
  /** get 과 같지만 응답으로 싸지 않은 Worker 의 답. */
  read(url: URL, signal?: AbortSignal): Promise<Reply>;
  /** /api/status 의 DB 읽기 — 줄 맨 앞에 선다. 읽지 못하면 던진다. */
  statusFacts(now: number): Promise<StatusDbFacts>;
  /** 알림 판정의 DB 읽기 — 줄 맨 앞에 선다. 읽지 못하면 던진다. */
  alertFacts(now: number): Promise<AlertFacts>;
  stop(): void;
}

/** 물은 쪽이 모두 떠난 조회의 답 — 받을 화면이 없다. */
const LEFT: Reply = { error: 'the client left' };

/**
 * Worker 하나와 그 앞의 줄. 조회를 하나씩 맡긴다.
 * @param opts.setup    맡길 때마다 함께 보내는 그 Worker 의 설정.
 * @param opts.lazy     처음 맡길 때 띄운다.
 * @param opts.onReply  답을 돌려주기 전에 부른다.
 */
function createLane(dbPath: string, name: string, opts: { setup: WorkerSetup; lazy?: boolean; onReply?: (r: Reply) => void }) {
  let worker: Worker | null = null;
  let ready = false;
  let starting: object | null = null;
  let stopped = false;
  let failures = 0;
  let retryAt = 0;
  let seq = 0;
  let current: Job | null = null;
  let queue: Job[] = [];
  let startLimit: ReturnType<typeof setTimeout> | undefined;

  /** 503 에 싣는 다시 부를 간격 — 실패가 이어지면 다시 띄우는 간격과 함께 늘어난다. */
  const retryAfterMs = (): number => Math.max(RESPAWN_MS, retryAt - Date.now());
  const failAll = (error: string): void => {
    const jobs = current ? [current, ...queue] : queue;
    current = null;
    queue = [];
    for (const j of jobs) j.settle({ error, retryAfterMs: retryAfterMs() });
  };
  const lose = (error: string): void => {
    clearTimeout(startLimit);
    const waitMs = failures === 0 ? 0 : Math.min(RESPAWN_MAX_MS, RESPAWN_MS * 2 ** (failures - 1));
    failures++;
    retryAt = Date.now() + waitMs;
    console.warn(`[Server] ${name} read worker failed — next start in ${waitMs / 1000}s: ${error}`);
    // 불러오는 중인 Worker 를 terminate 하면 프로세스째 죽을 수 있다(docs-health/worker-runner.ts stop) — 다 불러온 뒤 스스로 닫게 한다.
    if (ready) worker?.terminate();
    else worker?.postMessage({ type: 'close' });
    worker = null;
    starting = null;
    ready = false;
    failAll(error);
  };
  const next = (): void => {
    if (!ready || current || queue.length === 0) return;
    current = queue.shift()!;
    current.started = true;
    worker!.postMessage({ id: ++seq, dbPath, ...opts.setup, ...current.message });
  };
  const attach = (w: Worker): void => {
    worker = w;
    w.onmessage = (event: MessageEvent<{ ready: true } | ({ id: number } & Reply)>) => {
      if (worker !== w) return;
      if ('ready' in event.data) {
        clearTimeout(startLimit);
        ready = true;
        starting = null;
      } else {
        failures = 0;
        const done = current;
        current = null;
        opts.onReply?.(event.data);
        done?.settle(event.data);
      }
      next();
    };
    w.onerror = (event: ErrorEvent) => { if (worker === w) lose(event.message); };
    w.addEventListener('close', () => { if (worker === w) lose('worker exited'); });
    (w as unknown as { unref?: () => void }).unref?.(); // Worker 가 서버 종료를 막지 않게
  };
  const start = (): void => {
    const mine = {};
    starting = mine;
    startLimit = setTimeout(() => lose(`did not start within ${START_TIMEOUT_MS}ms`), START_TIMEOUT_MS);
    startLimit.unref?.();
    runtimeWorkerSpec('read-worker.ts')
      .then((spec) => { if (starting === mine) attach(new Worker(spec)); })
      .catch((err: unknown) => { if (starting === mine) lose(err instanceof Error ? err.message : String(err)); });
  };
  if (!opts.lazy) start();
  const line = (job: Job): void => {
    const at = job.rank === 2 ? -1 : queue.findIndex((j) => j.rank >= job.rank);
    if (at < 0) queue.push(job);
    else queue.splice(at, 0, job);
  };

  return {
    running: (): Job | null => current,
    run(message: object, rank: Rank = 2): Job {
      const { promise, resolve } = Promise.withResolvers<Reply>();
      const job: Job = { message, rank, done: promise, settle: resolve, started: false };
      if (stopped || (!worker && !starting && Date.now() < retryAt)) {
        job.settle({ error: 'read worker is not running', retryAfterMs: retryAfterMs() });
        return job;
      }
      line(job);
      if (!worker && !starting) start();
      next();
      return job;
    },
    /** 기다리는 조회를 또 물었다 — 방금 누른 것처럼 다시 세운다. 온 차례를 지키는 조회는 그대로 둔다. */
    again(job: Job): void {
      if (job.rank === 2 || !queue.includes(job)) return;
      queue = queue.filter((j) => j !== job);
      line(job);
    },
    /** 아직 시작하지 않았으면 줄에서 뺀다. */
    drop(job: Job): void {
      if (!queue.includes(job)) return;
      queue = queue.filter((j) => j !== job);
      job.settle(LEFT);
    },
    /** 조회가 아닌 말을 전한다. 떠 있지 않으면 버린다. */
    tell(message: object): void {
      if (ready) worker?.postMessage({ dbPath, ...opts.setup, ...message });
    },
    stop(): void {
      stopped = true;
      starting = null;
      clearTimeout(startLimit);
      worker?.postMessage({ type: 'close' });
      worker = null;
      failAll('read worker stopped');
    },
  };
}

/** 무엇을 물었나 — 기간을 뺀 나머지(rest)와 기간, 물은 때. */
export interface Asked { rest: string; from: number | null; to: number | null; at: number }

export function ask(url: URL, at: number): Asked {
  const params = new URLSearchParams(url.search);
  const ms = (key: string): number | null => {
    const raw = params.get(key);
    if (!raw || !/^\d+$/.test(raw)) return null;
    params.delete(key);
    return Number(raw);
  };
  const from = ms('from');
  const to = ms('to');
  params.sort();
  // 기간 인자 없이 「오늘」·「지난주」를 세는 조회 — 자정을 넘기면 다른 조회다.
  const day = url.pathname === '/api/usage/today' || url.pathname === '/api/friction/week' ? new Date(at).toDateString() : '';
  return { rest: `${url.pathname}?${params}${day}`, from, to, at };
}

/** 앞의 조회가 뒤의 조회와 같은 것인가. 화면은 「최근 7일」을 from = 지금 − 7일, to = 지금 으로 보내 둘 다 부를 때마다 밀린다. */
export function isSame(a: Asked, b: Asked): boolean {
  const passed = b.at - a.at;
  const moved = (x: number | null, y: number | null): boolean =>
    x === y || (x !== null && y !== null && Math.abs(y - x - passed) < 2_000);
  return a.rest === b.rest && moved(a.from, b.from) && moved(a.to, b.to);
}

const failed = (r: Reply): boolean => r.error !== undefined;
export const toResponse = (r: Reply): Response => (failed(r)
  ? jsonResponse({ success: false, error: r.error, retry_after_ms: r.retryAfterMs }, 503)
  : new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/json' } }));

type Lane = ReturnType<typeof createLane>;
/** 아직 시작하지 않은 조회와 그 줄, 그 답을 기다리는 요청 수. */
interface Waiting { asked: Asked; job: Job; lane: Lane; askers: number }

/** onRead: 화면의 조회마다 그 답을 알린다(graph-start.ts). */
export function createReadRunner(dbPath: string, onRead?: (reading: Promise<Reply>) => void): ReadRunner {
  const heavy = createLane(dbPath, 'aggregate', { setup: { cacheKb: CACHE_KB } });
  const light = createLane(dbPath, 'list', { setup: { cacheKb: CACHE_KB } });
  const whole = createLane(dbPath, 'whole session', {
    setup: { cacheKb: WHOLE_CACHE_KB, movesTurnTable: true },
    lazy: true,
    // 버려지면 다음 새 턴에서 전체를 한 번 더 줄 뿐이다.
    onReply: ({ turnTable }) => { if (turnTable) light.tell({ type: 'turn-table', turnTable }); },
  });
  let waiting: Waiting[] = [];

  const wholeSessions = new WeakSet<Job>();
  let nowLane = whole;
  let nowLeft = 0;
  /** 앞의 「지금」이 끝나지 않았으면 그 줄을 따라간다 — 두 줄에서 함께 돌면 옛 답이 나중에 갈 수 있다. */
  const laneOfNow = (): Lane => {
    const running = whole.running();
    if (nowLeft === 0) nowLane = running && wholeSessions.has(running) ? light : whole;
    return nowLane;
  };
  const laneOf = (url: URL): Lane => {
    const path = url.pathname;
    if (isHeavy(path) || isSessionDeep(url) || [LEFT_WORK, SAVINGS, HOOK_TOOLS, AGAIN, TALK_NAMES].includes(path)) return heavy;
    if (NOW_CARD.includes(path)) return laneOfNow();
    return isWholeSession(url) || LIMITS.includes(path) ? whole : light;
  };

  const read = (url: URL, signal?: AbortSignal): Promise<Reply> => {
    if (signal?.aborted) return Promise.resolve(LEFT);
    const asked = ask(url, Date.now());
    waiting = waiting.filter((w) => !w.job.started);
    const join = (w: Waiting): Promise<Reply> => {
      w.askers += 1;
      signal?.addEventListener('abort', () => {
        w.askers -= 1;
        if (w.askers > 0) return;
        waiting = waiting.filter((other) => other !== w);
        w.lane.drop(w.job);
      }, { once: true });
      return w.job.done;
    };
    const same = waiting.find((w) => isSame(w.asked, asked));
    if (same) {
      same.asked = asked;
      same.job.message = { get: url.href };
      same.lane.again(same.job);
      return join(same);
    }
    const lane = laneOf(url);
    const isNow = NOW_CARD.includes(url.pathname);
    const job = lane.run({ get: url.href }, isPressing(url) || isNow ? 1 : 2);
    if (isWholeSession(url)) wholeSessions.add(job);
    if (isNow) {
      nowLeft += 1;
      void job.done.then(() => { nowLeft -= 1; });
    }
    const added: Waiting = { asked, job, lane, askers: 0 };
    waiting.push(added);
    // 시작하지 못하고 끝나기도 한다(Worker 가 죽음) — 남겨 두면 다음 요청이 그 실패를 받는다.
    void job.done.then(() => { waiting = waiting.filter((w) => w.job !== job); });
    onRead?.(job.done);
    return join(added);
  };

  return {
    read,
    get: async (url, signal) => toResponse(await read(url, signal)),
    async statusFacts(now) {
      const r = await whole.run({ statusAt: now }, 0).done;
      if (!r.facts) throw new Error(r.error ?? 'read worker failed');
      return r.facts;
    },
    async alertFacts(now) {
      const r = await heavy.run({ alertsAt: now }, 0).done;
      if (!r.alerts) throw new Error(r.error ?? 'read worker failed');
      return r.alerts;
    },
    stop(): void {
      heavy.stop();
      light.stop();
      whole.stop();
    },
  };
}

let runner: ReadRunner | null = null;
/** 서버가 띄운 실행기. 없으면(테스트·CLI) 라우트가 그 자리에서 읽는다. */
export const getReadRunner = (): ReadRunner | null => runner;
export function setReadRunner(next: ReadRunner | null): void {
  runner = next;
}
