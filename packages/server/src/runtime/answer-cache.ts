/**
 * runtime/answer-cache.ts — 집계 조회의 마지막 답을 다시 준다 (5.3.2)
 *
 * 조회 실행기(read-runner.ts)를 감싼다. 빼도 화면은 돌아간다 — 그때는 조회마다 새로 센다.
 *  - 기간마다 마지막 답을 따로 들고 있다(파일에도 남긴다 — last-answers.ts). 그 뒤로 기록이 늘지 않았으면 다시 세지 않고 그대로 준다.
 *  - 늘었으면 새로 세되, GRACE_MS 안에 끝나지 않으면 마지막 답을 먼저 준다({ status: 'stale', computed_at, compute_ms, retry_after_ms }).
 *  - 같은 조회를 다시 세기까지 직전 계산 시간의 REST_FACTOR 배를 쉰다 — 화면이 자주 물어도 조회 하나가 CPU 의 5% 를 넘지 않게.
 *  - 목록·세션 상세·상태는 늘 새로 읽는다.
 *
 * 호출 흐름: lifecycle startServer → withLastAnswers(createReadRunner(…)) → setReadRunner · warm / 기록 정리 → forget
 */
import { createAnswerFile, type LastAnswer } from './last-answers';
import { ask, GRACE_MS, isAggregate, isSame, toResponse, type Asked, type ReadRunner, type Reply } from './read-runner';

/** 마지막 답을 받은 화면이 다시 물을 간격. Worker 가 실패하면 다시 띄우는 간격을, 쉬는 중이면 남은 시간을 따른다. */
const RETRY_MS = 1_000;
/** 이보다 오래된 답은 주지 않는다 — 어제 저녁에 끈 앱을 아침에 켜도 바로 보이게 하루. */
const STALE_MAX_MS = 24 * 3_600_000;
/** 기록이 늘지 않았어도 이만큼 지나면 다시 센다 — 「최근 30분」은 시간만 지나도 바뀐다. */
const UNCHANGED_MAX_MS = 60_000;
const REST_FACTOR = 20;
const REST_MAX_MS = 30_000;
const MAX_ANSWERS = 40;
const SAVE_EVERY_MS = 60_000;

/** 미리 세어 둘 집계 — 홈을 열면 바로 부르는 것(기간은 기본값인 「오늘」, web use-home-data.ts·use-top-usage-sessions.ts·usage-insights-api.ts)과 되풀이한 부탁. */
function warmedAggregates(now: number): string[] {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const today = `from=${midnight}&to=${now}`;
  return [
    `/api/home/summary?today=${midnight}`, '/api/usage/today', `/api/usage/top-sessions?limit=3&${today}`,
    `/api/stats/cache?${today}`, `/api/metrics/model-usage?${today}`, `/api/requests/top?limit=3&${today}`,
    '/api/repeats',
  ];
}

/** 「오늘」의 하루 그림(web use-day.ts). 늘 새로 읽는 조회라 답은 쓰지 않고, 디스크에서 처음 읽는 일만 미리 한다. */
const DAY_PICTURE = '/api/picture/day?range=day';

/** 들고 있는 답. changes 는 물은 때의 쓰기 수(changeCount) — 그대로면 그 뒤로 기록이 늘지 않았다. 파일에서 읽은 답은 걸린 시간을 모른다. */
interface Held extends LastAnswer { changes: number; doneAt: number; tookMs: number | null }

/** 마지막 답의 응답 — 본문 맨 앞에 칸을 넣는다(본문을 풀지 않는다). retryAfterMs 가 있으면 새 값이 따로 있다는 뜻이다. */
function lastResponse(a: Pick<Held, 'asked' | 'body' | 'tookMs'>, retryAfterMs: number | null): Response {
  const stale = retryAfterMs === null ? '' : `"status":"stale","retry_after_ms":${retryAfterMs},`;
  const took = a.tookMs === null ? '' : `"compute_ms":${a.tookMs},`;
  const head = new TextEncoder().encode(`{${stale}"computed_at":${a.asked.at},${took}`);
  return new Response(new Blob([head, new Uint8Array(a.body, 1)]), { headers: { 'Content-Type': 'application/json' } });
}

export interface CachedReadRunner extends ReadRunner {
  /** 홈이 처음 부르는 집계와 되풀이한 부탁, 맨 뒤에 하루 그림을 하나씩 미리 세어 둔다. 그동안 온 화면의 요청은 많아야 하나를 기다린다. */
  warm(): Promise<void>;
  /** 마지막 답을 모두 버린다(파일도) — 기록을 정리한 뒤, 지운 글이 답에 남지 않게. */
  forget(): void;
}

