/**
 * tools/readme-shots/record/clock.ts — 시험 서버의 시계를 기록의 지금으로 옮기고, 바깥으로 나가는 요청을 막는다
 *
 * 언제 찍어도 같은 날 한낮이고 언어마다 수가 같다. 옮길 만큼은 SHOTS_CLOCK 파일에 있고, 찍기 바로 앞에 shoot.ts 가 고쳐 적는다.
 * shoot.ts 가 bun --preload 로 얹으므로 제품 코드에는 이 길이 없다.
 * Worker 는 preload 를 물려받지 않아 띄울 때마다 얹어 준다.
 */
import { readFileSync } from 'node:fs';

const REREAD_MS = 100;
const RealDate = Date;
const read = (): number => Number(readFileSync(process.env.SHOTS_CLOCK!, 'utf8')) || 0;
let shift = read();
// 적는 도중에 읽으면 빈 글이다. 그때는 앞의 값을 쓴다.
setInterval(() => { shift = read() || shift; }, REREAD_MS).unref();
const now = (): number => RealDate.now() + shift;

globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, self) => Reflect.construct(target, args.length === 0 ? [now()] : args, self),
  apply: () => new RealDate(now()).toString(),
  get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
});

const RealWorker = globalThis.Worker;
globalThis.Worker = new Proxy(RealWorker, {
  construct: (target, [spec, options]: [string | URL, WorkerOptions?]) => new target(spec, { ...options, preload: [import.meta.path] }),
});

const realFetch = globalThis.fetch;
const HERE = new Set(['127.0.0.1', 'localhost']);
globalThis.fetch = Object.assign(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  return HERE.has(url.hostname) ? realFetch(input, init) : new Response('readme-shots: no network', { status: 503 });
}, { preconnect: realFetch.preconnect });