let current: CachedReadRunner | null = null;
/** 서버가 띄운 것. 없으면(테스트·CLI) 버릴 답도 없다. */
export const getAnswerCache = (): CachedReadRunner | null => current;
export function setAnswerCache(next: CachedReadRunner | null): void {
  current = next;
}

export function withLastAnswers(reader: ReadRunner, opts: {
  dbPath: string;
  version: string;
  /** 메인 연결이 지금까지 쓴 행 수(total_changes). 훅·프록시·채우기가 모두 이 연결로 쓴다. 다른 연결로 쓰는 정리는 끝난 뒤 forget() 을 부른다. */
  changeCount: () => number;
}): CachedReadRunner {
  const file = createAnswerFile(opts.dbPath, opts.version);
  const running: Array<{ asked: Asked; changes: number; done: Promise<Reply> }> = [];
  /** 새것이 뒤. 파일에서 읽은 것은 쓰기 수를 몰라 늘 다시 센다. */
  let last: Held[] = file.load().map((a) => ({ ...a, changes: -1, doneAt: 0, tookMs: null }));
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const keep = (answer: Held): void => {
    last = [...last.filter((l) => !isSame(l.asked, answer.asked)), answer].slice(-MAX_ANSWERS);
    saveTimer ??= setTimeout(() => {
      saveTimer = null;
      void file.save(last);
    }, SAVE_EVERY_MS);
    saveTimer.unref?.();
  };
  const cancelSave = (): boolean => {
    if (!saveTimer) return false;
    clearTimeout(saveTimer);
    saveTimer = null;
    return true;
  };
  const start = (url: URL, asked: Asked, changes: number) => {
    const entry = { asked, changes, done: reader.read(url) };
    running.push(entry);
    void entry.done.then((r) => {
      const at = running.indexOf(entry);
      if (at < 0) return; // 도는 사이 forget() 했다
      running.splice(at, 1);
      if (r.status === 200) keep({ asked, body: r.body!, changes, doneAt: Date.now(), tookMs: r.ms! });
    });
    return entry;
  };

  const get = async (url: URL): Promise<Response> => {
    const asked = ask(url, Date.now());
    const changes = opts.changeCount();
    const old = last.find((l) => isSame(l.asked, asked) && asked.at - l.asked.at <= STALE_MAX_MS);
    let entry = running.find((r) => isSame(r.asked, asked));
    if (!entry && old) {
      if (old.changes === changes && asked.at - old.asked.at < UNCHANGED_MAX_MS) return lastResponse(old, null);
      const restMs = old.doneAt + Math.min(REST_MAX_MS, (old.tookMs ?? 0) * REST_FACTOR) - asked.at;
      if (restMs > 0) return lastResponse(old, Math.max(RETRY_MS, restMs));
    }
    entry ??= start(url, asked, changes);
    const reply = old ? await Promise.race([entry.done, Bun.sleep(GRACE_MS)]) : await entry.done;
    if (old && (!reply || reply.error !== undefined)) return lastResponse(old, reply?.retryAfterMs ?? RETRY_MS);
    // 도는 계산에 붙었는데 그 사이 기록이 늘었으면 새 값이 따로 있다.
    if (reply!.status === 200 && entry.changes !== changes) return lastResponse({ asked: entry.asked, body: reply!.body!, tookMs: reply!.ms! }, RETRY_MS);
    return toResponse(reply!);
  };

  return {
    read: reader.read,
    statusFacts: reader.statusFacts,
    alertFacts: reader.alertFacts,
    // 집계는 떠난 뒤에도 끝까지 센다 — 다음에 열 때 그 답을 바로 준다.
    get: (url, signal) => (isAggregate(url.pathname) ? get(url) : reader.get(url, signal)),
    async warm() {
      const count = warmedAggregates(0).length;
      for (let i = 0; i < count; i++) {
        const now = Date.now();
        const url = new URL(warmedAggregates(now)[i], 'http://127.0.0.1');
        const asked = ask(url, now);
        await (running.find((r) => isSame(r.asked, asked)) ?? start(url, asked, opts.changeCount())).done;
      }
      // 대화의 글이 든 답이라 들고 있지도 파일에 남기지도 않는다.
      await reader.read(new URL(DAY_PICTURE, 'http://127.0.0.1'));
    },
    forget(): void {
      last = [];
      running.length = 0; // 정리 전에 시작한 계산의 답도 남기지 않는다
      cancelSave();
      file.clear();
    },
    stop(): void {
      if (cancelSave()) file.saveNow(last);
      reader.stop();
    },
  };
}
